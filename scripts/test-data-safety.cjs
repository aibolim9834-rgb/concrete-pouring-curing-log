// Actual modules, in-memory responses only. No credentials, network or user storage.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),ts=require('typescript');
const root=path.join(__dirname,'..');
function load(file,deps={},globals={}) {
 const module={exports:{}};
 const code=ts.transpileModule(fs.readFileSync(path.join(root,file),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText;
 vm.runInNewContext(code,{module,exports:module.exports,require(id){if(id in deps)return deps[id];if(id==='./stored-zip'||id==='./date-only'){const resolved=path.posix.normalize(path.posix.join(path.posix.dirname(file),id))+'.ts';return load(resolved,deps,globals);}throw Error('Unexpected dependency '+id);},process:{env:{}},...globals});return module.exports;
}
const model=load('lib/pouring-progress.ts'),remicon=load('lib/remicon.ts'),report=load('lib/daily-report.ts',{'./remicon':remicon}),data=load('lib/log-data.ts',{'./pouring-progress':model,'./remicon':remicon,'./daily-report':report});
const logged=[],dbError=load('lib/db-error.ts',{},{console:{error:(...args)=>logged.push(args)}});
const md5=load('lib/md5.ts',{},{DataView,Uint8Array,Uint32Array});
const requestTimeout=load('lib/request-timeout.ts',{},{AbortSignal,AbortController,setTimeout,clearTimeout});
// The same module with a 30 ms deadline, so stalled-request checks finish quickly.
const quickTimeout={...requestTimeout,timed:(request,message)=>requestTimeout.timed(request,message,30)};
const stalled=signal=>new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(Object.assign(new Error('aborted'),{name:'AbortError'}))));
// The Supabase module reads its mode through cloud-storage and routes DB/Storage calls through neon-client.
const loadSupabase=(fetchImpl,env={})=>{
 const neonClient=load('lib/neon-client.ts',{},{fetch:fetchImpl,URLSearchParams});
 return load('lib/supabase.ts',{'./neon-client':neonClient,'./cloud-storage':load('lib/cloud-storage.ts',{},{process:{env}}),'./db-error':dbError,'./request-timeout':requestTimeout},{process:{env}});
};
const site={id:'site-a',name:'검증 현장'};
const records=Array.from({length:1205},(_,i)=>({...data.newLog(site.id),id:'log-'+String(i).padStart(4,'0'),building:'101동',floor:'1층'}));
let count=0;
async function check(name,run){await run();console.log('PASS '+name);count++;}
function cloud({cap=500,fail=false,duplicate=false}={}){
 const requests=[];
 const supabase={from(table){const query={abortSignal(){return query;},select(){return query;},order(){return query;},async range(from,to){requests.push({table,from,to});if(fail&&table==='pouring_logs'&&from>0)return {error:{message:'offline'},data:null};const source=table==='sites'?[site]:records;return {error:null,data:duplicate&&table==='pouring_logs'&&from>0?[source[0]]:source.slice(from,Math.min(to+1,from+cap))};}};return query;}};
 return {requests,api:load('lib/cloud-log-data.ts',{'./supabase':{supabase},'./log-data':data,'./request-timeout':requestTimeout,'./db-error':dbError})};
}
(async()=>{
 await check('1205 logs load completely with stable IDs and no source mutation',async()=>{const before=JSON.stringify(records),c=cloud();const result=await c.api.loadCloudLogData();assert.equal(result.logs.length,1205);assert.equal(new Set(result.logs.map(r=>r.id)).size,1205);assert.equal(JSON.stringify(records),before);assert(c.requests.some(r=>r.from===1000));});
 await check('server cap below page size still loads every row',async()=>{const c=cloud({cap:73});assert.equal((await c.api.loadCloudLogData()).logs.length,1205);});
 await check('failed later page rejects entire load instead of returning partial records',async()=>{await assert.rejects(cloud({fail:true}).api.loadCloudLogData(),/DB/);});
 await check('shifting pages with duplicate IDs reject instead of silently dropping records',async()=>{await assert.rejects(cloud({duplicate:true}).api.loadCloudLogData(),/변경/);});
 await check('nullable legacy descriptions normalize without editing original responses',async()=>{const original=records[0].remicon_company;records[0].remicon_company=null;try{assert.equal((await cloud().api.loadCloudLogData()).logs[0].remicon_company,'');assert.equal(records[0].remicon_company,null);}finally{records[0].remicon_company=original;}});
 function photosCloud(fail=false,usage={data:[{bytes:'108159008',files:'52'}],error:null},cloudOn=true){
  const source=records.map(r=>({id:r.id,metadata:{id:r.id,siteId:site.id,name:'original.png'}}));
  const supabase={rpc(name){assert.equal(name,'photo_storage_usage');const q={async abortSignal(){return usage;}};return q;},from(){const q={abortSignal(){return q;},select(){return q;},eq(){return q;},order(){return q;},async range(start){if(fail&&start>0)return {data:null,error:{message:'offline'}};return {data:source.slice(start,start+73),error:null};}};return q;}};
  return load('lib/site-photos-cloud.ts',{'./site-photos':{listPhotos:async()=>[]},'./supabase':{supabase},'./cloud-storage':{cloudStorageEnabled:()=>cloudOn},'./request-timeout':requestTimeout,'./db-error':dbError,'./md5':md5,'./floor':load('lib/floor.ts',{})});
 }
 await check('the photo storage total reads the shared bucket and is labelled against the 5GB Neon plan limit',async()=>{
  const usage=await photosCloud().photoStorageUsage();assert.equal(usage.bytes,108159008);assert.equal(usage.files,52);
  const {storageUsageLabel}=photosCloud();
  const now=storageUsageLabel(108159008);assert.equal(now.text,'저장 공간 103MB / 5GB');assert.equal(now.percent,2);assert.equal(now.level,'ok');
  assert.equal(storageUsageLabel(5*1048576).text,'저장 공간 5.0MB / 5GB');
  assert.equal(storageUsageLabel(4.0*1024**3).level,'warn');assert.equal(storageUsageLabel(4.8*1024**3).level,'full');
  const over=storageUsageLabel(5.2*1024**3);assert.equal(over.text,'저장 공간 5.20GB / 5GB');assert.equal(over.percent,100);
  assert.equal(await photosCloud(false,undefined,false).photoStorageUsage(),null); // photos kept in this browser: no figure
  await assert.rejects(photosCloud(false,{data:null,error:{message:'permission denied'}}).photoStorageUsage(),/저장 공간을 불러오지 못했습니다/);
 });
 await check('listPhotos loads in a single server call without duplicate migrate fetch and photoStorageUsage caches until invalidated',async()=>{
  let listCalls=0, usageCalls=0;
  const rows=[{id:'p1',site_id:site.id,metadata:{id:'p1',siteId:site.id,name:'a.jpg'},original_path:`${site.id}/p1/original-1`,thumbnail_path:`${site.id}/p1/thumbnail-1`,original_hash:'1'}];
  const store=new Map();
  const fakeWindow={localStorage:{getItem:k=>store.has(k)?store.get(k):null,setItem:(k,v)=>store.set(k,String(v)),removeItem:k=>store.delete(k)}};
  const supabase={
   async loadSitePhotos(sid){listCalls++;assert.equal(sid,site.id);return {data:rows,error:null};},
   rpc(name){assert.equal(name,'photo_storage_usage');return {async abortSignal(){usageCalls++;return {data:[{bytes:String(usageCalls*1048576),files:String(usageCalls)}],error:null};}};},
  };
  const api=load('lib/site-photos-cloud.ts',{'./site-photos':{listPhotos:async()=>[]},'./supabase':{supabase},'./cloud-storage':{cloudStorageEnabled:()=>true},'./request-timeout':requestTimeout,'./db-error':dbError,'./md5':md5,'./floor':load('lib/floor.ts',{})},{window:fakeWindow});
  const first=await api.listPhotos(site.id);
  assert.equal(first.length,1);
  assert.equal(listCalls,1);
  // Concurrent and repeated usage checks reuse cache until invalidated.
  const [u1,u2]=await Promise.all([api.photoStorageUsage(),api.photoStorageUsage()]);
  const u3=await api.photoStorageUsage();
  assert.equal(usageCalls,1);
  assert.equal(u1.bytes,1048576);assert.equal(u2.bytes,1048576);assert.equal(u3.bytes,1048576);
  api.invalidatePhotoStorageUsageCache();
  const u4=await api.photoStorageUsage();
  assert.equal(usageCalls,2);assert.equal(u4.bytes,2097152);
 });
 await check('tab caches retain sites/logs across sitesOnly refreshes, cache cloud progress, and batch-presign + Cache API thumbnails',async()=>{
  // 4-A: cloud-log-data tab cache preserves logs on sitesOnly refresh and respects TTL.
  const logCacheMod=load('lib/cloud-log-data.ts',{'./supabase':{supabase:{}},'./log-data':data,'./request-timeout':requestTimeout,'./db-error':dbError},{window:{}});
  logCacheMod.writeCloudLogTabCache({sites:[site],logs:[records[0]],hasLogs:true,isSupabase:true},1000);
  logCacheMod.writeCloudLogTabCache({sites:[site],hasLogs:false,isSupabase:true},2000);
  const kept=logCacheMod.readCloudLogTabCache(3000);
  assert.equal(kept.hasLogs,true);assert.equal(kept.logs.length,1);
  assert.equal(logCacheMod.readCloudLogTabCache(2000+11*60*1000),null);

  // 4-A: progress tab cache stores cloud snapshots only and respects TTL.
  const progMod=load('lib/progress-storage.ts',{'./supabase':{supabase:{}},'./pouring-progress':load('lib/pouring-progress.ts',{}),'./cloud-storage':{canonical:JSON.stringify},'./request-timeout':requestTimeout,'./db-error':dbError},{window:{}});
  const snap={document:{version:1,buildings:[]},revision:3,mode:'cloud'};
  progMod.writeCachedProgress(site.id,snap,1000);
  assert.equal(progMod.readCachedProgress(site.id,2000).revision,3);
  assert.equal(progMod.readCachedProgress(site.id,1000+11*60*1000),null);

  // 5: batch presign-download route validates paths and caps at 50.
  let signedCount=0;
  const routeMod=load('app/api/storage/presign-download/route.ts',{
   '@/lib/neon':{dbErrorResponse:(e,m)=>({status:500,body:{error:m}}),noStoreJson:(body,status=200)=>({status,body})},
   '@/lib/neon-storage':{isValidPhotoPath:p=>p.includes('/thumbnail-'),presignNeonDownload:async p=>{signedCount++;return `https://s3.test/${p}`;}}
  },{URL});
  const okPath=`${site.id}/p1/thumbnail-${'a'.repeat(64)}`;
  const okPath2=`${site.id}/p2/thumbnail-${'b'.repeat(64)}`;
  const batchOk=await routeMod.POST({json:async()=>({paths:[okPath,okPath,okPath2]})});
  assert.equal(batchOk.status,200);assert.equal(signedCount,2);assert.equal(batchOk.body.urls[okPath],`https://s3.test/${okPath}`);
  assert.equal((await routeMod.POST({json:async()=>({paths:[]})})).status,400);
  assert.equal((await routeMod.POST({json:async()=>({paths:['bad/path']})})).status,400);
  assert.equal((await routeMod.POST({json:async()=>({paths:Array.from({length:51},(_,i)=>`${site.id}/p${i}/thumbnail-${'a'.repeat(64)}`)})})).status,400);

  // 5: prefetchPhotoThumbnails uses 1 batch presign call, stores thumbnails in Cache API, and skips network on reload hit.
  const disk=new Map();
  const fakeCaches={async open(){return {
   async match(k){return disk.has(k)?{blob:async()=>disk.get(k)}:undefined;},
   async put(k,res){disk.set(k,await res.blob());},
   async keys(){return Array.from(disk.keys());},
   async delete(k){disk.delete(k);}
  };},async delete(){disk.clear();}};
  let batchCalls=0, downloadCalls=0;
  const rows=[
   {id:'p1',site_id:site.id,metadata:{id:'p1',siteId:site.id,name:'a.jpg'},original_path:`${site.id}/p1/original-${'a'.repeat(64)}`,thumbnail_path:okPath,original_hash:'a'.repeat(64)},
   {id:'p2',site_id:site.id,metadata:{id:'p2',siteId:site.id,name:'b.jpg'},original_path:`${site.id}/p2/original-${'b'.repeat(64)}`,thumbnail_path:okPath2,original_hash:'b'.repeat(64)},
  ];
  const makePhotoMod=()=>load('lib/site-photos-cloud.ts',{
   './site-photos':{listPhotos:async()=>[]},
   './supabase':{supabase:{
    async loadSitePhotos(){return {data:rows,error:null};},
    storage:{from(){return {
     async presignDownloads(paths){batchCalls++;return {data:Object.fromEntries(paths.map(p=>[p,`https://s3.test/${p}`])),error:null};},
     async download(p){downloadCalls++;return {data:new Blob([p],{type:'image/jpeg'}),error:null};}
    };}}
   }},
   './cloud-storage':{cloudStorageEnabled:()=>true},
   './request-timeout':requestTimeout,'./db-error':dbError,'./md5':md5,'./floor':load('lib/floor.ts',{})
  },{window:{caches:fakeCaches},Response,Blob});
  const firstMod=makePhotoMod();
  const list=await firstMod.listPhotos(site.id);
  assert.equal(firstMod.readCachedPhotoList(site.id).length,2);
  await firstMod.prefetchPhotoThumbnails(list);
  assert.equal(batchCalls,1);
  assert.equal(await (await firstMod.photoBlob(list[0],false)).text(),okPath);
  assert.equal(await (await firstMod.photoBlob(list[1],false)).text(),okPath2);
  await new Promise(resolve=>setTimeout(resolve,10));
  assert.equal(downloadCalls,2);
  assert.equal(disk.size,2);
  // Fresh module (simulating page reload): thumbnails load from Cache API with 0 batch presigns and 0 downloads!
  const reloadedMod=makePhotoMod();
  const list2=await reloadedMod.listPhotos(site.id);
  await reloadedMod.prefetchPhotoThumbnails(list2);
  assert.equal(batchCalls,1);
  assert.equal(await (await reloadedMod.photoBlob(list2[0],false)).text(),okPath);
  assert.equal(downloadCalls,2);

  // 2: prefetchViewData starts progress/photos GETs in parallel and serves them once without duplicate fetches.
  const fetchedUrls=[];
  const neonMod=load('lib/neon-client.ts',{},{
   window:{},URLSearchParams,
   fetch:async(url)=>{fetchedUrls.push(url);return {ok:true,status:200,json:async()=>({data:{document:{version:1,buildings:[]},revision:2},error:null})};}
  });
  const uuid='2e8810f2-1f3e-490f-9812-86e8fa0a9962';
  neonMod.prefetchViewData(false,'progress','not-a-uuid');
  assert.equal(fetchedUrls.length,0);
  neonMod.prefetchViewData(false,'progress',uuid);
  assert.equal(fetchedUrls.length,1);
  assert.equal(fetchedUrls[0],`/api/db/progress?siteId=${uuid}`);
  const firstRead=await neonMod.createTableQuery('pouring_progress',false).select('document,revision').eq('site_id',uuid).maybeSingle();
  assert.equal(firstRead.data.revision,2);
  assert.equal(fetchedUrls.length,1); // reused prefetched response without a 2nd fetch
  const secondRead=await neonMod.createTableQuery('pouring_progress',false).select('document,revision').eq('site_id',uuid).maybeSingle();
  assert.equal(secondRead.data.revision,2);
  assert.equal(fetchedUrls.length,2); // consumed once, so subsequent reads fetch fresh
  neonMod.prefetchViewData(false,'photos',uuid);
  assert.equal(fetchedUrls.length,5);
  assert.equal(fetchedUrls[2],`/api/db/photos?siteId=${uuid}`);
  assert.equal(fetchedUrls[3],'/api/db/photos?mode=pending-archive&summary=1');
  assert.equal(fetchedUrls[4],'/api/storage/usage');
  await neonMod.fetchSitePhotos(false,uuid);
  assert.equal(fetchedUrls.length,5); // reused prefetched photo list
  await neonMod.createNeonRpc('photo_storage_usage',undefined,false);
  assert.equal(fetchedUrls.length,5); // reused prefetched storage usage
  neonMod.prefetchViewData(false,'progress3d',uuid);
  assert.equal(fetchedUrls.length,6);
  assert.equal(fetchedUrls[5],`/api/db/progress?siteId=${uuid}`);
 });
 await check('MD5 ETag helper matches RFC 1321 test vectors for zero-egress upload verification',()=>{
  const enc=s=>new TextEncoder().encode(s);
  assert.equal(md5.md5Hex(enc('')),'d41d8cd98f00b204e9800998ecf8427e');
  assert.equal(md5.md5Hex(enc('abc')),'900150983cd24fb0d6963f7d28e17f72');
  assert.equal(md5.md5Hex(enc('The quick brown fox jumps over the lazy dog')),'9e107d9d372bb6826bd81d3542a419d6');
 });
 await check('a refused save records the kind of each field, never the value typed in',()=>{
  const e=dbError.dbError('저장 실패',{code:'22P02',message:'invalid input syntax for type numeric: ""'},{volume:'',min_temp:null,max_temp:12.5,building:'101동',remarks:'  ',weather_area:{code:'x'},changes:[1,2],missing:undefined});
  assert.equal(e.dbCode,'22P02');
  assert.match(e.dbDetail,/^invalid input syntax.* \|\| 보낸 값: volume=빈 글자, min_temp=null, max_temp=숫자, building=글자 4자, remarks=공백 2자, weather_area=묶음, changes=목록 2개, missing=없음$/);
  assert(!e.dbDetail.includes('101동')&&!e.dbDetail.includes('12.5'));
  assert.match(dbError.dbError('없음',null,{name:'현장'}).dbDetail,/보낸 값: name=글자 2자/);
  assert(!dbError.dbError('코드만',{code:'X',message:'m'}).dbDetail.includes('보낸 값'));
 });
 await check('a photo edit refused by the server keeps its code for the 작업 기록, while a photo changed elsewhere stays a plain 막힘',async()=>{
  const photo={id:'p1',siteId:site.id,date:'2026-11-16',building:'101동',floor:'3F',name:'a.jpg',size:1,createdAt:1};
  const api=answer=>load('lib/site-photos-cloud.ts',{'./site-photos':{},'./supabase':{supabase:{rpc(){return {abortSignal:async()=>({data:null,error:answer})};}}},'./cloud-storage':{cloudStorageEnabled:()=>true},'./request-timeout':requestTimeout,'./db-error':dbError,'./md5':md5,'./floor':load('lib/floor.ts',{})},{crypto:require('node:crypto').webcrypto});
  await assert.rejects(api({code:'P0001',message:'Photo changed elsewhere. Reload before editing.'}).updatePhotoLocations([photo],'101동','4F'),e=>/다른 화면에서 변경/.test(e.message)&&e.dbCode===undefined);
  await assert.rejects(api({code:'42501',message:'permission denied for function'}).updatePhotoLocations([photo],'101동','4F'),e=>/\(오류 코드 42501\)/.test(e.message)&&e.dbCode==='42501'&&/permission denied/.test(e.dbDetail));
  await assert.rejects(api({code:'42501',message:'permission denied'}).markPhotosDeleted([photo],true),e=>e.dbCode==='42501');
 });
 await check('photo listing handles a lower server cap without omitting original metadata',async()=>{const photos=await photosCloud().listPhotos(site.id);assert.equal(photos.length,1205);assert.equal(new Set(photos.map(p=>p.id)).size,1205);assert.equal(photos[1204].name,'original.png');});
 await check('a deleted photo is purged at the first hourly run once two full days have passed',()=>{
  const {photoPurgeTime}=photosCloud(),at=iso=>photoPurgeTime(Date.parse(iso)).toISOString();
  assert.equal(at('2026-11-02T06:19:47Z'),'2026-11-04T07:00:00.000Z');
  assert.equal(at('2026-11-02T20:00:00Z'),'2026-11-04T20:00:00.000Z');
  assert.equal(at('2026-11-02T20:00:00.001Z'),'2026-11-04T21:00:00.000Z');
 });
 await check('archived photos report where the original went, and a viewer opened before archiving reads the 2048px copy',async()=>{
  const sid=site.id,rows={a:{id:'a',site_id:sid,metadata:{id:'a',siteId:sid,name:'a.jpg'},original_path:`${sid}/a/original-1`,thumbnail_path:`${sid}/a/thumbnail-1`,original_hash:'1',archived_at:null,archive_name:null},
   b:{id:'b',site_id:sid,metadata:{id:'b',siteId:sid,name:'b.jpg'},original_path:`${sid}/b/reduced-2048-9`,thumbnail_path:`${sid}/b/thumbnail-2`,original_hash:'2',archived_at:'2026-11-09T10:00:00Z',archive_name:'D:\\이도형\\알폼핀 체결 사진\\현장\\2026-11-04\\101동 2F_b.jpg'}};
  const files=new Set([rows.a.original_path,rows.a.thumbnail_path,rows.b.original_path,rows.b.thumbnail_path]);
  const supabase={from(){let id;const q={select(){return q;},abortSignal(){return q;},order(){return q;},eq(k,v){if(k==='id')id=v;return q;},async range(start){return {data:start?[]:Object.values(rows).map(r=>({...r})),error:null};},async single(){return {data:{...rows[id]},error:null};}};return q;},
   storage:{from(){return {async download(path){return files.has(path)?{data:new Blob([path]),error:null}:{data:null,error:{message:'Object not found'}};}};}}};
  const api=load('lib/site-photos-cloud.ts',{'./site-photos':{listPhotos:async()=>[]},'./supabase':{supabase},'./cloud-storage':{cloudStorageEnabled:()=>true},'./request-timeout':requestTimeout,'./db-error':dbError,'./md5':md5,'./floor':load('lib/floor.ts',{})});
  const [a,b]=await api.listPhotos(sid);
  assert.equal(api.photoArchive(a),null);assert.equal(api.photoArchive(b).path,rows.b.archive_name);
  // The PC archives "a" while the page is open: its original file is gone and the row now points at the copy.
  files.delete(rows.a.original_path);rows.a={...rows.a,original_path:`${sid}/a/reduced-2048-7`,archived_at:'2026-11-09T10:05:00Z',archive_name:'D:\\x\\a.jpg'};files.add(rows.a.original_path);
  assert.equal(await (await api.photoBlob(a,true)).text(),rows.a.original_path);
  assert.equal(api.photoArchive(a).path,'D:\\x\\a.jpg');
  // A thumbnail that fails stays a failure; only the original re-reads the row.
  files.delete(rows.b.thumbnail_path);await assert.rejects(api.photoBlob(b),/서버 사진을 불러오지 못했습니다/);
  const browserOnly=load('lib/site-photos-cloud.ts',{'./site-photos':{listPhotos:async()=>[]},'./supabase':{supabase},'./cloud-storage':{cloudStorageEnabled:()=>false},'./request-timeout':requestTimeout,'./db-error':dbError,'./md5':md5,'./floor':load('lib/floor.ts',{})});
  assert.equal(browserOnly.photoArchive(a),undefined);
 });
 await check('archive delay counts every site\'s waiting originals, skips deleted ones, and shows only past 48 hours',async()=>{
  const h=3600000,now=Date.parse('2026-11-09T09:00:00+09:00');
  const waiting=[{created:now-49*h,deleted:null},{created:now-5*h,deleted:null},{created:now-80*h,deleted:now-70*h},{created:null,deleted:null}];
  let filter=null;
  const supabase={from(table){assert.equal(table,'site_photos');const q={select(cols){assert.match(cols,/metadata->createdAt/);return q;},is(col,v){filter=[col,v];return q;},abortSignal(){return q;},async limit(){return {data:waiting,error:null};}};return q;}};
  const make=on=>load('lib/site-photos-cloud.ts',{'./site-photos':{listPhotos:async()=>[]},'./supabase':{supabase},'./cloud-storage':{cloudStorageEnabled:()=>on},'./request-timeout':requestTimeout,'./db-error':dbError,'./md5':md5,'./floor':load('lib/floor.ts',{})});
  const api=make(true),pending=await api.pendingArchive();
  assert.equal(JSON.stringify(filter),JSON.stringify(['archived_at',null]));
  assert.equal(JSON.stringify(pending),JSON.stringify({count:2,oldest:now-49*h}));
  assert.equal(JSON.stringify(api.archiveDelay(pending,now)),JSON.stringify({days:2,count:2,oldest:now-49*h}));
  assert.equal(api.archiveDelay({count:2,oldest:now-48*h},now),null);       // exactly 48h: not yet
  assert.equal(api.archiveDelay({count:3,oldest:now-73*h},now).days,3);     // 3일째
  assert.equal(api.archiveDelay({count:0,oldest:0},now),null);
  assert.equal(api.archiveDelay(null,now),null);
  assert.equal(await make(false).pendingArchive(),null);                     // browser-only mode archives nothing
 });
 await check('photo listing rejects later-page errors instead of presenting a partial collection',async()=>{await assert.rejects(photosCloud(true).listPhotos(site.id),/사진 정보/);});
 for(const env of [{NEXT_PUBLIC_CON1_LOCAL_ONLY:'true'},{NEXT_PUBLIC_CON1_QA:'true'}]){
  await check('explicit isolated mode does not query server DB '+Object.keys(env)[0],async()=>{let calls=0;const api=loadSupabase(async()=>{calls++;throw Error('network');},env);assert.equal(await api.checkSupabaseHealth(),false);assert.equal(calls,0);});
 }
 await check('cloud outage does not fall back to editable local data',async()=>{const api=loadSupabase(async()=>{throw new Error('offline');});await assert.rejects(api.checkSupabaseHealth(),/로컬 자료로 전환하지 않고/);});
 await check('cloud outage keeps the server error code and logs the original response',async()=>{logged.length=0;const api=loadSupabase(async()=>({ok:false,status:500,json:async()=>({error:{message:'DB refused',code:'28P01'}})}));await assert.rejects(api.checkSupabaseHealth(),/로컬 자료로 전환하지 않고.*\(오류 코드 28P01\)/);assert.equal(logged.length,1);});
 await check('DB errors keep the guidance, add the code only when one exists, and a missing row stays plain',()=>{logged.length=0;assert.equal(dbError.dbError('저장 실패',{code:'23503',message:'fk'}).message,'저장 실패 (오류 코드 23503)');assert.equal(dbError.dbError('저장 실패',new Error('network')).message,'저장 실패');assert.equal(dbError.dbError('저장 실패',null).message,'저장 실패');assert.equal(logged.length,2);});
 await check('a request past its deadline rejects with the timeout guidance, even when the client ignores the signal',async()=>{
  await assert.rejects(requestTimeout.timed(signal=>stalled(signal),'응답 없음',30),e=>e instanceof requestTimeout.RequestTimeoutError&&e.message==='응답 없음');
  await assert.rejects(requestTimeout.timed(()=>new Promise(()=>{}),'응답 없음',30),/응답 없음/);
  await assert.rejects(requestTimeout.timed(signal=>new Promise(resolve=>signal.addEventListener('abort',()=>resolve({data:null,error:{message:'AbortError'}}))),'응답 없음',30),/응답 없음/);
  const quick={data:[1],error:null};assert.equal(await requestTimeout.timed(async()=>quick,'응답 없음',30),quick);
 });
 await check('a stalled page fails the whole load with the read timeout instead of returning part of it',async()=>{
  const supabase={from(){const q={select(){return q;},order(){return q;},abortSignal(signal){q.signal=signal;return q;},range(){return stalled(q.signal);}};return q;}};
  const api=load('lib/cloud-log-data.ts',{'./supabase':{supabase},'./log-data':data,'./request-timeout':quickTimeout,'./db-error':dbError});
  await assert.rejects(api.loadCloudLogData(),new RegExp(requestTimeout.READ_TIMEOUT_MESSAGE.slice(0,12)));
 });
 await check('healthy cloud mode stays cloud',async()=>{const api=loadSupabase(async()=>({ok:true,status:200,json:async()=>({ok:true})}));assert.equal(await api.checkSupabaseHealth(),true);});
 await check('Excel export is a valid stored zip whose text never becomes a formula and whose dates, numbers and widths survive',()=>{
  const x=load('lib/xlsx.ts',{},{TextEncoder});
  const bytes=Buffer.from(x.xlsxFile('타설일지',[{header:'구분',kind:'number'},{header:'일자',kind:'date'},{header:'비고'},{header:'물량',kind:'number'}],[
   [1,'2026-01-01','=1+1','10'],[2,'2026-02-30','가<나>&"다"',null],[3,'',' +SUM(A1)','약 5']]));
  const files={};let at=0;
  while(bytes.readUInt32LE(at)===0x04034b50){const size=bytes.readUInt32LE(at+18),nameLen=bytes.readUInt16LE(at+26),crc=bytes.readUInt32LE(at+14);assert.equal(bytes.readUInt16LE(at+8),0);
   const name=bytes.subarray(at+30,at+30+nameLen).toString(),data=bytes.subarray(at+30+nameLen,at+30+nameLen+size);assert.equal(require('node:zlib').crc32(data),crc,name);files[name]=data.toString('utf8');at+=30+nameLen+size;}
  assert.deepEqual(Object.keys(files),['[Content_Types].xml','_rels/.rels','xl/workbook.xml','xl/_rels/workbook.xml.rels','xl/styles.xml','xl/worksheets/sheet1.xml']);
  const end=bytes.length-22;assert.equal(bytes.readUInt32LE(end),0x06054b50);assert.equal(bytes.readUInt16LE(end+10),6);assert.equal(bytes.readUInt32LE(end+16),at);assert.equal(bytes.readUInt32LE(end+12),end-at);assert.equal(bytes.readUInt32LE(at),0x02014b50);
  const sheet=files['xl/worksheets/sheet1.xml'];
  assert(!sheet.includes('<f>'));assert(sheet.includes('<t xml:space="preserve">=1+1</t>'));assert(sheet.includes('<t xml:space="preserve"> +SUM(A1)</t>'));
  assert(sheet.includes('<c r="B2" s="4"><v>46023</v></c>'));assert(sheet.includes('<t xml:space="preserve">2026-02-30</t>'));assert(sheet.includes('<c r="B4" s="2"/>'));
  assert(sheet.includes('<c r="D2" s="3"><v>10</v></c>'));assert(sheet.includes('<t xml:space="preserve">약 5</t>'));
  assert(sheet.includes('가&lt;나&gt;&amp;"다"'));assert(sheet.includes('<col min="2" max="2" width="16" customWidth="1"/>'));
  assert(sheet.includes('<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>'));assert(sheet.includes('<autoFilter ref="A1:D4"/>'));
  assert(files['xl/workbook.xml'].includes("'타설일지'!$1:$1"));assert(files['xl/styles.xml'].includes('[$-412]yy.mm.dd(aaa)'));
  assert.equal(x.excelDate('2026-10-02'),46297);assert.equal(x.excelDate('26-10-02'),null);
 });
 await check('Excel title lines push the table down and the total row re-adds only filtered rows',()=>{
  const x=load('lib/xlsx.ts',{},{TextEncoder});
  const files=b=>{const out={};let at=0;while(b.readUInt32LE(at)===0x04034b50){const size=b.readUInt32LE(at+18),n=b.readUInt16LE(at+26);out[b.subarray(at+30,at+30+n).toString()]=b.subarray(at+30+n,at+30+n+size).toString('utf8');at+=30+n+size;}return out;};
  const cols=[{header:'구분',kind:'number'},{header:'일자',kind:'date'},{header:'동'},{header:'물량',kind:'number'}];
  const f=files(Buffer.from(x.xlsxFile('타설일지',cols,[[1,'2026-10-01','101동',10.5],[2,'2026-10-02','102동','4'],[3,'2026-10-03','103동',null]],{title:'현장 <A> 일지',subtitle:'기간 26.10.01(목) ~ 26.10.03(토) · 3건',total:{label:'합계',columns:[3]}})));
  const sheet=f['xl/worksheets/sheet1.xml'];
  assert(sheet.includes('<row r="1" ht="26" customHeight="1"><c r="A1" s="5" t="inlineStr"><is><t xml:space="preserve">현장 &lt;A&gt; 일지</t>'));
  assert(sheet.includes('<c r="A2" s="6" t="inlineStr">'));assert(sheet.includes('<c r="A3" s="1" t="inlineStr"><is><t xml:space="preserve">구분</t>'));
  assert(sheet.includes('<pane ySplit="3" topLeftCell="A4"'));assert(sheet.includes('<autoFilter ref="A3:D6"/>'));assert(sheet.includes('<dimension ref="A1:D7"/>'));
  assert(sheet.includes('<c r="A7" s="7" t="inlineStr"><is><t xml:space="preserve">합계</t></is></c><c r="B7" s="7"/><c r="C7" s="7"/><c r="D7" s="8"><f>SUBTOTAL(109,D4:D6)</f><v>14.5</v></c>'));
  assert(sheet.includes('<mergeCells count="3"><mergeCell ref="A1:D1"/><mergeCell ref="A2:D2"/><mergeCell ref="A7:C7"/></mergeCells>'));
  assert(sheet.indexOf('<autoFilter')<sheet.indexOf('<mergeCells'));
  assert(f['xl/workbook.xml'].includes("'타설일지'!$A$3:$D$6"));assert(f['xl/workbook.xml'].includes("'타설일지'!$3:$3"));assert(f['xl/workbook.xml'].includes('<calcPr fullCalcOnLoad="1"/>'));
  const empty=files(Buffer.from(x.xlsxFile('빈 일지',cols,[],{title:'현장',total:{label:'합계',columns:[3]}})))['xl/worksheets/sheet1.xml'];
  assert(!empty.includes('SUBTOTAL'));assert(empty.includes('<autoFilter ref="A2:D2"/>'));
 });
 await check('volume summary aggregates month, vendor-grouped pair, company, strength and member with exact totals',()=>{
  const strength=load('lib/strength.ts',{});
  const vs=load('lib/volume-summary.ts',{'./remicon':remicon,'./strength':strength,'./pouring-progress':model});
  const sample=[
   {...data.newLog(site.id),id:'l1',date:'2026-10-05',remicon_company:'영빈레미콘',strength:'30MPA',member_type:'슬라브',volume:10.1},
   {...data.newLog(site.id),id:'l2',date:'2026-10-12',remicon_company:'영빈',strength:'30',member_type:'슬라브',volume:20.2},
   {...data.newLog(site.id),id:'l3',date:'2026-11-03',remicon_company:'영빈',strength:'27MPa',member_type:'벽체',volume:12},
   {...data.newLog(site.id),id:'l4',date:'2026-11-18',remicon_company:'국민레미콘, 삼표레미콘',strength:'',member_type:'',volume:18},
   {...data.newLog(site.id),id:'l5',date:'2026-11-20',remicon_company:'',strength:'27',member_type:'기초',volume:0},
  ];
  const s=vs.summarizeLogVolumes(sample);
  assert.equal(s.count,5);
  assert.equal(s.volume,60.3);
  // Row-level trucks: ceil(10.1/6)=2, ceil(20.2/6)=4, ceil(12/6)=2, ceil(18/6)=3, 0 -> 11
  assert.equal(s.trucks,11);
  // Months descending: 2026-11 first, then 2026-10
  assert.equal(JSON.stringify(s.byMonth.map(r=>[r.key,r.count,r.volume])),JSON.stringify([['2026-11',3,30],['2026-10',2,30.3]]));
  // Pair: 영빈 (total 42.3) first -> 30MPa (30.3) then 27MPa (12), next 국민, 삼표 (18, isVendorStart=true), next 미입력 (0, isVendorStart=true)
  assert.equal(JSON.stringify(s.byPair.map(r=>[r.label,r.subLabel,r.volume,r.isVendorStart,r.isMissing,r.isSubMissing])),JSON.stringify([
   ['영빈','30MPa',30.3,false,false,false],
   ['영빈','27MPa',12,false,false,false],
   ['국민, 삼표','미입력',18,true,false,true],
   ['미입력','27MPa',0,true,true,false],
  ]));
  // Month drill-down
  const nov=vs.filterLogsByMonth(sample,'2026-11');
  assert.equal(nov.length,3);
  assert.equal(vs.summarizeLogVolumes(nov).volume,30);
  // Empty / zero volume never produces NaN
  const emptySum=vs.summarizeLogVolumes([]);
  assert.equal(emptySum.volume,0);assert.equal(emptySum.byMonth.length,0);
  const zeroSum=vs.summarizeLogVolumes([sample[4]]);
  assert.equal(zeroSum.byMonth[0].ratio,0);
  // Copy text includes site, period, rows and total
  const text=vs.formatVolumeSummaryText('검증 현장','2026년 11월','pair',vs.summarizeLogVolumes(nov));
  assert(text.includes('[검증 현장] 레미콘사·강도별 물량 집계 (2026년 11월)'));
  assert(text.includes('국민, 삼표 · 미입력'));
  assert(text.includes('합계: 30 m³ (5대, 3건)'));
 });
 await check('3-sheet Excel workbook exports 타설일지, 월별물량 and 물량집계 as a valid stored zip',()=>{
  const x=load('lib/xlsx.ts',{},{TextEncoder});
  const strength=load('lib/strength.ts',{});
  const watering=load('lib/watering.ts',{});
  const dateOnly=load('lib/date-only.ts',{'./pouring-progress':model});
  const vs=load('lib/volume-summary.ts',{'./remicon':remicon,'./strength':strength,'./pouring-progress':model});
  const exp=load('lib/log-export.ts',{'./xlsx':x,'./strength':strength,'./watering':watering,'./date-only':dateOnly,'./volume-summary':vs});
  const sample=[
   {...data.newLog(site.id),id:'e1',date:'2026-11-05',building:'101동',floor:'1F',member_type:'슬라브',remicon_company:'영빈레미콘',strength:'30',volume:120},
   {...data.newLog(site.id),id:'e2',date:'2026-10-20',building:'102동',floor:'2F',member_type:'벽체',remicon_company:'국민',strength:'27MPa',volume:60},
  ];
  const sheets=exp.logWorkbookSheets('검증 현장',sample);
  assert.equal(JSON.stringify(sheets.map(s=>s.name)),JSON.stringify(['타설일지','월별물량','물량집계']));
  const bytes=Buffer.from(x.xlsxWorkbook(sheets));
  const files={};let at=0;
  while(bytes.readUInt32LE(at)===0x04034b50){
   const size=bytes.readUInt32LE(at+18),n=bytes.readUInt16LE(at+26),crc=bytes.readUInt32LE(at+14);
   const name=bytes.subarray(at+30,at+30+n).toString(),content=bytes.subarray(at+30+n,at+30+n+size);
   assert.equal(require('node:zlib').crc32(content),crc,name);
   files[name]=content.toString('utf8');
   at+=30+n+size;
  }
  assert.deepEqual(Object.keys(files),['[Content_Types].xml','_rels/.rels','xl/workbook.xml','xl/_rels/workbook.xml.rels','xl/styles.xml','xl/worksheets/sheet1.xml','xl/worksheets/sheet2.xml','xl/worksheets/sheet3.xml']);
  assert(files['xl/workbook.xml'].includes('name="타설일지" sheetId="1" r:id="rId1"'));
  assert(files['xl/workbook.xml'].includes('name="월별물량" sheetId="2" r:id="rId2"'));
  assert(files['xl/workbook.xml'].includes('name="물량집계" sheetId="3" r:id="rId3"'));
  assert(files['xl/workbook.xml'].includes('localSheetId="2"'));
  assert(files['xl/_rels/workbook.xml.rels'].includes('Id="rId4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"'));
  assert(files['xl/worksheets/sheet1.xml'].includes('SUBTOTAL(109,K4:K5)'));
  assert(files['xl/worksheets/sheet2.xml'].includes('2026-11'));
  assert(files['xl/worksheets/sheet2.xml'].includes('SUBTOTAL(109,C4:C5)'));
  assert(files['xl/worksheets/sheet3.xml'].includes('영빈'));
  assert(files['xl/worksheets/sheet3.xml'].includes('SUBTOTAL(109,D4:D5)'));
 });
 await check('getNeonBucketUsage caches for 60s, coalesces concurrent calls, and invalidates on upload or delete',async()=>{
  let listCalls=0;
  const fakeS3={
   S3Client:class{async send(){listCalls++;return {Contents:[{Size:100},{Size:250}],IsTruncated:false};}},
   ListObjectsV2Command:class{},PutObjectCommand:class{},GetObjectCommand:class{},HeadObjectCommand:class{},DeleteObjectsCommand:class{},
  };
  const st=load('lib/neon-storage.ts',{'@aws-sdk/client-s3':fakeS3,'@aws-sdk/s3-request-presigner':{getSignedUrl:async()=>'https://signed'}},{process:{env:{NEON_S3_ENDPOINT:'https://s3.test',NEON_S3_ACCESS_KEY_ID:'k',NEON_S3_SECRET_ACCESS_KEY:'s'}}});
  const [a,b]=await Promise.all([st.getNeonBucketUsage(),st.getNeonBucketUsage()]);
  assert.equal(listCalls,1);assert.equal(a.bytes,350);assert.equal(b.files,2);
  const c=await st.getNeonBucketUsage();
  assert.equal(listCalls,1);assert.equal(c.bytes,350);
  await st.presignNeonUpload('id/p/original-'+'a'.repeat(64),'image/jpeg');
  await st.getNeonBucketUsage();
  assert.equal(listCalls,2);
 });
 await check('photo upload passes AbortSignal and surfaces HTTP 400 as dbError instead of falling through to 404',async()=>{
  let sawSignal=false, downloadCalled=false;
  const mod=load('lib/site-photos-cloud.ts',{
   './site-photos':{listPhotos:async()=>[]},
   './supabase':{supabase:{
    from(){return {select(){return this;},eq(){return this;},abortSignal(){return this;},maybeSingle:async()=>({data:null,error:null})};},
    storage:{from(){return {
     async upload(_path,_blob,opts){
      sawSignal=Boolean(opts && opts.signal && typeof opts.signal.aborted==='boolean');
      return {data:null,error:{code:'HTTP_400',statusCode:'400',message:'한 장당 20MB 이하의 사진만 업로드할 수 있습니다.'}};
     },
     async download(){downloadCalled=true;return {data:null,error:{code:'HTTP_404',message:'not found'}};}
    };}}
   }},
   './cloud-storage':{cloudStorageEnabled:()=>true,blobHash:async()=>'a'.repeat(64),canonical:JSON.stringify},
   './request-timeout':requestTimeout,'./db-error':dbError,'./md5':md5,'./floor':load('lib/floor.ts',{})
  },{Blob,crypto:require('node:crypto').webcrypto});
  const photo={id:'p-400',siteId:site.id,date:'2026-11-25',building:'101동',floor:'1F',name:'big.jpg',createdAt:1};
  await assert.rejects(
   mod.savePhoto(photo,new Blob(['orig'],{type:'image/jpeg'}),new Blob(['thumb'],{type:'image/jpeg'})),
   err=>err && err.dbCode==='HTTP_400' && typeof err.dbDetail==='string' && /사진 업로드에 실패/.test(err.message),
  );
  assert.equal(sawSignal,true);
  assert.equal(downloadCalled,false);
 });
 await check('photoBlob keeps originals out of memory cache and prefetchPhotoOriginals batch-presigns original paths',async()=>{
  let origDownloads=0, thumbDownloads=0, presigned=[];
  const origPath=`${site.id}/p1/original-${'a'.repeat(64)}`;
  const thumbPath=`${site.id}/p1/thumbnail-${'b'.repeat(64)}`;
  const rows=[{id:'p1',site_id:site.id,metadata:{id:'p1',siteId:site.id,name:'a.jpg'},original_path:origPath,thumbnail_path:thumbPath,original_hash:'a'.repeat(64)}];
  const mod=load('lib/site-photos-cloud.ts',{
   './site-photos':{listPhotos:async()=>[]},
   './supabase':{supabase:{
    async loadSitePhotos(){return {data:rows,error:null};},
    storage:{from(){return {
     async presignDownloads(paths){presigned.push(paths);return {data:Object.fromEntries(paths.map(p=>[p,`https://s3.test/${p}`])),error:null};},
     async download(p){
      if(p.includes('/original-'))origDownloads++; else thumbDownloads++;
      return {data:new Blob([p],{type:'image/jpeg'}),error:null};
     }
    };}}
   }},
   './cloud-storage':{cloudStorageEnabled:()=>true},
   './request-timeout':requestTimeout,'./db-error':dbError,'./md5':md5,'./floor':load('lib/floor.ts',{})
  },{Blob});
  const list=await mod.listPhotos(site.id);
  await mod.prefetchPhotoOriginals(list);
  assert.equal(JSON.stringify(presigned),JSON.stringify([[origPath]]));
  await mod.photoBlob(list[0],false);
  await mod.photoBlob(list[0],false);
  assert.equal(thumbDownloads,1); // thumbnail stays cached
  await mod.photoBlob(list[0],true);
  await mod.photoBlob(list[0],true);
  assert.equal(origDownloads,2); // original is not retained in memory blobCache
 });
 await check('retryRead retries transient failures once, skips server refusals/offline/cancel, and caps at 2 attempts',async()=>{
  // 1) Transient Failed to fetch recovers on 2nd attempt.
  let calls=0;
  const recovered=await requestTimeout.retryRead(async()=>{
   calls++;
   if(calls===1)throw dbError.dbError('네트워크 끊김',{code:'',message:'Failed to fetch'});
   return 'ok';
  },{delayMs:1});
  assert.equal(recovered,'ok');assert.equal(calls,2);
  // 2) Server refusal (42501 / HTTP_403) does NOT retry.
  let refusedCalls=0;
  await assert.rejects(requestTimeout.retryRead(async()=>{
   refusedCalls++;
   throw dbError.dbError('권한 거부',{code:'42501',message:'permission denied'});
  },{delayMs:1}),/42501/);
  assert.equal(refusedCalls,1);
  // 3) Offline state does NOT retry.
  const offlineMod=load('lib/request-timeout.ts',{},{AbortSignal,AbortController,setTimeout,clearTimeout,navigator:{onLine:false}});
  let offlineCalls=0;
  await assert.rejects(offlineMod.retryRead(async()=>{
   offlineCalls++;
   throw new TypeError('Failed to fetch');
  },{delayMs:1}),/Failed to fetch/);
  assert.equal(offlineCalls,1);
  // 4) Page leave / cancel skips retry.
  let cancelCalls=0;
  await assert.rejects(requestTimeout.retryRead(async()=>{
   cancelCalls++;
   throw new requestTimeout.RequestTimeoutError('timeout');
  },{delayMs:1,shouldCancel:()=>true}),/timeout/);
  assert.equal(cancelCalls,1);
  // 5) Persistent timeout stops after exactly 2 attempts (never infinite loop).
  let persistentCalls=0;
  await assert.rejects(requestTimeout.retryRead(async()=>{
   persistentCalls++;
   throw new requestTimeout.RequestTimeoutError('still stalled');
  },{delayMs:1}),/still stalled/);
  assert.equal(persistentCalls,2);
 });
 await check('loadCloudLogData and listPhotos recover from one-off network failure and do not retry DB refusal',async()=>{
  const fastRetry={...requestTimeout,retryRead:(run,opts)=>requestTimeout.retryRead(run,{...opts,delayMs:1})};
  let logCalls=0;
  const logApi=load('lib/cloud-log-data.ts',{
   './supabase':{supabase:{async loadLogData(){logCalls++;if(logCalls===1)return {data:null,error:{code:'',message:'Failed to fetch'}};return {data:{sites:[site],logs:[]},error:null};}}},
   './log-data':data,'./request-timeout':fastRetry,'./db-error':dbError
  });
  const loaded=await logApi.loadCloudLogData();
  assert.equal(loaded.sites.length,1);assert.equal(logCalls,2);
  let refusedLogCalls=0;
  const refusedLogApi=load('lib/cloud-log-data.ts',{
   './supabase':{supabase:{async loadLogData(){refusedLogCalls++;return {data:null,error:{code:'28P01',message:'auth failed'}};}}},
   './log-data':data,'./request-timeout':fastRetry,'./db-error':dbError
  });
  await assert.rejects(refusedLogApi.loadCloudLogData(),/28P01/);
  assert.equal(refusedLogCalls,1);
  let photoCalls=0;
  const photoApi=load('lib/site-photos-cloud.ts',{
   './site-photos':{listPhotos:async()=>[]},
   './supabase':{supabase:{async loadSitePhotos(){photoCalls++;if(photoCalls===1)return {data:null,error:{code:'HTTP_503',message:'service unavailable'}};return {data:[],error:null};}}},
   './cloud-storage':{cloudStorageEnabled:()=>true},
   './request-timeout':fastRetry,'./db-error':dbError,'./md5':md5,'./floor':load('lib/floor.ts',{})
  });
  const photos=await photoApi.listPhotos(site.id);
  assert.equal(photos.length,0);assert.equal(photoCalls,2);
 });
 await check('presignDownloads issues 50-item chunks in parallel and merges all URLs',async()=>{
  let inFlight=0,maxInFlight=0,batches=0;
  const neonMod=load('lib/neon-client.ts',{},{
   window:{},URLSearchParams,setTimeout,
   fetch:async(_url,init)=>{
    batches++;inFlight++;if(inFlight>maxInFlight)maxInFlight=inFlight;
    const {paths}=JSON.parse(init.body);
    await new Promise(r=>setTimeout(r,10));
    inFlight--;
    return {ok:true,status:200,json:async()=>({urls:Object.fromEntries(paths.map(p=>[p,`https://s3.test/${p}`]))})};
   },
  });
  const paths=Array.from({length:120},(_,i)=>`${site.id}/p${i}/original-${'a'.repeat(64)}`);
  const res=await neonMod.createNeonStorage(false).from('site-photos').presignDownloads(paths);
  assert.equal(res.error,null);
  assert.equal(batches,3);
  assert.equal(maxInFlight,3);
  assert.equal(Object.keys(res.data).length,120);
 });
 await check('shared volume helpers round decimal sums cleanly and ignore blank, negative or invalid inputs',()=>{
  const rem=load('lib/remicon.ts');
  assert.equal(rem.roundVolume(0.1+0.2),0.3);
  assert.equal(rem.parsePositiveVolume('12.3'),12.3);
  assert.equal(rem.parsePositiveVolume(''),0);
  assert.equal(rem.parsePositiveVolume(null),0);
  assert.equal(rem.parsePositiveVolume(-5),0);
  assert.equal(rem.parsePositiveVolume('NaN'),0);
  assert.equal(rem.sumLogVolumes([{volume:12.3},{volume:'4.1'},{volume:0.2},{volume:''},{volume:null},{volume:-3},{volume:'bad'}]),16.6);
 });
 await check('photoOriginalUrl uses direct presigned URLs, refreshes on archived path change, caches freshly uploaded originals, and preloads up to 2 neighbors',async()=>{
  const origA=`${site.id}/pA/original-${'a'.repeat(64)}`;
  const reducedA=`${site.id}/pA/reduced-2048-${'d'.repeat(64)}`;
  const thumbA=`${site.id}/pA/thumbnail-${'b'.repeat(64)}`;
  const origB=`${site.id}/pB/original-${'c'.repeat(64)}`;
  const thumbB=`${site.id}/pB/thumbnail-${'e'.repeat(64)}`;
  const origC=`${site.id}/pC/original-${'f'.repeat(64)}`;
  const thumbC=`${site.id}/pC/thumbnail-${'0'.repeat(64)}`;
  let currentPathA=origA;
  const dbRows=[
   {id:'pA',site_id:site.id,metadata:{id:'pA',siteId:site.id,name:'a.jpg'},original_path:origA,thumbnail_path:thumbA,original_hash:'a'.repeat(64)},
   {id:'pB',site_id:site.id,metadata:{id:'pB',siteId:site.id,name:'b.jpg'},original_path:origB,thumbnail_path:thumbB,original_hash:'c'.repeat(64)},
   {id:'pC',site_id:site.id,metadata:{id:'pC',siteId:site.id,name:'c.jpg'},original_path:origC,thumbnail_path:thumbC,original_hash:'f'.repeat(64)},
  ];
  const presignCalls=[], batchPresignCalls=[], preloadedSrcs=[];
  let blobUrlSeq=0;
  const preloadedCors=[];
  function FakeImage(){this.decoding='';this.crossOrigin='';Object.defineProperty(this,'src',{set(v){preloadedCors.push(this.crossOrigin);preloadedSrcs.push(v);},get(){return '';}});}
  const mod=load('lib/site-photos-cloud.ts',{
   './site-photos':{listPhotos:async()=>[]},
   './supabase':{supabase:{
    async loadSitePhotos(){return {data:dbRows,error:null};},
    from(){
     let targetId='', isInsert=false;
     const q={
      select(){return q;},insert(){isInsert=true;return q;},eq(col,val){if(col==='id')targetId=val;return q;},abortSignal(){return q;},
      async maybeSingle(){return {data:null,error:null};},
      async single(){return {data:{...dbRows.find(r=>r.id===targetId),original_path:targetId==='pA'?currentPathA:origB},error:null};},
      then(resolve){return Promise.resolve({data:isInsert?{id:'new'}:null,error:null}).then(resolve);}
     };
     return q;
    },
    storage:{from(){return {
     async presignDownload(p,opts){presignCalls.push({p,force:Boolean(opts?.force)});return {data:`https://s3.test/${p}${opts?.force?'?r=1':''}`,error:null};},
     async presignDownloads(paths){batchPresignCalls.push(paths);return {data:Object.fromEntries(paths.map(p=>[p,`https://s3.test/${p}`])),error:null};},
     async upload(p,blob){return {data:{path:p,etag:md5.md5Hex(new Uint8Array(await blob.arrayBuffer()))},error:null};},
     async download(){throw new Error('should not download');}
    };}}
   }},
   './cloud-storage':{cloudStorageEnabled:()=>true,blobHash:async b=>String(await b.text()).padEnd(64,'1').slice(0,64),canonical:JSON.stringify},
   './request-timeout':requestTimeout,'./db-error':dbError,'./md5':md5,'./floor':load('lib/floor.ts',{})
  },{Blob,Image:FakeImage,URL:{createObjectURL:()=>`blob:recent-${++blobUrlSeq}`,revokeObjectURL(){}}});
  const list=await mod.listPhotos(site.id);
  // 1) Direct presigned URL for server photo, then refreshRow picks up archived reduced-2048 path.
  const first=await mod.photoOriginalUrl(list[0]);
  assert.equal(first.url,`https://s3.test/${origA}`);
  assert.equal(first.revoke,false);
  currentPathA=reducedA;
  const refreshed=await mod.photoOriginalUrl(list[0],{refreshRow:true});
  assert.equal(refreshed.url,`https://s3.test/${reducedA}?r=1`);
  assert.equal(refreshed.revoke,false);
  assert.equal(presignCalls[1].force,true);
  // 2) Preload caps at 2 neighbors and deduplicates repeated URLs.
  await mod.preloadPhotoOriginals([list[1],list[2],list[0]]);
  assert.equal(batchPresignCalls.length,1);
  assert.equal(batchPresignCalls[0].length,2);
  assert.equal(preloadedSrcs.length,2);
  assert.deepEqual(preloadedCors,['anonymous','anonymous']);
  await mod.preloadPhotoOriginals([list[1],list[2]]);
  assert.equal(preloadedSrcs.length,2);
  assert.deepEqual(preloadedCors,['anonymous','anonymous']);
  // 3) Freshly uploaded photo serves cached thumbnail and original without server download/presign.
  const freshPhoto={id:'pFresh',siteId:site.id,date:'2026-12-16',building:'101동',floor:'5F',name:'fresh.jpg',size:5,createdAt:1};
  const origBlob=new Blob(['orig1'],{type:'image/jpeg'});
  const thumbBlob=new Blob(['thmb1'],{type:'image/jpeg'});
  await mod.savePhoto(freshPhoto,origBlob,thumbBlob);
  assert.equal(await mod.readCachedPhotoThumbnailBlob(freshPhoto).text(),'thmb1');
  const presignCountBefore=presignCalls.length;
  const freshUrl=await mod.photoOriginalUrl(freshPhoto);
  assert.equal(freshUrl.revoke,true);
  assert.equal(presignCalls.length,presignCountBefore);
 });
 await check('upload-time 2048px viewer copy is saved with reduced_hash, preferred by viewer URLs, reused/cleaned on archive, and purged on hard delete',async()=>{
  // 1) savePhoto uploads 3 files (original, thumbnail, reduced-2048) and records reduced_hash; viewer prefers reduced-2048 while download stays original.
  const uploadedPaths=[], insertedRows=[], presignViewerCalls=[], presignSingleCalls=[];
  const viewerHash='v'.repeat(64).replace(/v/g,'e');
  const origHash='a'.repeat(64);
  const thumbHash='b'.repeat(64);
  const mod=load('lib/site-photos-cloud.ts',{
   './site-photos':{listPhotos:async()=>[]},
   './supabase':{supabase:{
    async loadSitePhotos(){
     return {data:[{
      id:'pV',site_id:site.id,metadata:{id:'pV',siteId:site.id,name:'v.jpg'},
      original_path:`${site.id}/pV/original-${origHash}`,
      thumbnail_path:`${site.id}/pV/thumbnail-${thumbHash}`,
      original_hash:origHash,reduced_hash:viewerHash,archived_at:null,
     }],error:null};
    },
    from(){
     const q={
      select(){return q;},insert(row){insertedRows.push(row);return q;},eq(){return q;},abortSignal(){return q;},
      async maybeSingle(){return {data:null,error:null};},
      then(resolve){return Promise.resolve({data:{id:'pNew'},error:null}).then(resolve);}
     };
     return q;
    },
    storage:{from(){return {
     async upload(p,blob){uploadedPaths.push(p);return {data:{path:p,etag:md5.md5Hex(new Uint8Array(await blob.arrayBuffer()))},error:null};},
     async presignDownloads(paths){presignViewerCalls.push(paths);return {data:Object.fromEntries(paths.map(p=>[p,`https://s3.test/${p}`])),error:null};},
     async presignDownload(p){presignSingleCalls.push(p);return {data:`https://s3.test/${p}`,error:null};},
     async download(p){return {data:new Blob([p],{type:'image/jpeg'}),error:null};}
    };}}
   }},
   './cloud-storage':{cloudStorageEnabled:()=>true,blobHash:async b=>({orig:origHash,thumb:thumbHash,viewer:viewerHash})[await b.text()],canonical:JSON.stringify},
   './request-timeout':requestTimeout,'./db-error':dbError,'./md5':md5,'./floor':load('lib/floor.ts',{})
  },{Blob});
  const photo={id:'pNew',siteId:site.id,date:'2026-12-16',building:'101동',floor:'5F',name:'new.jpg',size:1000,createdAt:1};
  await mod.savePhoto(photo,new Blob(['orig'],{type:'image/jpeg'}),new Blob(['thumb'],{type:'image/jpeg'}),new Blob(['viewer'],{type:'image/jpeg'}));
  assert.equal(uploadedPaths.length,3);
  assert(uploadedPaths.some(p=>p.endsWith(`/reduced-2048-${viewerHash}`)));
  assert.equal(insertedRows[0].reduced_hash,viewerHash);
  const loaded=await mod.listPhotos(site.id);
  await mod.prefetchPhotoViewerUrls(loaded);
  assert.equal(presignViewerCalls[0][0],`${site.id}/pV/reduced-2048-${viewerHash}`);
  const viewerUrl=await mod.photoOriginalUrl(loaded[0]);
  assert.equal(viewerUrl.url,`https://s3.test/${site.id}/pV/reduced-2048-${viewerHash}`);
  const forcedOrigUrl=await mod.photoOriginalUrl(loaded[0],{forceOriginal:true});
  assert.equal(forcedOrigUrl.url,`https://s3.test/${site.id}/pV/original-${origHash}`);
  assert.equal(await (await mod.photoBlob(loaded[0],true)).text(),`${site.id}/pV/original-${origHash}`);

  // 2) archive-site-photo removes stale browser 2048px when replaced by a different reduced_hash, and keeps it when reused.
  const crypto=require('node:crypto');
  const newBuf=Buffer.from('sharp-2048-copy');
  const newHash=crypto.createHash('sha256').update(newBuf).digest('hex');
  const oldViewerHash='c'.repeat(64);
  const removedBatches=[];
  const makeArchiveRoute=(prevReducedHash,reducedBuf)=>load('app/api/archive-site-photo/route.ts',{
   'node:crypto':{default:crypto,...crypto},
   '@/lib/neon':{
    noStoreJson:(body,status=200)=>({status,body}),
    getNeonSql:()=>({async query(sql){
     if(sql.includes('photo_archive_secret_matches'))return [{ok:true}];
     if(sql.includes('SELECT id, site_id'))return [{id:'p1',site_id:site.id,metadata:{},original_path:`${site.id}/p1/original-${origHash}`,original_hash:origHash,archived_at:null,reduced_hash:prevReducedHash}];
     return [{id:'p1'}];
    }})
   },
   '@/lib/storage-admin':{
    downloadSitePhotoObject:async()=>reducedBuf.buffer.slice(reducedBuf.byteOffset,reducedBuf.byteOffset+reducedBuf.byteLength),
    removeSitePhotoObjects:async paths=>{removedBatches.push(paths);return {removed:paths.length,failed:[]};}
   }
  },{Buffer});
  const archReplaced=makeArchiveRoute(oldViewerHash,newBuf);
  const res1=await archReplaced.POST({
   headers:{get:()=>'sec'},
   json:async()=>({action:'archive',id:'p1',original_path:`${site.id}/p1/original-${origHash}`,original_hash:origHash,reduced_path:`${site.id}/p1/reduced-2048-${newHash}`,reduced_hash:newHash,archive_name:'D:\\a.jpg'})
  });
  assert.equal(res1.status,200);
  assert.equal(JSON.stringify(removedBatches),JSON.stringify([[`${site.id}/p1/original-${origHash}`],[`${site.id}/p1/reduced-2048-${oldViewerHash}`]]));
  removedBatches.length=0;
  const archReused=makeArchiveRoute(newHash,newBuf);
  const res2=await archReused.POST({
   headers:{get:()=>'sec'},
   json:async()=>({action:'archive',id:'p1',original_path:`${site.id}/p1/original-${origHash}`,original_hash:origHash,reduced_path:`${site.id}/p1/reduced-2048-${newHash}`,reduced_hash:newHash,archive_name:'D:\\a.jpg'})
  });
  assert.equal(res2.status,200);
  assert.equal(JSON.stringify(removedBatches),JSON.stringify([[`${site.id}/p1/original-${origHash}`]]));

  // 3) purge-deleted-photos removes original, thumbnail, and upload-time reduced-2048 without duplicates.
  let purgedPaths=[];
  const purgeRoute=load('app/api/cron/purge-deleted-photos/route.ts',{
   '@/lib/neon':{
    noStoreJson:(body,status=200)=>({status,body}),
    getNeonSql:()=>({async query(sql){
     if(sql.includes('reduced_hash IS NOT NULL'))return [{id:'p1',site_id:site.id,reduced_hash:oldViewerHash},{id:'p2',site_id:site.id,reduced_hash:newHash}];
     return [
      {id:'p1',original_path:`${site.id}/p1/original-${origHash}`,thumbnail_path:`${site.id}/p1/thumbnail-${thumbHash}`},
      {id:'p2',original_path:`${site.id}/p2/reduced-2048-${newHash}`,thumbnail_path:`${site.id}/p2/thumbnail-${thumbHash}`},
     ];
    }})
   },
   '@/lib/storage-admin':{removeSitePhotoObjects:async paths=>{purgedPaths=paths;return {removed:paths.length,failed:[]};}}
  },{URL,process:{env:{CRON_SECRET:'cron-test'}}});
  const pRes=await purgeRoute.GET({url:'https://app.test/api/cron/purge-deleted-photos',headers:{get:()=>'Bearer cron-test'}});
  assert.equal(pRes.status,200);
  assert.equal(purgedPaths.length,5);
  assert(purgedPaths.includes(`${site.id}/p1/reduced-2048-${oldViewerHash}`));
 });
 await check('presignNeonDownload sets 1h immutable Cache-Control and 2048px viewer disk cache serves reloads without presign or download',async()=>{
  // 1) presignNeonDownload sets ResponseCacheControl + 3600s expiry, while presignNeonUpload keeps 300s expiry.
  const signedCalls=[];
  const fakeS3={
   S3Client:class{async send(){return {};}},
   ListObjectsV2Command:class{},
   PutObjectCommand:class{constructor(input){this.kind='put';this.input=input;}},
   GetObjectCommand:class{constructor(input){this.kind='get';this.input=input;}},
   HeadObjectCommand:class{},DeleteObjectsCommand:class{},
  };
  const st=load('lib/neon-storage.ts',{
   '@aws-sdk/client-s3':fakeS3,
   '@aws-sdk/s3-request-presigner':{getSignedUrl:async(_c,cmd,opts)=>{signedCalls.push({cmd,opts});return 'https://signed.test';}},
  },{process:{env:{NEON_S3_ENDPOINT:'https://s3.test',NEON_S3_ACCESS_KEY_ID:'k',NEON_S3_SECRET_ACCESS_KEY:'s'}}});
  await st.presignNeonUpload(`${site.id}/p1/original-${'a'.repeat(64)}`,'image/jpeg');
  await st.presignNeonDownload(`${site.id}/p1/reduced-2048-${'b'.repeat(64)}`);
  assert.equal(signedCalls[0].cmd.kind,'put');
  assert.equal(signedCalls[0].opts.expiresIn,300);
  assert.equal(signedCalls[1].cmd.kind,'get');
  assert.equal(signedCalls[1].cmd.input.ResponseCacheControl,'private, max-age=3600, immutable');
  assert.equal(signedCalls[1].opts.expiresIn,3600);

  // 2) Viewer Cache API stores only reduced-2048 copies, skips presign/network on reload, and evicts past 40 items.
  const stores=new Map();
  const fakeCaches={
   async open(name){
    if(!stores.has(name))stores.set(name,new Map());
    const map=stores.get(name);
    return {
     async match(k){return map.has(k)?{blob:async()=>map.get(k)}:undefined;},
     async put(k,res){map.set(k,await res.blob());},
     async keys(){return Array.from(map.keys());},
     async delete(k){map.delete(k);},
    };
   },
   async delete(name){stores.delete(name);},
  };
  const viewerHash='e'.repeat(64), origHash='a'.repeat(64), thumbHash='b'.repeat(64);
  const rows=[
   {id:'p1',site_id:site.id,metadata:{id:'p1',siteId:site.id,name:'a.jpg'},original_path:`${site.id}/p1/original-${origHash}`,thumbnail_path:`${site.id}/p1/thumbnail-${thumbHash}`,original_hash:origHash,reduced_hash:viewerHash,archived_at:null},
   {id:'pOrigOnly',site_id:site.id,metadata:{id:'pOrigOnly',siteId:site.id,name:'orig.jpg'},original_path:`${site.id}/pOrigOnly/original-${origHash}`,thumbnail_path:`${site.id}/pOrigOnly/thumbnail-${thumbHash}`,original_hash:origHash,reduced_hash:null,archived_at:null},
  ];
  let batchPresigns=0, singlePresigns=0, fetchCalls=0, blobSeq=0;
  const makeMod=()=>load('lib/site-photos-cloud.ts',{
   './site-photos':{listPhotos:async()=>[]},
   './supabase':{supabase:{
    async loadSitePhotos(){return {data:rows,error:null};},
    storage:{from(){return {
     async presignDownloads(paths){batchPresigns++;return {data:Object.fromEntries(paths.map(p=>[p,`https://s3.test/${p}`])),error:null};},
     async presignDownload(p){singlePresigns++;return {data:`https://s3.test/${p}`,error:null};},
    };}}
   }},
   './cloud-storage':{cloudStorageEnabled:()=>true},
   './request-timeout':requestTimeout,'./db-error':dbError,'./md5':md5,'./floor':load('lib/floor.ts',{})
  },{
   window:{caches:fakeCaches},Response,Blob,
   URL:{createObjectURL:()=>`blob:disk-${++blobSeq}`,revokeObjectURL(){}},
   fetch:async()=>{fetchCalls++;return {ok:true,blob:async()=>new Blob(['2048-bytes'],{type:'image/jpeg'})};},
  });
  const mod1=makeMod();
  const list1=await mod1.listPhotos(site.id);
  const firstUrl=await mod1.photoOriginalUrl(list1[0]);
  assert.equal(firstUrl.revoke,false);
  assert.equal(singlePresigns,1);
  await mod1.cachePhotoViewerFromUrl(list1[0],firstUrl.url);
  await mod1.cachePhotoViewerFromUrl(list1[1],`https://s3.test/${rows[1].original_path}`);
  assert.equal(fetchCalls,1,'only reduced-2048 is written to viewer disk cache, never /original-');
  assert.equal(stores.get('cp-site-photo-viewer-v1').size,1);

  // Fresh module (simulating page reload): p1 hits Cache API with 0 presigns and 0 fetches.
  const mod2=makeMod();
  const list2=await mod2.listPhotos(site.id);
  await mod2.prefetchPhotoViewerUrls([list2[0]]);
  assert.equal(batchPresigns,0);
  const reloadedUrl=await mod2.photoOriginalUrl(list2[0]);
  assert.equal(reloadedUrl.revoke,true);
  assert.equal(singlePresigns,1);
  assert.equal(fetchCalls,1);

  // Cap eviction at 40 entries.
  const viewerStore=stores.get('cp-site-photo-viewer-v1');
  for(let i=0;i<42;i++)viewerStore.set(`https://photo-viewer.local/seed-${i}`,new Blob(['x'],{type:'image/jpeg'}));
  const extraHash='d'.repeat(64);
  rows.push({id:'pExtra',site_id:site.id,metadata:{id:'pExtra',siteId:site.id,name:'e.jpg'},original_path:`${site.id}/pExtra/original-${origHash}`,thumbnail_path:`${site.id}/pExtra/thumbnail-${thumbHash}`,original_hash:origHash,reduced_hash:extraHash,archived_at:null});
  const list3=await mod2.listPhotos(site.id);
  await mod2.cachePhotoViewerFromUrl(list3[2],`https://s3.test/${site.id}/pExtra/reduced-2048-${extraHash}`);
  assert.equal(viewerStore.size,40);
 });
 await check('pending-archive summary=1 aggregates in SQL, preserves legacy route, and pendingArchive caches/coalesces until invalidated',async()=>{
  // 1) /api/db/photos?mode=pending-archive&summary=1 returns single SQL aggregate object, while legacy omits summary.
  const queries=[];
  const routeMod=load('app/api/db/photos/route.ts',{
   '@/lib/neon':{
    dbErrorResponse:(e,m)=>({status:500,body:{error:m}}),
    noStoreJson:(body,status=200)=>({status,body}),
    toIsoStringOrNull:v=>v??null,
    getNeonSql:()=>({async query(sql){
     queries.push(sql);
     if(sql.includes('COUNT(*)'))return [{count:'3',oldest:'1700000000000'}];
     return [{created:1700000000000,deleted:null}];
    }}),
   },
   '@/lib/neon-storage':{invalidateNeonBucketUsageCache(){}},
  },{URL});
  const sumRes=await routeMod.GET({url:'https://app.test/api/db/photos?mode=pending-archive&summary=1'});
  assert.equal(sumRes.status,200);
  assert.equal(JSON.stringify(sumRes.body.data),JSON.stringify({count:3,oldest:1700000000000}));
  const legacyRes=await routeMod.GET({url:'https://app.test/api/db/photos?mode=pending-archive'});
  assert.equal(legacyRes.status,200);
  assert.equal(Array.isArray(legacyRes.body.data),true);
  assert.equal(queries.length,2);

  // 2) pendingArchive parses summary object, coalesces concurrent calls, caches 5m, and refreshes on invalidate/force.
  let apiCalls=0;
  const store=new Map();
  const fakeLocalStorage={
   getItem:k=>store.get(k)??null,
   setItem:(k,v)=>store.set(k,v),
   removeItem:k=>store.delete(k),
  };
  const mod=load('lib/site-photos-cloud.ts',{
   './site-photos':{listPhotos:async()=>[]},
   './supabase':{supabase:{
    from(){
     const q={
      select(){return q;},is(){return q;},abortSignal(){return q;},
      async limit(){
       apiCalls++;
       await new Promise(r=>setTimeout(r,5));
       return {data:{count:apiCalls,oldest:1700000000000+apiCalls},error:null};
      },
     };
     return q;
    },
   }},
   './cloud-storage':{cloudStorageEnabled:()=>true},
   './request-timeout':requestTimeout,'./db-error':dbError,'./md5':md5,'./floor':load('lib/floor.ts',{})
  },{window:{localStorage:fakeLocalStorage}});
  const [a,b]=await Promise.all([mod.pendingArchive(),mod.pendingArchive()]);
  assert.equal(apiCalls,1);
  assert.equal(JSON.stringify(a),JSON.stringify({count:1,oldest:1700000000001}));
  assert.equal(JSON.stringify(b),JSON.stringify(a));
  const cached=await mod.pendingArchive();
  assert.equal(apiCalls,1);
  assert.equal(cached.count,1);
  mod.invalidatePendingArchiveCache();
  const afterInvalid=await mod.pendingArchive();
  assert.equal(apiCalls,2);
  assert.equal(afterInvalid.count,2);
  const forced=await mod.pendingArchive(true);
  assert.equal(apiCalls,3);
  assert.equal(forced.count,3);
 });
 await check('AbortError skips dbError console.error, aborts timed() without RequestTimeoutError, and is not retried',async()=>{
  const abortLogs=[],localDbErr=load('lib/db-error.ts',{},{console:{error:(...a)=>abortLogs.push(a)}});
  assert.equal(localDbErr.isAbortError(Object.assign(new Error('The user aborted a request.'),{name:'AbortError'})),true);
  assert.equal(localDbErr.isAbortError({code:'',message:'AbortError'}),true);
  assert.equal(localDbErr.isAbortError({code:'42501',message:'AbortError'}),false);
  assert.equal(localDbErr.isAbortError({code:'',message:'Failed to fetch'}),false);
  localDbErr.dbError('중단됨',{code:'',message:'AbortError'});
  localDbErr.dbError('중단됨',Object.assign(new Error('aborted'),{name:'AbortError'}));
  assert.equal(abortLogs.length,0);
  localDbErr.dbError('실제 오류',{code:'',message:'Failed to fetch'});
  assert.equal(abortLogs.length,1);
  const ext=new AbortController();
  const pending=requestTimeout.timed(sig=>new Promise((_,rej)=>sig.addEventListener('abort',()=>rej(Object.assign(new Error('aborted'),{name:'AbortError'})))),'시간 초과',5000,ext.signal);
  ext.abort();
  await assert.rejects(pending,e=>Boolean(e)&&e.name==='AbortError'&&!(e instanceof requestTimeout.RequestTimeoutError));
  assert.equal(requestTimeout.isTransientReadError(Object.assign(new Error('AbortError'),{name:'AbortError'})),false);
 });
 console.log(count+' data safety checks passed; no network calls.');
})().catch(e=>{console.error(e);process.exitCode=1;});
