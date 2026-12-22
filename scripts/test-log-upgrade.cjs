// Uses actual TS modules with in-memory storage and mocked React/DB only.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const root = path.join(__dirname, '..');
function memory() {
  const entries = new Map();
  return { entries, get length() { return entries.size; }, key(i) { return [...entries.keys()][i] ?? null; }, getItem(k) { return entries.get(k) ?? null; }, setItem(k,v) { entries.set(k,v); }, removeItem(k) { entries.delete(k); } };
}
const storage = memory(), cache = {};
class TestNode {}
function load(file, extras = {}, globals = {}) {
  const code = ts.transpileModule(fs.readFileSync(path.join(root,file),'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  const module = { exports: {} };
  vm.runInNewContext(code, { module, exports: module.exports, require(id) {
    if (id in extras) return extras[id];
    if (id === '@/lib/site-photos-queue') return cache['lib/site-photos-queue.ts'] ||= load('lib/site-photos-queue.ts');
    if (id === '@/lib/log-audit') return cache['lib/log-audit.ts'] ||= load('lib/log-audit.ts');
    if (id === '@/lib/log-export') return cache['lib/log-export.ts'] ||= load('lib/log-export.ts');
    if (id === '@/lib/browser-files') return load('lib/browser-files.ts', {}, globals);
    if (id === '@/lib/photo-viewer') return load('lib/photo-viewer.ts', {
      './photo-vaults': extras['@/lib/photo-vaults'] || (cache['lib/photo-vaults.ts'] ||= load('lib/photo-vaults.ts')),
      './site-photos-queue': extras['@/lib/site-photos-queue'] || (cache['lib/site-photos-queue.ts'] ||= load('lib/site-photos-queue.ts')),
    }, globals);
    if (id === '@/lib/photo-transfer') return load('lib/photo-transfer.ts', {
      './photo-zip': extras['@/lib/photo-zip'] || (cache['lib/photo-zip.ts'] ||= load('lib/photo-zip.ts')),
      './browser-files': load('lib/browser-files.ts', {}, globals),
      './photo-viewer': load('lib/photo-viewer.ts', {
        './photo-vaults': extras['@/lib/photo-vaults'] || (cache['lib/photo-vaults.ts'] ||= load('lib/photo-vaults.ts')),
        './site-photos-queue': extras['@/lib/site-photos-queue'] || (cache['lib/site-photos-queue.ts'] ||= load('lib/site-photos-queue.ts')),
      }, globals),
    }, globals);
    if (id.startsWith('.')) {
      const base = path.posix.normalize(path.posix.join(path.posix.dirname(file), id));
      if (fs.existsSync(path.join(root, base + '.tsx'))) return load(base + '.tsx', extras, globals);
      const resolved = base + '.ts';
      return cache[resolved] ||= load(resolved);
    }
    throw new Error(`Unexpected dependency ${id}`);
  }, localStorage: storage, process:{env:{NEXT_PUBLIC_CON1_QA:'true'}}, TextEncoder, Error, crypto:require('node:crypto').webcrypto, structuredClone, ...globals });
  return module.exports;
}
const model = load('lib/pouring-progress.ts'), data = load('lib/log-data.ts'), backup = load('lib/app-backup.ts');
const site = { id:'site-a',name:'검증 현장' };
const log = { ...data.newLog(site.id), id:'log-a', building:'101동',floor:'1F',date:'2026-08-01',volume:10,remarks:'특이사항' };
const same = (a,b) => assert.equal(JSON.stringify(a),JSON.stringify(b));
let count=0;
async function check(name,run) { await run(); count++; console.log(`PASS ${name}`); }
function find(node,type) { if (!node || typeof node !== 'object') return null; if(Array.isArray(node)){for(const child of node){const match=find(child,type);if(match)return match;}return null;} if(node.type===type)return node;return find(node.props?.children,type); }
// 작업 기록 stub: records what the app reports, runs tracked work as is.
const events=[];
let pageLeaving=false;
const eventLogStub={logEvent:e=>events.push(e),noteAction(){},startEventLog(){},markPageLeaving(){pageLeaving=true;},resetPageLeaving(){pageLeaving=false;},isPageLeaving:()=>pageLeaving,describeError:e=>({message:e instanceof Error?e.message:String(e),unexpected:!(e instanceof Error&&e.name==='Error')}),
  tracked:async(info,run,okTarget)=>{try{const v=await run();events.push({...info,outcome:'ok',target:okTarget?okTarget(v)??info.target:info.target});return v;}catch(e){events.push({...info,outcome:'error',message:e&&e.message});throw e;}}};
function appHarness(result, local = false, overrides = {}) {
  pageLeaving=false;
  const states = [], refs = []; let cursor=0, refCursor=0, effects=[], csv='';const navigation=[],alerts=[];
  states[0]=[site];states[1]=site.id;states[2]=[log];states[5]=!local;states[6]=false;states[7]='';states[8]=true;
  const react = {useState(initial){const i=cursor++;if(!(i in states))states[i]=typeof initial==='function'?initial():initial;return [states[i],value=>{states[i]=typeof value==='function'?value(states[i]):value;}];},useEffect(effect){effects.push(effect);},useMemo(fn){return fn();},useRef(value){const i=refCursor++;return refs[i] ||= {current:value};}};
  const jsx=(type,props)=>({type,props});
  const supabase={from(){const q={update(){return q;},insert(){return q;},delete(){return q;},eq(){return q;},select(){return q;},abortSignal(){return q;},single:async()=>result,maybeSingle:async()=>result,then:(resolve,reject)=>Promise.resolve(result).then(resolve,reject)};return q;}};
  const dynamicStub = loader => {
    const match = String(loader).match(/\.([A-Z]\w*)\b|components\/([A-Z]\w*)|\.\/([A-Z]\w*)/);
    return match ? (match[1] || match[2] || match[3]) : 'DynamicComponent';
  };
  const deps = {react,'react/jsx-runtime':{jsx,jsxs:jsx},'next/dynamic':{default:dynamicStub},'next/navigation':{useRouter:()=>({push:url=>navigation.push(url)})},'@/lib/supabase':{supabase,checkSupabaseHealth:async()=>false},'@/lib/log-data':data,'@/lib/site-archive':load('lib/site-archive.ts'),'@/lib/pouring-progress':model,'./BackupManager':{BackupManager:'BackupManager'}};
  deps['@/lib/site-code']=load('lib/site-code.ts');
  deps['@/lib/cloud-log-data']={loadCloudLogData:async()=>({sites:[site],logs:[log]})};
  deps['@/lib/xlsx']=load('lib/xlsx.ts',{},{TextEncoder});deps['@/lib/log-export']=load('lib/log-export.ts',{'./xlsx':deps['@/lib/xlsx'],'./strength':load('lib/strength.ts'),'./watering':load('lib/watering.ts')});deps['@/lib/pouring-progress']={...model,downloadFile:(name,content)=>{assert(name.endsWith('.xlsx'));csv=Buffer.from(content).toString('utf8');}};
  deps['@/lib/watering']=load('lib/watering.ts');
  deps['@/lib/strength']=load('lib/strength.ts');
  deps['@/lib/remicon']=load('lib/remicon.ts');
  deps['@/lib/comma-space']=load('lib/comma-space.ts');
  deps['@/lib/floor']=load('lib/floor.ts');
  deps['@/lib/date-only']=load('lib/date-only.ts');
  deps['@/lib/site-photos-cloud']={listPhotos:async()=>[],markPhotosDeleted:async()=>{}};
  deps['@/lib/cloud-storage']={cloudStorageEnabled:()=>false};
  deps['@/lib/event-log']=eventLogStub;
  deps['@/components/ConfirmDialog']={askConfirm:async()=>true,ConfirmHost:'ConfirmHost'};
  deps['@/lib/db-error']=load('lib/db-error.ts',{},{console:{error(){}}});
  deps['@/lib/request-timeout']=load('lib/request-timeout.ts',{},{AbortSignal,AbortController,setTimeout,clearTimeout});
  deps['@/lib/use-site-weather']={useTodayWeather:()=>({grid:'',weather:null,at:0,error:''}),useWeatherWarnings:()=>({code:'',data:null,error:''})};
  Object.assign(deps,overrides);
  for(const name of ['Header','SummaryCards','RecordTable','SiteModal','PrintView','PouringProgress','Progress3DPage','SitePhotos'])deps[`@/components/${name}`]={[name]:name};
  const location={search:'',assign:url=>navigation.push(url)};
  const app=load('components/ConcreteApp.tsx',deps,{confirm:()=>true,alert:message=>alerts.push(message),window:{location,addEventListener(){},removeEventListener(){}},URLSearchParams,setTimeout:()=>{},Blob:class{constructor(parts){csv=parts.join('');}},URL:{createObjectURL:()=> 'blob:test'},document:{createElement:()=>({setAttribute(){},click(){}}),body:{appendChild(){},removeChild(){}}}});
  return {states,navigation,alerts,location,get csv(){return csv;},get effects(){return effects;},render(){cursor=0;refCursor=0;effects=[];return app.ConcreteApp({initialView:arguments[0]||'logs'});}};
}
function uiHarness(file, name, props, extra = {}) {
  let cursor=0,refCursor=0,effects=[];const states=[],refs=[];
  const react={useState(initial){const i=cursor++;if(!(i in states))states[i]=typeof initial==='function'?initial():initial;return [states[i],v=>{states[i]=typeof v==='function'?v(states[i]):v;}];},useEffect(fn){effects.push(fn);},useCallback(fn){return fn;},useMemo(fn){return fn();},useRef(value){return refs[refCursor++] ||= {current:value};}};
  const jsx=(type,props)=>({type,props});
  const events=new Map();
  const exports=load(file,{react,'react/jsx-runtime':{jsx,jsxs:jsx},'./Modal':{Modal:'Modal'},'./ConfirmDialog':{askConfirm:async()=>true},'./PhotoDuplicateModal':{PhotoDuplicateModal:'PhotoDuplicateModal'},'@/lib/photo-duplicate':load('lib/photo-duplicate.ts'),'@/lib/clipboard-images':load('lib/clipboard-images.ts'),'./WateringSelect':{WateringSelect:'WateringSelect'},'./MobileLogSheet':{MobileLogSheet:'MobileLogSheet'},'./ShortDateInput':{ShortDateInput:'ShortDateInput'},'./DailyReportDialog':{DailyReportDialog:'DailyReportDialog'},'./VolumeSummaryDialog':{VolumeSummaryDialog:'VolumeSummaryDialog'},'./ExportMenu':{ExportMenu:'ExportMenu'},'./SiteAddressFields':{SiteAddressFields:'SiteAddressFields'},'./WeatherCuringHelper':{LogWeatherHelperBar:'LogWeatherHelperBar',MobileCuringNotice:'MobileCuringNotice'},'./WeatherHourlyPanel':{WeatherHourlyPanel:'WeatherHourlyPanel'},'@/lib/curing-guide':load('lib/curing-guide.ts'),'@/lib/kma-asos':load('lib/kma-asos.ts'),'@/lib/kma-weather':load('lib/kma-weather.ts'),'@/lib/use-site-weather':load('lib/use-site-weather.ts',{react},{setTimeout,clearTimeout}),'@/lib/smooth-wheel':{smoothWheel(){}},'@/lib/event-log':eventLogStub,'@/lib/kma-area':load('lib/kma-area.ts'),'@/lib/kakao-area':{fetchAddressArea:async()=>null},'@/lib/site-photos-cloud':{photoArchive:()=>undefined,pendingArchive:async()=>null,archiveDelay:()=>null,listPhotos:async()=>[]},'@/lib/progress-structure':load('lib/progress-structure.ts'),'@/lib/progress-rebase':load('lib/progress-rebase.ts'),'@/lib/site-archive':load('lib/site-archive.ts'),'@/lib/site-code':load('lib/site-code.ts'),'@/lib/date-only':load('lib/date-only.ts'),'@/lib/pouring-progress':load('lib/pouring-progress.ts'),'@/lib/watering':load('lib/watering.ts'),'@/lib/floor':load('lib/floor.ts'),'@/lib/strength':load('lib/strength.ts'),'@/lib/remicon':load('lib/remicon.ts'),'@/lib/log-data':data,'lucide-react':new Proxy({}, {get:(_,name)=>name}),...extra},{Node:TestNode,CSS:{escape:value=>value},performance,setTimeout,clearTimeout,cancelAnimationFrame(){},requestAnimationFrame:fn=>fn(),document:{querySelector:()=>null,addEventListener:(type,fn)=>events.set(type,fn),removeEventListener:(type)=>events.delete(type)},window:{addEventListener(){},removeEventListener(){}}});
  return {states,events,get effects(){return effects;},render(){cursor=0;refCursor=0;effects=[];return exports[name](props);}};
}
(async()=>{
  await check('standalone strengths gain one MPa while empty and mixed specifications survive',()=>{
    const {normalizeStrength:format}=load('lib/strength.ts');
    for(const [input,expected] of [['30','30MPa'],[' 30 ','30MPa'],['30 MPa','30MPa'],['30mpa','30MPa'],['30MPaMPa','30MPa'],['30.5','30.5MPa'],['0','0MPa'],['',''],['  ',''],[null,''],[undefined,''],['40-210','40-210'],['25-24-150','25-24-150'],['27, 30MPa','27, 30MPa'],['27MPa(기둥 40MPa 12M3)','27MPa(기둥 40MPa 12M3)'],['30MPA','30MPa'],['27, 30MPA','27, 30MPa'],['27, 30Mpa','27, 30MPa'],['24MPa(기둥 35Mpa 30M3)','24MPa(기둥 35MPa 30M3)'],['27, 30 mpa','27, 30MPa']]){
      assert.equal(format(input),expected);assert.equal(format(format(input)),expected);
    }
  });
  await check('strength typing stays raw until blur in quick add and inline edit',()=>{
    const all=(n,type)=>!n||typeof n!=='object'?[]:Array.isArray(n)?n.flatMap(x=>all(x,type)):[...(n.type===type?[n]:[]),...all(n.props?.children,type)];
    const h=uiHarness('components/RecordTable.tsx','RecordTable',{logs:[log],site,filters:data.emptyLogFilters(),sort:data.defaultLogSort});
    let input=all(h.render(),'input').find(n=>n.props['aria-label']==='새 일지 타설강도');
    input.props.onChange({target:{value:'30'}});input=all(h.render(),'input').find(n=>n.props['aria-label']==='새 일지 타설강도');assert.equal(input.props.value,'30');
    input.props.onBlur({target:{value:'30'}});assert.equal(all(h.render(),'input').find(n=>n.props['aria-label']==='새 일지 타설강도').props.value,'30MPa');
    h.states[2]=log.id;h.states[3]={...log,strength:'35 MPa'};input=all(h.render(),'input').find(n=>n.props['aria-label']==='수정 일지 타설강도');input.props.onBlur({target:{value:'35 MPa'}});assert.equal(h.states[3].strength,'35MPa');
  });
  await check('strength submission normalizes even without blur and CSV matches saved strength',async()=>{
    const h=appHarness(null,true);storage.entries.clear();storage.setItem('cp_sites',JSON.stringify([site]));storage.setItem('cp_logs',JSON.stringify([log]));
    const before={...log,strength:'33',curing_protection:'원본 보양'};
    await find(h.render(),'RecordTable').props.onQuickUpdateLog(log.id,before);
    same(JSON.parse(storage.getItem('cp_logs'))[0],{...before,strength:'33MPa'});
    find(h.render(),'RecordTable').props.onExportExcel();assert(h.csv.includes('33MPa'));assert(!h.csv.includes('MPaMPa'));
  });
  await check('watering dropdown offers four choices and retains nonstandard existing content',()=>{
    const props={value:'1일 2회 살수 실시',onChange(){},'aria-label':'살수'};
    const show=value=>uiHarness('components/WateringSelect.tsx','WateringSelect',{...props,value}).render();
    const tree=show(props.value);
    assert.equal(tree.type,'select');assert.equal(tree.props.value,'1일 2회 살수');
    assert.equal(JSON.stringify(tree).includes('실시'),false);
    for(let i=1;i<=4;i++)assert(JSON.stringify(tree).includes(`1일 ${i}회 살수`));
    assert.equal(show('1일 0회 살수 실시').props.value,'1일 0회 살수');
    assert(JSON.stringify(show('1일 0회 살수 실시')).includes('(기존 내용)'));
    assert.equal(show('').props.value,'');
    const watering=load('lib/watering.ts');
    for(const value of ['','살수 없음','1일 4회 살수'])assert.equal(watering.normalizeWatering(value),value);
    for(const [input,expected] of [['없음','1일 0회 살수'],['1일 0회 살수 실시','1일 0회 살수'],['1일 1회 살수','1일 1회 살수']])assert.equal(watering.normalizeWatering(input),expected);
    for(const [input,expected] of [['비닐보양','비닐 보양'],['비닐 보양','비닐 보양'],['천막보양','천막 보양'],['기계 미장','기계미장'],['바닥기계미장','바닥기계미장'],['없음','보양 없음'],['보양없음','보양 없음'],['보양 없음','보양 없음'],['무근 비닐보양','무근 비닐 보양'],['E/V, 계단실, 인양구 천막보양 실시','E/V, 계단실, 인양구 천막 보양 실시'],['양생시트 보양','양생시트 보양'],['','보양 없음'],['   ','보양 없음']])assert.equal(watering.normalizeProtection(input),expected);
    const guide=load('lib/curing-guide.ts');
    assert.equal(guide.toggleProtectionText('보양 없음','천막 보양'),'천막 보양');
    assert.equal(guide.appendProtectionText('없음','비닐 보양'),'비닐 보양');
    assert.equal(watering.normalizeWatering('\t 1일 3회 살수 실시'),'1일 3회 살수');
  });
  await check('watering save strips only 실시 while other journal fields remain intact',async()=>{
    const input={...log,curing_watering:'1일 2회 살수 실시',curing_protection:'보양 실시',remarks:'실시일 확인'};
    const h=appHarness(null,true);storage.entries.clear();storage.setItem('cp_sites',JSON.stringify([site]));storage.setItem('cp_logs',JSON.stringify([log]));
    await find(h.render(),'RecordTable').props.onQuickUpdateLog(log.id,input);
    const saved=JSON.parse(storage.getItem('cp_logs'))[0];
    same(saved,{...input,curing_watering:'1일 2회 살수'});
  });
  await check('saved text has exactly one space after every comma',async()=>{
    const {spaceAfterComma}=load('lib/comma-space.ts');
    for(const [input,expected] of [['국민,쌍용','국민, 쌍용'],['국민 ,  쌍용','국민, 쌍용'],['국민, 쌍용','국민, 쌍용'],['3,4F','3, 4F'],['(X51~63,Y1~3)','(X51~63, Y1~3)'],['끝,','끝,'],['쉼표 없음','쉼표 없음'],['','']])assert.equal(spaceAfterComma(input),expected);
    const h=appHarness(null,true);storage.entries.clear();storage.setItem('cp_sites',JSON.stringify([site]));storage.setItem('cp_logs',JSON.stringify([log]));
    await find(h.render(),'RecordTable').props.onQuickUpdateLog(log.id,{...log,building:'T/C 4,5호기',floor:'3,4F',remicon_company:'제일레미콘,KM ,공단',curing_protection:'E/V,계단실 천막보양',remarks:'1,2호 세대'});
    const saved=JSON.parse(storage.getItem('cp_logs')).find(l=>l.id===log.id);
    same([saved.building,saved.floor,saved.remicon_company,saved.curing_protection,saved.remarks],['T/C 4, 5호기','3, 4F','제일, KM, 공단','E/V, 계단실 천막 보양','1, 2호 세대']);
  });
  await check('saved text spaces before inline parentheses and around slashes while keeping abbreviations and member_type intact',async()=>{
    const {normalizeLogPunctuation}=load('lib/comma-space.ts');
    for(const [input,expected] of [
      ['천막 보양 실시(열풍기 가동)','천막 보양 실시 (열풍기 가동)'],
      ['천막 보양 실시  (열풍기 가동)','천막 보양 실시 (열풍기 가동)'],
      ['(101동)','(101동)'],
      ['주차장#2(열교환실주변)','주차장#2 (열교환실주변)'],
      ['거더킹 테두리 타설/기둥 1개소 타설','거더킹 테두리 타설 / 기둥 1개소 타설'],
      ['자재인양구/ 지하1층 EPS실','자재인양구 / 지하1층 EPS실'],
      ['B1F 램프 피트/EV 기초/B2F 패드','B1F 램프 피트 / EV 기초 / B2F 패드'],
      ['1F/3F','1F / 3F'],
      ['T/C 4,5호기(1차)','T/C 4, 5호기 (1차)'],
      ['E/V,계단실/D/A상부','E/V, 계단실 / D/A상부'],
      ['B1F(1차)/B2F(2차)','B1F (1차) / B2F (2차)'],
    ])assert.equal(normalizeLogPunctuation(input),expected);
    const h=appHarness(null,true);storage.entries.clear();storage.setItem('cp_sites',JSON.stringify([site]));storage.setItem('cp_logs',JSON.stringify([log]));
    await find(h.render(),'RecordTable').props.onQuickUpdateLog(log.id,{...log,building:'101동(1차)/102동(2차)',floor:'1F/3F',member_type:'기초(MAT)',curing_protection:'E/V 천막보양(열풍기)',remarks:'벽체/슬라브'});
    const saved=JSON.parse(storage.getItem('cp_logs')).find(l=>l.id===log.id);
    same([saved.building,saved.floor,saved.member_type,saved.curing_protection,saved.remarks],['101동 (1차) / 102동 (2차)','1F / 3F','기초(MAT)','E/V 천막 보양 (열풍기)','벽체 / 슬라브']);
  });
  await check('레미콘사 saves without the word 레미콘, each company in a list too',async()=>{
    const {normalizeRemicon}=load('lib/remicon.ts');
    for(const [input,expected] of [['영빈레미콘','영빈'],['영빈 레미콘','영빈'],['국민레미콘, 삼표레미콘','국민, 삼표'],['제일레미콘,KM','제일,KM'],['아주','아주'],['국민, 쌍용','국민, 쌍용'],['레미콘','레미콘'],['레미콘사 미정','레미콘사 미정'],['','']])assert.equal(normalizeRemicon(input),expected);
    const h=appHarness(null,true);storage.entries.clear();storage.setItem('cp_sites',JSON.stringify([site]));storage.setItem('cp_logs',JSON.stringify([log]));
    await find(h.render(),'RecordTable').props.onQuickAddLog({...data.newLog(site.id,'2'),date:'2026-08-02',building:'101동',floor:'3F',member_type:'슬라브',remicon_company:' 영빈레미콘 '});
    assert.equal(JSON.parse(storage.getItem('cp_logs')).find(l=>l.id!==log.id).remicon_company,'영빈');
    await find(h.render(),'RecordTable').props.onQuickUpdateLog(log.id,{...log,remicon_company:'국민레미콘, 삼표 레미콘'});
    assert.equal(JSON.parse(storage.getItem('cp_logs')).find(l=>l.id===log.id).remicon_company,'국민, 삼표');
  });
  await check('inline row saves only on leaving row, prevents duplicate saves and retains failed draft',async()=>{
    const all=(node,type)=>!node||typeof node!=='object'?[]:Array.isArray(node)?node.flatMap(n=>all(n,type)):[...(node.type===type?[node]:[]),...all(node.props?.children,type)];
    let calls=0,resolve,reject;
    const h=uiHarness('components/RecordTable.tsx','RecordTable',{logs:[log],site,filters:data.emptyLogFilters(),sort:data.defaultLogSort,onQuickUpdateLog:(id,draft)=>{assert.equal(id,log.id);assert.equal(draft.floor,'2층');calls++;return new Promise((yes,no)=>{resolve=yes;reject=no;});}});
    h.render();h.states[2]=log.id;h.states[3]={...log,floor:'2층'};
    let row=all(h.render(),'tr').find(n=>n.props.onBlur);
    row.props.onBlur({currentTarget:{contains:()=>true},relatedTarget:{}});assert.equal(calls,0);
    row.props.onBlur({currentTarget:{contains:()=>false},relatedTarget:null});assert.equal(calls,0);
    row.props.ref.current={contains:node=>!!node.inside};h.effects.forEach(effect=>effect());
    const inside=new TestNode();inside.inside=true;h.events.get('pointerdown')({target:inside});assert.equal(calls,0);
    h.events.get('pointerdown')({target:new TestNode()});
    h.events.get('pointerdown')({target:new TestNode()});assert.equal(calls,1);
    reject(new Error('save failed'));await new Promise(setImmediate);
    assert.equal(h.states[2],log.id);assert.equal(h.states[3].floor,'2층');assert.match(h.states[1],/save failed/);
    row=all(h.render(),'tr').find(n=>n.props.onBlur);row.props.onBlur({currentTarget:{contains:()=>false},relatedTarget:{}});
    resolve();await new Promise(setImmediate);assert.equal(calls,2);assert.equal(h.states[2],null);
  });
  await check('inline row Enter saves, but not while Korean input is composing or on a button',async()=>{
    const all=(node,type)=>!node||typeof node!=='object'?[]:Array.isArray(node)?node.flatMap(n=>all(n,type)):[...(node.type===type?[node]:[]),...all(node.props?.children,type)];
    let calls=0;
    const h=uiHarness('components/RecordTable.tsx','RecordTable',{logs:[log],site,filters:data.emptyLogFilters(),sort:data.defaultLogSort,onQuickUpdateLog:(id,draft)=>{assert.equal(draft.floor,'2층');calls++;return Promise.resolve();}});
    h.render();h.states[2]=log.id;h.states[3]={...log,floor:'2층'};
    const row=all(h.render(),'tr').find(n=>n.props.onKeyDown&&n.props.onBlur);let prevented=0;
    const key=(target,extra={})=>row.props.onKeyDown({key:'Enter',repeat:false,target:{matches:()=>target==='field'},nativeEvent:{isComposing:false,keyCode:13,...extra},preventDefault:()=>prevented++});
    key('field',{isComposing:true});key('field',{keyCode:229});key('button');assert.equal(calls,0);assert.equal(prevented,2);
    key('field');await new Promise(setImmediate);assert.equal(calls,1);assert.equal(h.states[2],null);
  });
  await check('PC log keys: Enter adds from any field, Esc cancels an edit, and the cursor lands where the next step starts',async()=>{
    const all=(node,type)=>!node||typeof node!=='object'?[]:Array.isArray(node)?node.flatMap(n=>all(n,type)):[...(node.type===type?[node]:[]),...all(node.props?.children,type)];
    let added=0,updated=0,focused='';
    const h=uiHarness('components/RecordTable.tsx','RecordTable',{logs:[log],site,filters:data.emptyLogFilters(),sort:data.defaultLogSort,onQuickAddLog:()=>{added++;return Promise.resolve();},onQuickUpdateLog:()=>{updated++;return Promise.resolve();}});
    const settle=async()=>{await new Promise(setImmediate);const tree=h.render();h.effects.forEach(effect=>effect());return tree;};
    const key=(row,name,target,extra={})=>row.props.onKeyDown({key:name,repeat:false,target:{matches:()=>target==='field'},nativeEvent:{isComposing:false,keyCode:name==='Enter'?13:27,...extra},preventDefault(){}});
    const focusAs=name=>({querySelector:()=>({focus:()=>{focused=name;}})});
    let tree=h.render();
    all(tree,'input').find(n=>n.props['aria-label']==='새 일지 동·구역').props.ref.current={focus:()=>{focused='building';}};
    all(tree,'table')[0].props.ref.current={querySelector:selector=>selector.includes(log.id)?{focus:()=>{focused='edit button';}}:null};
    // The entry row: Enter in any field (date, temperature and select boxes included) adds, then the cursor waits in 동(구역).
    const addRow=all(tree,'tr').find(n=>String(n.props.className).includes('log-quick-add-row'));
    key(addRow,'Enter','field',{isComposing:true});key(addRow,'Enter','field',{keyCode:229});key(addRow,'Enter','button');key(addRow,'Escape','field');assert.equal(added,0);
    key(addRow,'Enter','field');tree=await settle();assert.equal(added,1);assert.equal(focused,'building');
    // Double-clicking a cell starts the edit with the cursor in that column.
    all(tree,'tr').find(n=>n.props.onDoubleClick).props.onDoubleClick({target:{closest:()=>({cellIndex:3})}});
    tree=h.render();let editRow=all(tree,'tr').find(n=>n.props.onBlur);
    editRow.props.ref.current={cells:{3:focusAs('floor')}};h.effects.forEach(effect=>effect());assert.equal(focused,'floor');
    // Esc cancels without saving and puts the cursor back on the row's edit button; Esc that ends Korean input does not.
    key(editRow,'Escape','field',{isComposing:true});assert.equal(h.states[2],log.id);
    key(editRow,'Escape','field');assert.equal(h.states[2],null);assert.equal(updated,0);
    h.render();h.effects.forEach(effect=>effect());assert.equal(focused,'edit button');
    // The edit button starts at 일자; Enter saves and the cursor returns to the edit button.
    all(h.render(),'button').find(n=>n.props['data-log-edit']===log.id).props.onClick();
    tree=h.render();editRow=all(tree,'tr').find(n=>n.props.onBlur);
    editRow.props.ref.current={cells:{1:focusAs('date')}};h.effects.forEach(effect=>effect());assert.equal(focused,'date');
    h.states[3]={...h.states[3],floor:'2F'};editRow=all(h.render(),'tr').find(n=>n.props.onBlur);
    key(editRow,'Enter','field');await settle();assert.equal(updated,1);assert.equal(h.states[2],null);assert.equal(focused,'edit button');
  });
  await check('phones list one tappable card per log with date, weekday, place and pour summary, plus a sort select',async()=>{    const all=(node,type)=>!node||typeof node!=='object'?[]:Array.isArray(node)?node.flatMap(n=>all(n,type)):[...(node.type===type?[node]:[]),...all(node.props?.children,type)];
    const logs=[{...log,id:'c1',date:'2026-11-05',building:'주차장#4',floor:'B1F, RF',member_type:'슬라브',strength:'30',volume:228},{...log,id:'c2',date:'2026-11-02',building:'101동',floor:'2F',strength:'',volume:null}];
    let sorted=null;
    const show=(props={})=>uiHarness('components/RecordTable.tsx','RecordTable',{logs,site,filters:data.emptyLogFilters(),sort:data.defaultLogSort,onSortChange:s=>{sorted=s;},...props});
    const cardsOf=tree=>all(tree,'ul').find(n=>n.props.className==='log-card-list');
    const h=show();let tree=h.render();const cards=all(cardsOf(tree),'button');
    assert.equal(cards.length,2);
    const first=JSON.stringify(cards[0]);for(const text of ['26.11.05(목)','주차장#4','B1F, RF','슬라브','30MPa','228 m³'])assert(first.includes(text),text);
    const second=JSON.stringify(cards[1]);assert(second.includes('26.11.02(월)'));assert(!second.includes('MPa'));assert(!second.includes('m³'));
    cards[1].props.onClick();assert.equal(h.states[6].id,'c2');
    const sortSelect=all(tree,'select').find(n=>n.props['aria-label']==='정렬');
    assert.equal(sortSelect.props.value,'date:desc');assert.equal(all(sortSelect,'option').length,4);
    sortSelect.props.onChange({target:{value:'volume:desc'}});same(sorted,{key:'volume',direction:'desc'});
    // An order picked from the PC headers shows as its own entry instead of a wrong one.
    const custom=all(show({sort:{key:'min_temp',direction:'asc'}}).render(),'select').find(n=>n.props['aria-label']==='정렬');
    assert.equal(all(custom,'option').length,5);assert.equal(all(custom,'option')[0].props.children.join(''),'최저온도 오름차순');
    // A 종료 site lists cards that do not open the edit sheet; an empty site says how to start.
    const closed=cardsOf(show({readOnly:true}).render());assert.equal(all(closed,'button').length,0);assert.equal(all(closed,'div').length,2);
    assert(JSON.stringify(cardsOf(show({logs:[]}).render())).includes('아직 일지가 없습니다'));
  });
  await check('an inline edit with nothing changed closes without writing the log again',async()=>{
    const all=(node,type)=>!node||typeof node!=='object'?[]:Array.isArray(node)?node.flatMap(n=>all(n,type)):[...(node.type===type?[node]:[]),...all(node.props?.children,type)];
    const saved={...log,strength:'',volume:null,remarks:null,min_temp:5};let calls=0,focused='';
    const h=uiHarness('components/RecordTable.tsx','RecordTable',{logs:[saved],site,filters:data.emptyLogFilters(),sort:data.defaultLogSort,onQuickUpdateLog:()=>{calls++;return Promise.resolve();}});
    const start=()=>{all(h.render(),'tr').find(n=>n.props.onDoubleClick).props.onDoubleClick({target:{closest:()=>({cellIndex:2})}});return all(h.render(),'tr').find(n=>n.props.onBlur);};
    all(h.render(),'table')[0].props.ref.current={querySelector:()=>({focus:()=>{focused='edit button';}})};
    // Clicking outside an untouched row closes it.
    let row=start();row.props.ref.current={contains:()=>false,cells:[]};h.effects.forEach(effect=>effect());
    h.events.get('pointerdown')({target:new TestNode()});await new Promise(setImmediate);assert.equal(calls,0);assert.equal(h.states[2],null);
    // Enter on an untouched row closes it and returns the cursor to the edit button.
    row=start();row.props.onKeyDown({key:'Enter',repeat:false,target:{matches:()=>true},nativeEvent:{isComposing:false,keyCode:13},preventDefault(){}});
    await new Promise(setImmediate);h.render();h.effects.forEach(effect=>effect());assert.equal(calls,0);assert.equal(h.states[2],null);assert.equal(focused,'edit button');
    // Typing the same value back is still nothing changed; a real change saves.
    start();h.states[3]={...h.states[3],building:'101동'};all(h.render(),'button').find(n=>n.props['aria-label']==='저장').props.onClick();await new Promise(setImmediate);assert.equal(calls,0);
    start();h.states[3]={...h.states[3],min_temp:6};all(h.render(),'button').find(n=>n.props['aria-label']==='저장').props.onClick();await new Promise(setImmediate);assert.equal(calls,1);
  });
  await check('active log editing blocks route and site changes, completion restores navigation',()=>{
    const h=appHarness(null);let tree=h.render();find(tree,'RecordTable').props.onWorkPending(true);
    find(tree,'Header').props.onNavigate('photos');assert.equal(h.navigation.length,0);assert.equal(h.alerts.length,1);
    find(tree,'Header').props.onSelectSite('other');assert.equal(h.states[1],site.id);
    find(tree,'RecordTable').props.onWorkPending(false);find(tree,'Header').props.onNavigate('photos');assert.equal(h.navigation[0],'/photos?site='+site.id);
  });
  await check('progress edit or save blocks home and site changes until completion',()=>{
    const h=appHarness(null);const tree=h.render('progress');find(tree,'PouringProgress').props.onWorkPending(true);
    find(tree,'Header').props.onOpenHome();assert.equal(h.navigation.length,0);find(tree,'Header').props.onSelectSite('other');assert.equal(h.states[1],site.id);
    find(tree,'PouringProgress').props.onWorkPending(false);find(tree,'Header').props.onOpenHome();assert.equal(h.navigation[0],'/?site='+site.id);
  });
  await check('photo work still blocks home and navigation',()=>{
    const h=appHarness(null);const tree=h.render('photos');find(tree,'SitePhotos').props.onWorkPending(true);find(tree,'Header').props.onOpenHome();assert.equal(h.navigation.length,0);
    find(tree,'SitePhotos').props.onWorkPending(false);find(tree,'Header').props.onOpenHome();assert.equal(h.navigation[0],'/?site='+site.id);
  });
  await check('tab navigation while sites are still loading preserves URL site query without false alert',()=>{
    const h=appHarness(null);h.states[0]=[];h.states[1]='';h.states[6]=true;
    h.location.search='?site=site-url';
    let tree=h.render('photos');
    find(tree,'Header').props.onNavigate('progress');
    assert.equal(h.alerts.length,0);
    assert.equal(h.navigation[0],'/progress?site=site-url');
    h.location.search='';
    tree=h.render('photos');
    find(tree,'Header').props.onNavigate('logs');
    assert.equal(h.alerts.length,0);
    assert.equal(h.navigation[1],'/');
    // Once loading finishes with no sites, navigation still alerts instead of moving with an empty site.
    h.states[6]=false;h.location.search='?site=site-url';
    tree=h.render('photos');
    find(tree,'Header').props.onNavigate('progress');
    assert.equal(h.alerts.length,1);
    assert.equal(h.navigation.length,2);
  });
  await check('initial photo list loading does not block tab navigation',async()=>{
    let bucket={states:[],refs:[],effects:[]},cursor=0,refCursor=0,resolveList;
    const react={useState(initial){const i=cursor++;if(!(i in bucket.states))bucket.states[i]=typeof initial==='function'?initial():initial;return [bucket.states[i],v=>{bucket.states[i]=typeof v==='function'?v(bucket.states[i]):v;}];},useRef(value){return bucket.refs[refCursor++] ||= {current:value};},useEffect(fn){bucket.effects.push(fn);}};
    react.default=react;react.Fragment='Fragment';
    const jsx=(type,props)=>({type,props});
    const api=load('components/SitePhotos.tsx',{react,'@/lib/event-log':eventLogStub,'react/jsx-runtime':{jsx,jsxs:jsx},'@/lib/date-only':load('lib/date-only.ts'),'@/lib/floor':load('lib/floor.ts'),'@/lib/photo-zip':load('lib/photo-zip.ts'),'@/lib/photo-vaults':load('lib/photo-vaults.ts'),'@/lib/cloud-storage':{cloudStorageEnabled:()=>true},'./ConfirmDialog':{askConfirm:async()=>true},'./PhotoDuplicateModal':{PhotoDuplicateModal:'PhotoDuplicateModal'},'@/lib/photo-duplicate':load('lib/photo-duplicate.ts'),'@/lib/clipboard-images':load('lib/clipboard-images.ts'),'@/lib/site-photos-cloud':{listPhotos:()=>new Promise(yes=>{resolveList=yes;}),photoStorageUsage:async()=>null,photoArchive:()=>undefined,pendingArchive:async()=>null,archiveDelay:()=>null,latestDeletedBatch:()=>[]}});
    let pending=null;
    const render=()=>{cursor=0;refCursor=0;bucket.effects=[];return api.SitePhotos({site,onWorkPending:value=>{pending=value;}});};
    render();bucket.effects[0]();
    render();bucket.effects[bucket.effects.length-1]();
    assert.equal(pending,false);
    resolveList([]);await new Promise(setImmediate);
    render();bucket.effects[bucket.effects.length-1]();
    assert.equal(pending,false);
  });
  await check('aborted photo list read while leaving page does not log a fake error event',async()=>{
    let bucket={states:[],refs:[],effects:[]},cursor=0,refCursor=0,rejectList;
    const react={useState(initial){const i=cursor++;if(!(i in bucket.states))bucket.states[i]=typeof initial==='function'?initial():initial;return [bucket.states[i],v=>{bucket.states[i]=typeof v==='function'?v(bucket.states[i]):v;}];},useRef(value){return bucket.refs[refCursor++] ||= {current:value};},useEffect(fn){bucket.effects.push(fn);}};
    react.default=react;react.Fragment='Fragment';
    const jsx=(type,props)=>({type,props});
    const api=load('components/SitePhotos.tsx',{react,'@/lib/event-log':eventLogStub,'react/jsx-runtime':{jsx,jsxs:jsx},'@/lib/date-only':load('lib/date-only.ts'),'@/lib/floor':load('lib/floor.ts'),'@/lib/photo-zip':load('lib/photo-zip.ts'),'@/lib/photo-vaults':load('lib/photo-vaults.ts'),'@/lib/cloud-storage':{cloudStorageEnabled:()=>true},'./ConfirmDialog':{askConfirm:async()=>true},'./PhotoDuplicateModal':{PhotoDuplicateModal:'PhotoDuplicateModal'},'@/lib/photo-duplicate':load('lib/photo-duplicate.ts'),'@/lib/clipboard-images':load('lib/clipboard-images.ts'),'@/lib/site-photos-cloud':{listPhotos:()=>new Promise((_,no)=>{rejectList=no;}),photoStorageUsage:async()=>null,photoArchive:()=>undefined,pendingArchive:async()=>null,archiveDelay:()=>null,latestDeletedBatch:()=>[]}});
    const render=()=>{cursor=0;refCursor=0;bucket.effects=[];return api.SitePhotos({site,onWorkPending(){}});};
    // Leaving the page suppresses the aborted fetch error.
    const before=events.length;pageLeaving=false;
    render();bucket.effects[0]();
    eventLogStub.markPageLeaving();
    rejectList(new TypeError('Failed to fetch'));await new Promise(setImmediate);
    assert.equal(events.length,before);
    // Staying on the page still records genuine load failures.
    pageLeaving=false;bucket={states:[],refs:[],effects:[]};
    render();bucket.effects[0]();
    rejectList(new TypeError('Failed to fetch'));await new Promise(setImmediate);
    assert.equal(events.length,before+1);
    assert.equal(events[before].outcome,'error');
    assert.equal(events[before].action,'사진 불러오기');
    pageLeaving=false;
  });
  await check('individual photo edits report pending through save and refresh, retaining failures',async()=>{
    let bucket,cursor=0,refCursor=0,resolveSave,rejectSave,resolveRefresh;
    const react={useState(initial){const i=cursor++;if(!(i in bucket.states))bucket.states[i]=typeof initial==='function'?initial():initial;const current=bucket;return [current.states[i],v=>{current.states[i]=typeof v==='function'?v(current.states[i]):v;}];},useRef(value){return bucket.refs[refCursor++] ||= {current:value};},useEffect(fn){bucket.effects.push(fn);}};
    react.default=react;react.Fragment='Fragment';
    const jsx=(type,props)=>({type,props});
    const photo={id:'photo-a',siteId:site.id,date:'2026-10-26',building:'101동',floor:'5층',name:'original.png',createdAt:1};
    const api=load('components/SitePhotos.tsx',{react,'@/lib/event-log':eventLogStub,'react/jsx-runtime':{jsx,jsxs:jsx},'@/lib/date-only':load('lib/date-only.ts'),'@/lib/floor':load('lib/floor.ts'),'@/lib/photo-zip':load('lib/photo-zip.ts'),'@/lib/photo-vaults':load('lib/photo-vaults.ts'),'@/lib/cloud-storage':{cloudStorageEnabled:()=>false},'./ConfirmDialog':{askConfirm:async()=>true},'./PhotoDuplicateModal':{PhotoDuplicateModal:'PhotoDuplicateModal'},'@/lib/photo-duplicate':load('lib/photo-duplicate.ts'),'@/lib/clipboard-images':load('lib/clipboard-images.ts'),'@/lib/site-photos-cloud':{photoArchive:()=>undefined,pendingArchive:async()=>null,archiveDelay:()=>null,latestDeletedBatch:()=>[],updatePhotoLocation:()=>new Promise((yes,no)=>{resolveSave=yes;rejectSave=no;})}});
    function render(fn,props,target){bucket=target;cursor=0;refCursor=0;target.effects=[];return fn(props);}
    function editorNode(node){if(!node||typeof node!=='object')return null;if(Array.isArray(node)){for(const n of node){const result=editorNode(n);if(result)return result;}return null;}if(node.type?.name==='PhotoLocationEditor')return node;return editorNode(node.props?.children);}
    const parent={states:[[photo],true,'',false,'26.10.26','','','2026-10','','2026-10-26'],refs:[],effects:[]};
    let pending=false;
    const tree=render(api.SitePhotos,{site,onWorkPending:value=>pending=value},parent),node=editorNode(tree);
    assert(node);const editor={states:[],refs:[],effects:[]};
    const props={...node.props,onSaved:()=>new Promise(done=>{resolveRefresh=done;})};
    render(node.type,props,editor).props.onClick();
    const promise=find(render(node.type,props,editor),'form').props.onSubmit({preventDefault(){}});
    let parentTree=render(api.SitePhotos,{site,onWorkPending:value=>pending=value},parent);
    parent.effects[parent.effects.length-1]();assert.equal(pending,true);assert.equal(editorNode(parentTree).props.blocked,true);
    resolveSave();await new Promise(setImmediate);assert.equal(parent.states[17],true);
    resolveRefresh();await promise;
    render(api.SitePhotos,{site,onWorkPending:value=>pending=value},parent);parent.effects[parent.effects.length-1]();assert.equal(pending,false);
    render(node.type,props,editor).props.onClick();
    const failed=find(render(node.type,props,editor),'form').props.onSubmit({preventDefault(){}});
    rejectSave(new Error('offline'));await failed;
    const retained=render(node.type,props,editor);assert(find(retained,'form'));assert(JSON.stringify(retained).includes('offline'));assert.equal(parent.states[17],false);assert.equal(editor.states[1],'101동');
  });
  await check('photo title shows the archive delay only once an original has waited over 2 days',()=>{
    let bucket,cursor=0,refCursor=0;
    const react={useState(initial){const i=cursor++;if(!(i in bucket.states))bucket.states[i]=typeof initial==='function'?initial():initial;return [bucket.states[i],()=>{}];},useRef(value){return bucket.refs[refCursor++] ||= {current:value};},useEffect(){}};
    react.default=react;react.Fragment='Fragment';
    const jsx=(type,props)=>({type,props});
    // The real delay rule, with the network parts stubbed out.
    const {archiveDelay}=load('lib/site-photos-cloud.ts',{'./site-photos':{},'./supabase':{supabase:{}},'./cloud-storage':{cloudStorageEnabled:()=>true},'./request-timeout':{},'./db-error':{},'./md5':{},'./floor':load('lib/floor.ts')});
    const api=load('components/SitePhotos.tsx',{react,'@/lib/event-log':eventLogStub,'react/jsx-runtime':{jsx,jsxs:jsx},'@/lib/date-only':load('lib/date-only.ts'),'@/lib/floor':load('lib/floor.ts'),'@/lib/photo-zip':load('lib/photo-zip.ts'),'@/lib/photo-vaults':load('lib/photo-vaults.ts'),'@/lib/cloud-storage':{cloudStorageEnabled:()=>true},'./ConfirmDialog':{askConfirm:async()=>true},'./PhotoDuplicateModal':{PhotoDuplicateModal:'PhotoDuplicateModal'},'@/lib/photo-duplicate':load('lib/photo-duplicate.ts'),'@/lib/clipboard-images':load('lib/clipboard-images.ts'),'@/lib/site-photos-cloud':{photoArchive:()=>null,pendingArchive:async()=>null,archiveDelay,latestDeletedBatch:()=>[]}},{Date});
    const render=wait=>{const states=[[],true];states[21]=wait;bucket={states,refs:[]};cursor=0;refCursor=0;return JSON.stringify(api.SitePhotos({site,onWorkPending(){}}));};
    const h=3600000;
    const late=render({count:18,oldest:Date.now()-49*h});
    assert(late.includes('"원본 보관 ",2,"일째 밀림 · ",18,"장 대기"'),'원본 보관 2일째 밀림 · 18장 대기');assert(late.includes(' · 사무실 PC·SSD 확인'));
    assert(late.includes('보관은 매일 저녁 7시와 사무실 PC에 로그인할 때 실행됩니다.'));
    const fresh=render({count:3,oldest:Date.now()-5*h});
    assert(!fresh.includes('일째 밀림'));
    assert(!render(null).includes('일째 밀림'));
  });
  await check('photo page opens on 전체 기간 and lists photos from earlier months',()=>{
    let bucket,cursor=0,refCursor=0;
    const react={useState(initial){const i=cursor++;if(!(i in bucket.states))bucket.states[i]=typeof initial==='function'?initial():initial;return [bucket.states[i],()=>{}];},useRef(value){return bucket.refs[refCursor++] ||= {current:value};},useEffect(){}};
    react.default=react;react.Fragment='Fragment';
    const jsx=(type,props)=>({type,props});
    const api=load('components/SitePhotos.tsx',{react,'@/lib/event-log':eventLogStub,'react/jsx-runtime':{jsx,jsxs:jsx},'@/lib/date-only':load('lib/date-only.ts'),'@/lib/floor':load('lib/floor.ts'),'@/lib/photo-zip':load('lib/photo-zip.ts'),'@/lib/photo-vaults':load('lib/photo-vaults.ts'),'@/lib/cloud-storage':{cloudStorageEnabled:()=>false},'./ConfirmDialog':{askConfirm:async()=>true},'./PhotoDuplicateModal':{PhotoDuplicateModal:'PhotoDuplicateModal'},'@/lib/photo-duplicate':load('lib/photo-duplicate.ts'),'@/lib/clipboard-images':load('lib/clipboard-images.ts'),'@/lib/site-photos-cloud':{photoArchive:()=>undefined,pendingArchive:async()=>null,archiveDelay:()=>null,latestDeletedBatch:()=>[]}});
    const photo={id:'photo-old',siteId:site.id,date:'2025-03-14',building:'101동',floor:'5F',name:'old.png',createdAt:1};
    bucket={states:[[photo],true],refs:[]};
    const page=JSON.stringify(api.SitePhotos({site,onWorkPending(){}}));
    assert.equal(bucket.states[7],'');assert(page.includes('전체 기간'));assert(page.includes('25.03.14'));
    // A 타설 사진 tied to a log row stays off the 알폼핀 체결 사진 page.
    bucket={states:[[photo,{...photo,id:'photo-log',logId:'log-a',date:'2025-04-20'}],true],refs:[]};cursor=0;refCursor=0;
    const mixed=JSON.stringify(api.SitePhotos({site,onWorkPending(){}}));
    assert(mixed.includes('25.03.14'));assert(!mixed.includes('25.04.20'));
  });
  await check('photos on the same date with different buildings split into separate rows and expand independently',()=>{
    let bucket,cursor=0,refCursor=0;
    const react={useState(initial){const i=cursor++;if(!(i in bucket.states))bucket.states[i]=typeof initial==='function'?initial():initial;return [bucket.states[i],v=>{bucket.states[i]=typeof v==='function'?v(bucket.states[i]):v;}];},useRef(value){return bucket.refs[refCursor++] ||= {current:value};},useEffect(){}};
    react.default=react;react.Fragment='Fragment';
    const jsx=(type,props)=>({type,props});
    const all=(node,fn)=>!node||typeof node!=='object'?[]:Array.isArray(node)?node.flatMap(n=>all(n,fn)):[...(fn(node)?[node]:[]),...all(node.props?.children,fn)];
    const api=load('components/SitePhotos.tsx',{react,'@/lib/event-log':eventLogStub,'react/jsx-runtime':{jsx,jsxs:jsx},'@/lib/date-only':load('lib/date-only.ts'),'@/lib/floor':load('lib/floor.ts'),'@/lib/photo-zip':load('lib/photo-zip.ts'),'@/lib/photo-vaults':load('lib/photo-vaults.ts'),'@/lib/cloud-storage':{cloudStorageEnabled:()=>false},'./ConfirmDialog':{askConfirm:async()=>true},'./PhotoDuplicateModal':{PhotoDuplicateModal:'PhotoDuplicateModal'},'@/lib/photo-duplicate':load('lib/photo-duplicate.ts'),'@/lib/clipboard-images':load('lib/clipboard-images.ts'),'@/lib/site-photos-cloud':{photoArchive:()=>undefined,pendingArchive:async()=>null,archiveDelay:()=>null,latestDeletedBatch:()=>[]}});
    const p1={id:'p1',siteId:site.id,date:'2026-11-19',building:'104동',floor:'8F',name:'a.jpg',createdAt:1};
    const p2={id:'p2',siteId:site.id,date:'2026-11-19',building:'103동',floor:'5F',name:'b.jpg',createdAt:2};
    bucket={states:[[p1,p2],true],refs:[]};
    const render=()=>{cursor=0;refCursor=0;return api.SitePhotos({site,onWorkPending(){}});};
    let tree=render();
    const rows=all(tree,n=>n.props?.className==='photo-date-row');
    assert.equal(rows.length,2);
    assert(JSON.stringify(rows[0]).includes('103동 · 5F'));
    assert(JSON.stringify(rows[1]).includes('104동 · 8F'));
    const btn103=all(tree,n=>n.type==='button'&&n.props?.['aria-label']==='26.11.19 103동 사진 보기')[0];
    assert(btn103);btn103.props.onClick();
    tree=render();
    const cards=all(tree,n=>n.type==='article');
    assert.equal(cards.length,1);
    assert(JSON.stringify(cards[0]).includes('b.jpg'));
  });
  await check('photo upload names the missing 촬영일·동·층 on the page instead of a browser alert',()=>{
    let bucket={states:[[],true],refs:[]},cursor=0,refCursor=0;
    const react={useState(initial){const i=cursor++;if(!(i in bucket.states))bucket.states[i]=typeof initial==='function'?initial():initial;return [bucket.states[i],v=>{bucket.states[i]=typeof v==='function'?v(bucket.states[i]):v;}];},useRef(value){return bucket.refs[refCursor++] ||= {current:value};},useEffect(){}};
    react.default=react;react.Fragment='Fragment';
    const jsx=(type,props)=>({type,props});
    const all=(node,type)=>!node||typeof node!=='object'?[]:Array.isArray(node)?node.flatMap(n=>all(n,type)):[...(node.type===type?[node]:[]),...all(node.props?.children,type)];
    // No alert global is given, so any alert() call would fail this check.
    const api=load('components/SitePhotos.tsx',{react,'@/lib/event-log':eventLogStub,'react/jsx-runtime':{jsx,jsxs:jsx},'@/lib/date-only':load('lib/date-only.ts'),'@/lib/floor':load('lib/floor.ts'),'@/lib/photo-zip':load('lib/photo-zip.ts'),'@/lib/photo-vaults':load('lib/photo-vaults.ts'),'@/lib/cloud-storage':{cloudStorageEnabled:()=>false},'./ConfirmDialog':{askConfirm:async()=>true},'./PhotoDuplicateModal':{PhotoDuplicateModal:'PhotoDuplicateModal'},'@/lib/photo-duplicate':load('lib/photo-duplicate.ts'),'@/lib/clipboard-images':load('lib/clipboard-images.ts'),'@/lib/site-photos-cloud':{photoArchive:()=>undefined,pendingArchive:async()=>null,archiveDelay:()=>null,latestDeletedBatch:()=>[]}});
    const page=()=>{cursor=0;refCursor=0;return api.SitePhotos({site,onWorkPending(){}});};
    const input=(tree,label)=>all(tree,'input').find(n=>n.props['aria-label']===label);
    let tree=page();let focused='';input(tree,'동·구역').props.ref.current={focus:()=>{focused='building';}};
    all(tree,'button').find(n=>n.props.children==='사진 선택').props.onClick();
    tree=page();assert(JSON.stringify(tree).includes('동·구역을 먼저 입력한 뒤 사진을 넣어주세요.'));assert.equal(focused,'building');
    assert.equal(input(tree,'동·구역').props['aria-invalid'],true);assert.equal(input(tree,'층').props['aria-invalid'],undefined);
    // Typing in a field clears the notice.
    input(tree,'동·구역').props.onChange({target:{value:'101동'}});tree=page();assert(!JSON.stringify(tree).includes('photo-upload-error'));
  });
  await check('photo vaults isolate photos by category, default legacy photos to 알폼핀 체결, and render the 8-vault guide',()=>{
    let bucket,cursor=0,refCursor=0;
    const react={useState(initial){const i=cursor++;if(!(i in bucket.states))bucket.states[i]=typeof initial==='function'?initial():initial;return [bucket.states[i],v=>{bucket.states[i]=typeof v==='function'?v(bucket.states[i]):v;}];},useRef(value){return bucket.refs[refCursor++] ||= {current:value};},useEffect(){}};
    react.default=react;react.Fragment='Fragment';
    const jsx=(type,props)=>({type,props});
    const all=(node,fn)=>!node||typeof node!=='object'?[]:Array.isArray(node)?node.flatMap(n=>all(n,fn)):[...(fn(node)?[node]:[]),...all(node.props?.children,fn)];
    const vaults=load('lib/photo-vaults.ts');
    const api=load('components/SitePhotos.tsx',{react,'@/lib/event-log':eventLogStub,'react/jsx-runtime':{jsx,jsxs:jsx},'@/lib/date-only':load('lib/date-only.ts'),'@/lib/floor':load('lib/floor.ts'),'@/lib/photo-zip':load('lib/photo-zip.ts'),'@/lib/photo-vaults':vaults,'@/lib/cloud-storage':{cloudStorageEnabled:()=>false},'./ConfirmDialog':{askConfirm:async()=>true},'./PhotoDuplicateModal':{PhotoDuplicateModal:'PhotoDuplicateModal'},'@/lib/photo-duplicate':load('lib/photo-duplicate.ts'),'@/lib/clipboard-images':load('lib/clipboard-images.ts'),'@/lib/site-photos-cloud':{photoArchive:()=>undefined,pendingArchive:async()=>null,archiveDelay:()=>null,latestDeletedBatch:()=>[]}});
    const legacy={id:'p-legacy',siteId:site.id,date:'2026-11-19',building:'101동',floor:'5F',name:'legacy.jpg',createdAt:1};
    const explicitAlform={id:'p-alform',siteId:site.id,date:'2026-11-19',building:'101동',floor:'6F',category:'alform',name:'pin.jpg',createdAt:2};
    const rebar={id:'p-rebar',siteId:site.id,date:'2026-11-20',building:'102동',floor:'7F',category:'rebar',detail:'슬라브',name:'rebar.jpg',createdAt:3};
    bucket={states:[[legacy,explicitAlform,rebar],true],refs:[]};
    const render=()=>{cursor=0;refCursor=0;return api.SitePhotos({site,onWorkPending(){}});};
    // Single 알폼핀 체결 vault: no vault tab bar or 구분 안내, and legacy/alform/old-category photos all appear with 3 fields.
    const tree=render();
    assert.equal(all(tree,n=>n.type==='button'&&String(n.props?.className||'').includes('photo-vault-tab')).length,0);
    assert.equal(all(tree,n=>n.type==='button'&&n.props?.children==='구분 안내').length,0);
    assert.equal(all(tree,n=>n.props?.className==='photo-date-row').length,2);
    assert(JSON.stringify(tree).includes('101동 · 5F'));
    assert(JSON.stringify(tree).includes('102동 · 7F'));
    assert.equal(all(tree,n=>n.props?.className==='photo-fields').flatMap(f=>all(f,n=>n.type==='select')).length,0);
    assert.equal(vaults.PHOTO_VAULTS.length,1);
    assert.equal(vaults.PHOTO_VAULTS[0].id,'alform');
    const heading=all(tree,n=>n.type==='h2'&&n.props?.className==='ui-page-title')[0];
    assert.equal(heading.props.children.join(''),'알폼핀 체결 사진');
  });
  await check('photo zip helper switches at 5+ photos, preserves original names with duplicate numbering, and writes a valid UTF-8 stored ZIP',()=>{
    const photoZip=load('lib/photo-zip.ts');
    assert.equal(photoZip.PHOTO_ZIP_THRESHOLD,5);
    assert.equal(photoZip.shouldZipPhotos(4),false);
    assert.equal(photoZip.shouldZipPhotos(5),true);
    assert.deepEqual(
      photoZip.uniqueZipEntryNames(['IMG_001.jpg','img_001.JPG','한글 사진.png','한글 사진.png','a/b:c.jpg','']),
      ['IMG_001.jpg','img_001 (2).JPG','한글 사진.png','한글 사진 (2).png','b_c.jpg','photo_6.jpg'],
    );
    assert.equal(
      photoZip.buildPhotoZipFilename('신반포 22차 현대ENG','알폼핀 체결',[
        {date:'2026-11-25',building:'101동'},
        {date:'2026-11-25',building:'101동'},
      ]),
      '신반포 22차 현대ENG_26.11.25_101동_알폼핀 체결_2장.zip',
    );
    assert.equal(
      photoZip.buildPhotoZipFilename('신반포','알폼핀 체결',[
        {date:'2026-11-25',building:'101동'},
        {date:'2026-11-26',building:'102동'},
      ]),
      '신반포_알폼핀 체결_2장.zip',
    );
    const bytesA=new Uint8Array([0xff,0xd8,0xff,0xe0,1,2,3,4]);
    const bytesB=new TextEncoder().encode('photo-two-body');
    const archive=photoZip.buildStoredZip([
      {name:'알폼_101동.jpg',data:bytesA,modifiedAt:Date.UTC(2026,10,25,9,30,0)},
      {name:'IMG_002.jpg',data:bytesB,modifiedAt:Date.UTC(2026,10,25,9,31,0)},
    ]);
    const view=new DataView(archive.buffer,archive.byteOffset,archive.byteLength);
    // Local file header 1: signature + UTF-8 flag (0x0800) + stored method (0) + exact payload.
    assert.equal(view.getUint32(0,true),0x04034b50);
    assert.equal(view.getUint16(6,true),0x0800);
    assert.equal(view.getUint16(8,true),0);
    const name1Len=view.getUint16(26,true);
    const size1=view.getUint32(18,true);
    assert.equal(new TextDecoder().decode(archive.subarray(30,30+name1Len)),'알폼_101동.jpg');
    assert.deepEqual([...archive.subarray(30+name1Len,30+name1Len+size1)],[...bytesA]);
    // End of central directory at tail: 2 entries total.
    const eocdOffset=archive.byteLength-22;
    assert.equal(view.getUint32(eocdOffset,true),0x06054b50);
    assert.equal(view.getUint16(eocdOffset+8,true),2);
    assert.equal(view.getUint16(eocdOffset+10,true),2);
    const cdOffset=view.getUint32(eocdOffset+16,true);
    assert.equal(view.getUint32(cdOffset,true),0x02014b50);
    assert.equal(view.getUint16(cdOffset+8,true),0x0800);
    // Folder tree paths: 사진함/YYYY-MM-DD/동·층(_세부구분)/원본파일명 + 폴더별 중복 번호 + 월 파일명 + 미리보기
    assert.deepEqual(
      photoZip.uniqueZipTreePaths([
        {vaultTitle:'알폼핀 체결',date:'2026-12-08',building:'101동',floor:'5F',name:'IMG_001.jpg'},
        {vaultTitle:'알폼핀 체결',date:'2026-12-08',building:'101동',floor:'5F',name:'img_001.JPG'},
        {vaultTitle:'알폼핀 체결',date:'2026-12-08',building:'101동',floor:'6F',name:'IMG_001.jpg'},
        {vaultTitle:'보양 · 양생',date:'2026-12-08',building:'101',floor:'5',detail:'열풍기',name:'a:b.jpg'},
        {vaultTitle:'',date:'bad',building:'',floor:'',name:''},
      ]),
      [
        '알폼핀 체결/2026-12-08/101동 5F/IMG_001.jpg',
        '알폼핀 체결/2026-12-08/101동 5F/img_001 (2).JPG',
        '알폼핀 체결/2026-12-08/101동 6F/IMG_001.jpg',
        '보양 · 양생/2026-12-08/101동 5층_열풍기/a_b.jpg',
        '현장사진/날짜 미정/위치 미정/photo_5.jpg',
      ],
    );
    // Structured naming mode: 6-digit YYMMDD_동_층(_세부구분)_순번 + per-folder reset + extension preservation + 100+ 3-digit padding.
    assert.deepEqual(
      photoZip.uniqueZipTreePaths([
        {vaultTitle:'알폼핀 체결',date:'2026-12-08',building:'101동',floor:'5F',name:'KakaoTalk_001.JPG'},
        {vaultTitle:'알폼핀 체결',date:'2026-12-08',building:'101동',floor:'5F',name:'KakaoTalk_002.webp'},
        {vaultTitle:'알폼핀 체결',date:'2026-12-08',building:'101동',floor:'6F',name:'IMG_001.jpg'},
        {vaultTitle:'보양 · 양생',date:'2026-12-08',building:'101',floor:'5',detail:'열풍기',name:'heater.PNG'},
        {vaultTitle:'',date:'bad',building:'',floor:'',name:'noext'},
      ],'structured'),
      [
        '알폼핀 체결/2026-12-08/101동 5F/261208_101동_5F_01.jpg',
        '알폼핀 체결/2026-12-08/101동 5F/261208_101동_5F_02.webp',
        '알폼핀 체결/2026-12-08/101동 6F/261208_101동_6F_01.jpg',
        '보양 · 양생/2026-12-08/101동 5층_열풍기/261208_101동_5층_열풍기_01.png',
        '현장사진/날짜 미정/위치 미정/photo_01.jpg',
      ],
    );
    const hundredItems=Array.from({length:100},(_,i)=>({
      vaultTitle:'알폼핀 체결',date:'2026-11-25',building:'101동',floor:'30F',name:`IMG_${i}.jpg`,
    }));
    const hundredPaths=photoZip.uniqueZipTreePaths(hundredItems,'structured');
    assert.equal(hundredPaths[0],'알폼핀 체결/2026-11-25/101동 30F/261125_101동_30F_001.jpg');
    assert.equal(hundredPaths[99],'알폼핀 체결/2026-11-25/101동 30F/261125_101동_30F_100.jpg');
    assert.equal(photoZip.PHOTO_SHARE_MAX_FILES,10);
    assert.deepEqual(
      photoZip.buildPhotoShareFilenames([
        {vaultTitle:'알폼핀 체결',date:'2026-11-25',building:'101동',floor:'5F',name:'KakaoTalk_1.JPG'},
        {vaultTitle:'알폼핀 체결',date:'2026-11-25',building:'101동',floor:'5F',name:'KakaoTalk_2.png'},
      ],'structured'),
      ['261125_101동_5F_01.jpg','261125_101동_5F_02.png'],
    );
    assert.deepEqual(
      photoZip.buildPhotoShareFilenames([
        {vaultTitle:'알폼핀 체결',date:'2026-11-25',building:'101동',floor:'5F',name:'IMG_01.jpg'},
        {vaultTitle:'철근 배근',date:'2026-11-25',building:'101동',floor:'5F',name:'IMG_01.jpg'},
      ],'original'),
      ['IMG_01.jpg','IMG_01 (2).jpg'],
    );
    assert.equal(
      photoZip.buildPhotoZipFilename('대구 범어 자이 S&D','알폼핀 체결',[
        {date:'2026-12-08',building:'101동'},
        {date:'2026-12-05',building:'102동'},
      ],{month:'2026-12'}),
      '대구 범어 자이 S&D_26.12월_알폼핀 체결_2장.zip',
    );
    const preview=photoZip.buildPhotoZipTreePreview([
      '알폼핀 체결/2026-12-08/101동 5F/IMG_01.jpg',
      '알폼핀 체결/2026-12-08/101동 5F/IMG_02.jpg',
      '알폼핀 체결/2026-12-05/102동 3F/IMG_03.jpg',
    ],2);
    assert.equal(preview.dirCount,5);
    assert.equal(preview.totalCount,3);
    assert.equal(preview.lines[preview.lines.length-1].type,'more');
    assert.equal(preview.lines[preview.lines.length-1].text,'… 외 1장 포함');
  });
  await check('SitePhotos downloads individual files for 1-4 selected photos and one ZIP file for 5+ selected photos',async()=>{
    let bucket={states:[],refs:[]},cursor=0,refCursor=0;
    const react={useState(initial){const i=cursor++;if(!(i in bucket.states))bucket.states[i]=typeof initial==='function'?initial():initial;return [bucket.states[i],v=>{bucket.states[i]=typeof v==='function'?v(bucket.states[i]):v;}];},useRef(value){return bucket.refs[refCursor++] ||= {current:value};},useEffect(){}};
    react.default=react;react.Fragment='Fragment';
    const jsx=(type,props)=>({type,props});
    const all=(node,fn)=>!node||typeof node!=='object'?[]:Array.isArray(node)?node.flatMap(n=>all(n,fn)):[...(fn(node)?[node]:[]),...all(node.props?.children,fn)];
    const downloads=[];
    const blobs=new Map();
    let blobSeq=0;
    const api=load('components/SitePhotos.tsx',{
      react,'@/lib/event-log':eventLogStub,'react/jsx-runtime':{jsx,jsxs:jsx},
      '@/lib/date-only':load('lib/date-only.ts'),'@/lib/floor':load('lib/floor.ts'),'@/lib/photo-zip':load('lib/photo-zip.ts',{},{Blob}),
      '@/lib/photo-vaults':load('lib/photo-vaults.ts'),'@/lib/cloud-storage':{cloudStorageEnabled:()=>false},
      './ConfirmDialog':{askConfirm:async()=>true},'./PhotoDuplicateModal':{PhotoDuplicateModal:'PhotoDuplicateModal'},'@/lib/photo-duplicate':load('lib/photo-duplicate.ts'),'@/lib/clipboard-images':load('lib/clipboard-images.ts'),
      '@/lib/site-photos-cloud':{
        photoArchive:()=>undefined,pendingArchive:async()=>null,archiveDelay:()=>null,latestDeletedBatch:()=>[],
        photoBlob:async(p)=>{
          if(p.id==='p5-fail')throw new Error('network error');
          return new Blob([`payload-${p.name}`],{type:'image/jpeg'});
        },
      },
    },{
      Blob,
      URL:{createObjectURL:b=>{const u=`blob:${++blobSeq}`;blobs.set(u,b);return u;},revokeObjectURL(){}},
      document:{createElement:()=>({href:'',download:'',click(){downloads.push({href:this.href,download:this.download});}})},
      setTimeout:fn=>fn(),
    });
    const flush=()=>new Promise(r=>setImmediate(r));
    const makePhoto=(n,id=`p${n}`,name=`IMG_00${n}.jpg`)=>({id,siteId:site.id,date:'2026-11-25',building:'101동',floor:'5F',name,createdAt:1700000000000+n*1000});
    const photos=[1,2,3,4,5].map(n=>makePhoto(n));
    bucket={states:[photos,true],refs:[]};
    const render=()=>{cursor=0;refCursor=0;return api.SitePhotos({site,onWorkPending(){}});};
    let tree=render();
    // Expand the 26.11.25 101동 group.
    all(tree,n=>n.type==='button'&&n.props?.['aria-label']==='26.11.25 101동 사진 보기')[0].props.onClick();
    tree=render();
    // Select 4 photos -> button stays '내려받기' and downloads 4 individual files.
    const checkboxes=all(tree,n=>n.type==='input'&&n.props?.type==='checkbox');
    assert.equal(checkboxes.length,5);
    for(let i=0;i<4;i++){checkboxes[i].props.onChange({target:{checked:true}});tree=render();}
    let dlBtn=all(tree,n=>n.type==='button'&&(n.props?.children==='내려받기'||n.props?.children==='ZIP 내려받기'))[0];
    assert.equal(dlBtn.props.children,'내려받기');
    dlBtn.props.onClick();
    await flush();
    assert.deepEqual(downloads.map(d=>d.download),['IMG_001.jpg','IMG_002.jpg','IMG_003.jpg','IMG_004.jpg']);
    // Select the 5th photo -> button switches to 'ZIP 내려받기' and downloads 1 ZIP file.
    downloads.length=0;
    all(tree,n=>n.type==='input'&&n.props?.type==='checkbox')[4].props.onChange({target:{checked:true}});
    tree=render();
    dlBtn=all(tree,n=>n.type==='button'&&(n.props?.children==='내려받기'||n.props?.children==='ZIP 내려받기'))[0];
    assert.equal(dlBtn.props.children,'ZIP 내려받기');
    dlBtn.props.onClick();
    await flush();
    assert.equal(downloads.length,1);
    assert.equal(downloads[0].download,'검증 현장_26.11.25_101동_알폼핀 체결_5장.zip');
    const zipBytes=new Uint8Array(await blobs.get(downloads[0].href).arrayBuffer());
    const zipView=new DataView(zipBytes.buffer);
    assert.equal(zipView.getUint32(0,true),0x04034b50);
    assert.equal(zipView.getUint16(zipBytes.byteLength-12,true),5);
    const firstNameLen=zipView.getUint16(26,true);
    assert.equal(new TextDecoder().decode(zipBytes.subarray(30,30+firstNameLen)),'알폼핀 체결/2026-11-25/101동 5F/IMG_001.jpg');
    // Top-bar ZIP button opens 2-scope modal and exports all site photos under 알폼핀 체결 folder tree (even in readOnly/blocked mode).
    downloads.length=0;
    const allSitePhotos=[
      ...photos.slice(0,2),
      {id:'r1',siteId:site.id,category:'rebar',date:'2026-11-26',building:'102동',floor:'3F',name:'REBAR_01.jpg',createdAt:1700000010000},
    ];
    bucket={states:[allSitePhotos,true],refs:[]};
    const renderBlocked=()=>{cursor=0;refCursor=0;return api.SitePhotos({site,blocked:true,onWorkPending(){}});};
    tree=renderBlocked();
    const topZipBtn=all(tree,n=>n.type==='button'&&String(n.props?.className||'').includes('photo-zip-open-btn'))[0];
    assert(topZipBtn);assert.equal(topZipBtn.props.disabled,false);
    topZipBtn.props.onClick();
    tree=renderBlocked();
    const allScopeBtn=all(tree,n=>n.type==='button'&&n.props?.role==='radio')[1];
    assert(allScopeBtn);
    allScopeBtn.props.onClick();
    tree=renderBlocked();
    const runBtn=all(tree,n=>n.type==='button'&&String(n.props?.className||'').includes('photo-zip-run-btn'))[0];
    assert(runBtn);
    runBtn.props.onClick();
    await flush();
    assert.equal(downloads.length,1);
    assert.equal(downloads[0].download,'검증 현장_알폼핀 체결_3장.zip');
    const multiBytes=new Uint8Array(await blobs.get(downloads[0].href).arrayBuffer());
    const multiText=new TextDecoder().decode(multiBytes);
    assert(multiText.includes('알폼핀 체결/2026-11-25/101동 5F/IMG_001.jpg'));
    assert(multiText.includes('알폼핀 체결/2026-11-26/102동 3F/REBAR_01.jpg'));
  });
  await check('SitePhotos ZIP auto-naming option persists via localStorage and applies to both modal ZIP and 5+ selected bulk ZIP',async()=>{
    let bucket={states:[],refs:[]},cursor=0,refCursor=0;
    const react={useState(initial){const i=cursor++;if(!(i in bucket.states))bucket.states[i]=typeof initial==='function'?initial():initial;return [bucket.states[i],v=>{bucket.states[i]=typeof v==='function'?v(bucket.states[i]):v;}];},useRef(value){return bucket.refs[refCursor++] ||= {current:value};},useEffect(){}};
    react.default=react;react.Fragment='Fragment';
    const jsx=(type,props)=>({type,props});
    const all=(node,fn)=>!node||typeof node!=='object'?[]:Array.isArray(node)?node.flatMap(n=>all(n,fn)):[...(fn(node)?[node]:[]),...all(node.props?.children,fn)];
    const storage=new Map();
    const localStorageStub={getItem:k=>storage.has(k)?storage.get(k):null,setItem:(k,v)=>{storage.set(k,String(v));}};
    const downloads=[],blobs=new Map();
    let blobSeq=0;
    const api=load('components/SitePhotos.tsx',{
      react,'@/lib/event-log':eventLogStub,'react/jsx-runtime':{jsx,jsxs:jsx},
      '@/lib/date-only':load('lib/date-only.ts'),'@/lib/floor':load('lib/floor.ts'),'@/lib/photo-zip':load('lib/photo-zip.ts',{},{Blob}),
      '@/lib/photo-vaults':load('lib/photo-vaults.ts'),'@/lib/cloud-storage':{cloudStorageEnabled:()=>false},
      './ConfirmDialog':{askConfirm:async()=>true},'./PhotoDuplicateModal':{PhotoDuplicateModal:'PhotoDuplicateModal'},'@/lib/photo-duplicate':load('lib/photo-duplicate.ts'),'@/lib/clipboard-images':load('lib/clipboard-images.ts'),
      '@/lib/site-photos-cloud':{
        photoArchive:()=>undefined,pendingArchive:async()=>null,archiveDelay:()=>null,latestDeletedBatch:()=>[],
        photoBlob:async(p)=>new Blob([`payload-${p.name}`],{type:'image/jpeg'}),
      },
    },{
      Blob,
      window:{localStorage:localStorageStub},
      URL:{createObjectURL:b=>{const u=`blob:${++blobSeq}`;blobs.set(u,b);return u;},revokeObjectURL(){}},
      document:{createElement:()=>({href:'',download:'',click(){downloads.push({href:this.href,download:this.download});}})},
      setTimeout:fn=>fn(),
    });
    const flush=()=>new Promise(r=>setImmediate(r));
    const photos=[1,2,3,4,5].map(n=>({id:`p${n}`,siteId:site.id,date:'2026-11-25',building:'101동',floor:'30F',name:`KakaoTalk_20261125_${n}.JPG`,createdAt:1700000000000+n*1000}));
    bucket={states:[photos,true],refs:[]};
    const render=()=>{cursor=0;refCursor=0;return api.SitePhotos({site,onWorkPending(){}});};
    let tree=render();
    // Open ZIP modal and switch naming mode to structured (6-digit date_동_층_순번).
    all(tree,n=>n.type==='button'&&String(n.props?.className||'').includes('photo-zip-open-btn'))[0].props.onClick();
    tree=render();
    const namingBtns=all(tree,n=>n.type==='button'&&String(n.props?.className||'').includes('photo-zip-naming-btn'));
    assert.equal(namingBtns.length,2);
    assert.equal(namingBtns[0].props['aria-checked'],true);
    namingBtns[1].props.onClick();
    tree=render();
    assert.equal(storage.get('cp_photo_zip_naming_v1'),'structured');
    const previewFileRows=all(tree,n=>n.type==='li'&&String(n.props?.className||'').includes('is-file'));
    assert(previewFileRows.some(row=>JSON.stringify(row.props.children).includes('261125_101동_30F_01.jpg')));
    // Download from modal -> ZIP entries use structured filenames.
    all(tree,n=>n.type==='button'&&String(n.props?.className||'').includes('photo-zip-run-btn'))[0].props.onClick();
    await flush();
    assert.equal(downloads.length,1);
    const modalText=new TextDecoder().decode(new Uint8Array(await blobs.get(downloads[0].href).arrayBuffer()));
    assert(modalText.includes('알폼핀 체결/2026-11-25/101동 30F/261125_101동_30F_01.jpg'));
    assert(modalText.includes('알폼핀 체결/2026-11-25/101동 30F/261125_101동_30F_05.jpg'));
    // Remount fresh component reading persisted localStorage -> 5+ checkbox bulk ZIP also uses structured filenames.
    downloads.length=0;
    bucket={states:[photos,true],refs:[]};
    tree=render();
    all(tree,n=>n.type==='button'&&n.props?.['aria-label']==='26.11.25 101동 사진 보기')[0].props.onClick();
    tree=render();
    const allSelBtn=all(tree,n=>n.type==='button'&&n.props?.children==='모두 선택')[0];
    allSelBtn.props.onClick();
    tree=render();
    const bulkZipBtn=all(tree,n=>n.type==='button'&&n.props?.children==='ZIP 내려받기')[0];
    assert(bulkZipBtn);
    bulkZipBtn.props.onClick();
    await flush();
    assert.equal(downloads.length,1);
    const bulkText=new TextDecoder().decode(new Uint8Array(await blobs.get(downloads[0].href).arrayBuffer()));
    assert(bulkText.includes('알폼핀 체결/2026-11-25/101동 30F/261125_101동_30F_01.jpg'));
    assert(bulkText.includes('알폼핀 체결/2026-11-25/101동 30F/261125_101동_30F_05.jpg'));
  });
  await check('SitePhotos ZIP download fetches up to 6 originals concurrently while preserving deterministic entry order',async()=>{
    let bucket={states:[],refs:[]},cursor=0,refCursor=0;
    const react={useState(initial){const i=cursor++;if(!(i in bucket.states))bucket.states[i]=typeof initial==='function'?initial():initial;return [bucket.states[i],v=>{bucket.states[i]=typeof v==='function'?v(bucket.states[i]):v;}];},useRef(value){return bucket.refs[refCursor++] ||= {current:value};},useEffect(){}};
    react.default=react;react.Fragment='Fragment';
    const jsx=(type,props)=>({type,props});
    const all=(node,fn)=>!node||typeof node!=='object'?[]:Array.isArray(node)?node.flatMap(n=>all(n,fn)):[...(fn(node)?[node]:[]),...all(node.props?.children,fn)];
    let inFlight=0,maxInFlight=0,blobSeq=0;
    const downloads=[],blobs=new Map();
    const api=load('components/SitePhotos.tsx',{
      react,'@/lib/event-log':eventLogStub,'react/jsx-runtime':{jsx,jsxs:jsx},
      '@/lib/date-only':load('lib/date-only.ts'),'@/lib/floor':load('lib/floor.ts'),'@/lib/photo-zip':load('lib/photo-zip.ts',{},{Blob}),
      '@/lib/photo-vaults':load('lib/photo-vaults.ts'),'@/lib/cloud-storage':{cloudStorageEnabled:()=>false},
      './ConfirmDialog':{askConfirm:async()=>true},'./PhotoDuplicateModal':{PhotoDuplicateModal:'PhotoDuplicateModal'},'@/lib/photo-duplicate':load('lib/photo-duplicate.ts'),'@/lib/clipboard-images':load('lib/clipboard-images.ts'),
      '@/lib/site-photos-cloud':{
        photoArchive:()=>undefined,pendingArchive:async()=>null,archiveDelay:()=>null,latestDeletedBatch:()=>[],
        photoBlob:async(p)=>{
          inFlight++;if(inFlight>maxInFlight)maxInFlight=inFlight;
          // Earlier photos finish slower to verify output order still stays deterministic.
          const delay=(11-Number(p.id.slice(1)))*3;
          await new Promise(r=>setTimeout(r,delay));
          inFlight--;
          return new Blob([`body-${p.name}`],{type:'image/jpeg'});
        },
      },
    },{
      Blob,setTimeout,
      URL:{createObjectURL:b=>{const u=`blob:${++blobSeq}`;blobs.set(u,b);return u;},revokeObjectURL(){}},
      document:{createElement:()=>({href:'',download:'',click(){downloads.push({href:this.href,download:this.download});}})},
    });
    const photos=Array.from({length:10},(_,i)=>({id:`p${i+1}`,siteId:site.id,date:'2026-11-25',building:'101동',floor:'5F',name:`IMG_${String(i+1).padStart(2,'0')}.jpg`,createdAt:1700000000000+i*1000}));
    bucket={states:[photos,true],refs:[]};
    const render=()=>{cursor=0;refCursor=0;return api.SitePhotos({site,onWorkPending(){}});};
    let tree=render();
    all(tree,n=>n.type==='button'&&String(n.props?.className||'').includes('photo-zip-open-btn'))[0].props.onClick();
    tree=render();
    all(tree,n=>n.type==='button'&&String(n.props?.className||'').includes('photo-zip-run-btn'))[0].props.onClick();
    for(let i=0;i<30&&!downloads.length;i++)await new Promise(r=>setTimeout(r,20));
    assert.equal(downloads.length,1);
    assert.equal(maxInFlight,6);
    const bytes=new Uint8Array(await blobs.get(downloads[0].href).arrayBuffer());
    const view=new DataView(bytes.buffer),dec=new TextDecoder(),names=[];
    let at=0;
    while(at+30<=bytes.length&&view.getUint32(at,true)===0x04034b50){
      const size=view.getUint32(at+18,true),nLen=view.getUint16(at+26,true);
      names.push(dec.decode(bytes.subarray(at+30,at+30+nLen)));
      at+=30+nLen+size;
    }
    same(names,photos.map(p=>`알폼핀 체결/2026-11-25/101동 5F/${p.name}`));
  });
  await check('photo duplicate helper detects renamed SHA-256 matches, in-batch duplicates, ignores deleted photos, and falls back to name+size locally',async()=>{
    const dup=load('lib/photo-duplicate.ts');
    const existing=[
      {id:'p1',siteId:site.id,date:'2026-11-25',building:'101동',floor:'15F',name:'IMG_001.jpg',size:100,createdAt:1},
      {id:'p-del',siteId:site.id,date:'2026-11-25',building:'101동',floor:'15F',name:'DEL.jpg',size:200,createdAt:2,deletedAt:999},
    ];
    const hashMap=new Map([['p1','hash-aaa'],['p-del','hash-deleted']]);
    const makeFile=(name,body)=>({name,size:body.length,type:'image/jpeg',body});
    const hashFile=async f=>`hash-${f.body}`;
    // 1) Cloud SHA-256 mode: renamed file matches p1; deleted photo hash is allowed; in-batch duplicate caught.
    const plan=await dup.findDuplicatePhotos([
      makeFile('KakaoTalk_renamed.jpg','aaa'),
      makeFile('reupload_deleted.jpg','deleted'),
      makeFile('fresh.jpg','bbb'),
      makeFile('fresh_copy.jpg','bbb'),
    ],existing,{getHash:p=>hashMap.get(p.id),hashFile});
    assert.equal(plan.usedHash,true);
    same(plan.freshFiles.map(f=>f.name),['reupload_deleted.jpg','fresh.jpg']);
    assert.equal(plan.duplicates.length,2);
    assert.equal(plan.duplicates[0].kind,'existing');
    assert.equal(plan.duplicates[0].existingPhoto.id,'p1');
    assert.equal(plan.duplicates[1].kind,'batch');
    assert.equal(plan.duplicates[1].file.name,'fresh_copy.jpg');
    // 2) Local fallback (no hashes): matches by name+size only, ignores deleted photo.
    const localPlan=await dup.findDuplicatePhotos([
      {name:'img_001.jpg',size:100},
      {name:'DEL.jpg',size:200},
      {name:'new.jpg',size:150},
    ],existing,{});
    assert.equal(localPlan.usedHash,false);
    same(localPlan.freshFiles.map(f=>f.name),['DEL.jpg','new.jpg']);
    same(localPlan.duplicates.map(d=>d.file.name),['img_001.jpg']);
  });
  await check('SitePhotos opens duplicate modal on duplicate upload, skips duplicates on fresh upload, and uploads directly when none match',async()=>{
    let bucket={states:[],refs:[]},cursor=0,refCursor=0;
    const react={useState(initial){const i=cursor++;if(!(i in bucket.states))bucket.states[i]=typeof initial==='function'?initial():initial;return [bucket.states[i],v=>{bucket.states[i]=typeof v==='function'?v(bucket.states[i]):v;}];},useRef(value){return bucket.refs[refCursor++] ||= {current:value};},useEffect(){}};
    react.default=react;react.Fragment='Fragment';
    const jsx=(type,props)=>({type,props});
    const all=(node,fn)=>!node||typeof node!=='object'?[]:Array.isArray(node)?node.flatMap(n=>all(n,fn)):[...(fn(node)?[node]:[]),...all(node.props?.children,fn)];
    const savedNames=[];
    const existingPhoto={id:'p-old',siteId:site.id,date:'2026-11-25',building:'101동',floor:'15F',name:'IMG_OLD.jpg',size:3,createdAt:1};
    const api=load('components/SitePhotos.tsx',{
      react,'@/lib/event-log':eventLogStub,'react/jsx-runtime':{jsx,jsxs:jsx,Fragment:'Fragment'},
      '@/lib/date-only':load('lib/date-only.ts'),'@/lib/floor':load('lib/floor.ts'),'@/lib/photo-zip':load('lib/photo-zip.ts'),
      '@/lib/photo-duplicate':load('lib/photo-duplicate.ts'),'@/lib/clipboard-images':load('lib/clipboard-images.ts'),
      '@/lib/photo-vaults':load('lib/photo-vaults.ts'),
      '@/lib/cloud-storage':{cloudStorageEnabled:()=>true,blobHash:async f=>`sha-${f.body}`},
      './ConfirmDialog':{askConfirm:async()=>true},
      './PhotoDuplicateModal':{PhotoDuplicateModal:'PhotoDuplicateModal'},
      '@/lib/site-photos-cloud':{
        photoArchive:()=>undefined,photoHash:p=>p.id==='p-old'?'sha-old':undefined,pendingArchive:async()=>null,archiveDelay:()=>null,latestDeletedBatch:()=>[],
        makePhotoThumbnail:async()=>new Blob(['thumb']),
        savePhoto:async p=>{savedNames.push(p.name);},
      },
    },{Blob});
    const flush=()=>new Promise(r=>setImmediate(r));
    bucket={states:[[existingPhoto],true,'',false,'26.12.04','101동','15F'],refs:[]};
    const render=()=>{cursor=0;refCursor=0;return api.SitePhotos({site,onWorkPending(){}});};
    let tree=render();
    const fileInput=all(tree,n=>n.type==='input'&&n.props?.type==='file'&&n.props?.multiple)[0];
    assert(fileInput);
    // 1) Uploading 2 files (1 duplicate of p-old + 1 fresh) pauses and opens PhotoDuplicateModal.
    fileInput.props.onChange({target:{files:[
      {name:'renamed_dup.jpg',size:3,type:'image/jpeg',body:'old'},
      {name:'brand_new.jpg',size:3,type:'image/jpeg',body:'new1'},
    ]}});
    await flush();
    tree=render();
    const modal=all(tree,n=>n.type==='PhotoDuplicateModal')[0];
    assert(modal);
    assert.equal(modal.props.plan.duplicates.length,1);
    assert.equal(modal.props.plan.freshFiles.length,1);
    assert.equal(savedNames.length,0);
    // Clicking onUploadFresh uploads only brand_new.jpg and reports 1 duplicate skipped.
    modal.props.onUploadFresh();
    await flush();
    tree=render();
    assert.equal(all(tree,n=>n.type==='PhotoDuplicateModal').length,0);
    assert.deepEqual(savedNames,['brand_new.jpg']);
    assert(String(bucket.states[2]).includes('중복 1장 제외'));
    // 2) Uploading a completely fresh file skips the modal and saves directly.
    const fileInput2=all(tree,n=>n.type==='input'&&n.props?.type==='file'&&n.props?.multiple)[0];
    fileInput2.props.onChange({target:{files:[{name:'direct.jpg',size:4,type:'image/jpeg',body:'new2'}]}});
    await flush();
    tree=render();
    assert.equal(all(tree,n=>n.type==='PhotoDuplicateModal').length,0);
    assert.deepEqual(savedNames,['brand_new.jpg','direct.jpg']);
  });
  await check('SitePhotos uploads up to 3 photos concurrently and retries only failed files with original metadata',async()=>{
    let bucket={states:[],refs:[]},cursor=0,refCursor=0;
    const react={useState(initial){const i=cursor++;if(!(i in bucket.states))bucket.states[i]=typeof initial==='function'?initial():initial;return [bucket.states[i],v=>{bucket.states[i]=typeof v==='function'?v(bucket.states[i]):v;}];},useRef(value){return bucket.refs[refCursor++] ||= {current:value};},useEffect(){}};
    react.default=react;react.Fragment='Fragment';
    const jsx=(type,props)=>({type,props});
    const all=(node,fn)=>!node||typeof node!=='object'?[]:Array.isArray(node)?node.flatMap(n=>all(n,fn)):[...(fn(node)?[node]:[]),...all(node.props?.children,fn)];
    let inFlight=0,maxInFlight=0,failOnce=new Set(['UP_02.jpg','UP_05.jpg']);
    const saved=[];
    const api=load('components/SitePhotos.tsx',{
      react,'@/lib/event-log':eventLogStub,'react/jsx-runtime':{jsx,jsxs:jsx,Fragment:'Fragment'},
      '@/lib/date-only':load('lib/date-only.ts'),'@/lib/floor':load('lib/floor.ts'),'@/lib/photo-zip':load('lib/photo-zip.ts'),
      '@/lib/photo-duplicate':load('lib/photo-duplicate.ts'),'@/lib/clipboard-images':load('lib/clipboard-images.ts'),
      '@/lib/photo-vaults':load('lib/photo-vaults.ts'),
      '@/lib/cloud-storage':{cloudStorageEnabled:()=>true,blobHash:async f=>`sha-${f.name}`},
      './ConfirmDialog':{askConfirm:async()=>true},
      './PhotoDuplicateModal':{PhotoDuplicateModal:'PhotoDuplicateModal'},
      '@/lib/site-photos-cloud':{
        photoArchive:()=>undefined,photoHash:()=>undefined,pendingArchive:async()=>null,archiveDelay:()=>null,latestDeletedBatch:()=>[],
        makePhotoThumbnail:async()=>new Blob(['thumb']),
        savePhoto:async p=>{
          inFlight++;if(inFlight>maxInFlight)maxInFlight=inFlight;
          await new Promise(r=>setTimeout(r,10));
          inFlight--;
          if(failOnce.has(p.name)){failOnce.delete(p.name);throw new Error('임시 네트워크 오류');}
          saved.push({name:p.name,date:p.date,building:p.building,floor:p.floor});
        },
      },
    },{Blob,setTimeout});
    bucket={states:[[],true,'',false,'26.12.14','104동','33F'],refs:[]};
    const render=()=>{cursor=0;refCursor=0;return api.SitePhotos({site,onWorkPending(){}});};
    let tree=render();
    const files=Array.from({length:7},(_,i)=>({name:`UP_0${i+1}.jpg`,size:100+i,type:'image/jpeg'}));
    const fileInput=all(tree,n=>n.type==='input'&&n.props?.type==='file'&&n.props?.multiple)[0];
    fileInput.props.onChange({target:{files}});
    for(let i=0;i<40&&bucket.states[3];i++)await new Promise(r=>setTimeout(r,15));
    await new Promise(r=>setTimeout(r,30));
    tree=render();
    assert.equal(maxInFlight,3);
    assert.equal(saved.length,5);
    const retryBtn=all(tree,n=>n.type==='button'&&String(n.props?.className||'').includes('photo-retry-run'))[0];
    assert(retryBtn);
    assert(JSON.stringify(retryBtn.props.children).includes('2'));
    // Retry only the 2 failed files -> both succeed with the original date/building/floor and retry bar disappears.
    retryBtn.props.onClick();
    for(let i=0;i<40&&bucket.states[3];i++)await new Promise(r=>setTimeout(r,15));
    await new Promise(r=>setTimeout(r,30));
    tree=render();
    assert.equal(saved.length,7);
    assert.deepEqual(saved.slice(5).map(x=>`${x.name}@${x.date}/${x.building}/${x.floor}`).sort(),[
      'UP_02.jpg@2026-12-14/104동/33F',
      'UP_05.jpg@2026-12-14/104동/33F',
    ]);
    assert.equal(all(tree,n=>n.type==='button'&&String(n.props?.className||'').includes('photo-retry-run')).length,0);
  });
  await check('SitePhotos mobile Web Share caps bulk share at 10 photos, follows naming preference, and recovers from iOS NotAllowedError',async()=>{
    let bucket={states:[],refs:[]},cursor=0,refCursor=0;
    const react={useState(initial){const i=cursor++;if(!(i in bucket.states))bucket.states[i]=typeof initial==='function'?initial():initial;return [bucket.states[i],v=>{bucket.states[i]=typeof v==='function'?v(bucket.states[i]):v;}];},useRef(value){return bucket.refs[refCursor++] ||= {current:value};},useEffect(){}};
    react.default=react;react.Fragment='Fragment';
    const jsx=(type,props)=>({type,props});
    const all=(node,fn)=>!node||typeof node!=='object'?[]:Array.isArray(node)?node.flatMap(n=>all(n,fn)):[...(fn(node)?[node]:[]),...all(node.props?.children,fn)];
    class FakeFile{constructor(parts,name,opts={}){this.parts=parts;this.name=name;this.type=opts.type||'';this.lastModified=opts.lastModified||0;}}
    const sharedPayloads=[];
    let shareMode='not_allowed',blobCalls=0;
    const flush=()=>new Promise(r=>setImmediate(r));
    const navigatorStub={
      canShare:data=>Boolean(data?.files)&&data.files.length>0&&data.files.length<=10,
      share:async data=>{
        if(shareMode==='not_allowed'){shareMode='ok';const e=new Error('gesture expired');e.name='NotAllowedError';throw e;}
        if(shareMode==='abort'){const e=new Error('user cancelled');e.name='AbortError';throw e;}
        sharedPayloads.push(data);
      },
    };
    const localStorageStub={getItem:k=>k==='cp_photo_zip_naming_v1'?'structured':null,setItem(){}};
    const loadPhotos=(coarse)=>load('components/SitePhotos.tsx',{
      react,'@/lib/event-log':eventLogStub,'react/jsx-runtime':{jsx,jsxs:jsx,Fragment:'Fragment'},
      '@/lib/date-only':load('lib/date-only.ts'),'@/lib/floor':load('lib/floor.ts'),'@/lib/photo-zip':load('lib/photo-zip.ts',{},{Blob}),
      '@/lib/photo-duplicate':load('lib/photo-duplicate.ts'),'@/lib/clipboard-images':load('lib/clipboard-images.ts'),
      '@/lib/photo-vaults':load('lib/photo-vaults.ts'),'@/lib/cloud-storage':{cloudStorageEnabled:()=>false},
      './ConfirmDialog':{askConfirm:async()=>true},'./PhotoDuplicateModal':{PhotoDuplicateModal:'PhotoDuplicateModal'},
      '@/lib/site-photos-cloud':{
        photoArchive:()=>undefined,pendingArchive:async()=>null,archiveDelay:()=>null,latestDeletedBatch:()=>[],
        photoBlob:async p=>{blobCalls++;return new Blob([`img-${p.name}`],{type:'image/jpeg'});},
      },
    },{
      Blob,File:FakeFile,navigator:navigatorStub,
      window:{localStorage:localStorageStub,matchMedia:()=>({matches:coarse})},
    });
    const photos=Array.from({length:11},(_,i)=>({id:`p${i+1}`,siteId:site.id,date:'2026-11-25',building:'101동',floor:'5F',name:`KakaoTalk_${i+1}.JPG`,createdAt:1700000000000+i*1000}));
    // 1) PC (non-coarse) hides share buttons completely.
    const pcApi=loadPhotos(false);
    bucket={states:[photos,true],refs:[]};
    const renderPc=()=>{cursor=0;refCursor=0;return pcApi.SitePhotos({site,onWorkPending(){}});};
    let tree=renderPc();
    all(tree,n=>n.type==='button'&&n.props?.['aria-label']==='26.11.25 101동 사진 보기')[0].props.onClick();
    tree=renderPc();
    all(tree,n=>n.type==='input'&&n.props?.type==='checkbox')[0].props.onChange({target:{checked:true}});
    tree=renderPc();
    assert.equal(all(tree,n=>n.type==='button'&&String(n.props?.className||'').includes('photo-share-btn')).length,0);
    // 2) Mobile (coarse) shows share for 1-10 selected photos and hides it at 11+.
    const mobApi=loadPhotos(true);
    bucket={states:[photos,true],refs:[]};
    const renderMob=()=>{cursor=0;refCursor=0;return mobApi.SitePhotos({site,onWorkPending(){}});};
    tree=renderMob();
    all(tree,n=>n.type==='button'&&n.props?.['aria-label']==='26.11.25 101동 사진 보기')[0].props.onClick();
    tree=renderMob();
    for(let i=0;i<3;i++){all(tree,n=>n.type==='input'&&n.props?.type==='checkbox')[i].props.onChange({target:{checked:true}});tree=renderMob();}
    let shareBtn=all(tree,n=>n.type==='button'&&String(n.props?.className||'').includes('photo-share-btn'))[0];
    assert(shareBtn);assert.equal(shareBtn.props.children,'공유');
    // First click hits NotAllowedError -> button becomes '공유 열기', second click shares cached files without refetching.
    shareBtn.props.onClick();
    await flush();
    tree=renderMob();
    assert.equal(blobCalls,3);
    shareBtn=all(tree,n=>n.type==='button'&&String(n.props?.className||'').includes('photo-share-btn'))[0];
    assert.equal(shareBtn.props.children,'공유 열기');
    shareBtn.props.onClick();
    await flush();
    tree=renderMob();
    assert.equal(blobCalls,3);
    assert.equal(sharedPayloads.length,1);
    assert.deepEqual([...sharedPayloads[0].files.map(f=>f.name)],['261125_101동_5F_01.jpg','261125_101동_5F_02.jpg','261125_101동_5F_03.jpg']);
    // Selecting all 11 photos hides the bulk share button (10-photo cap).
    all(tree,n=>n.type==='button'&&n.props?.children==='모두 선택')[0].props.onClick();
    tree=renderMob();
    assert.equal(all(tree,n=>n.type==='button'&&String(n.props?.className||'').includes('photo-share-btn')).length,0);
    // AbortError cancels quietly without error message.
    shareMode='abort';
    all(tree,n=>n.type==='button'&&n.props?.children==='모두 선택')[0].props.onClick();
    tree=renderMob();
    all(tree,n=>n.type==='input'&&n.props?.type==='checkbox')[0].props.onChange({target:{checked:true}});
    tree=renderMob();
    all(tree,n=>n.type==='button'&&String(n.props?.className||'').includes('photo-share-btn'))[0].props.onClick();
    await flush();
    assert.equal(bucket.states[2],'');
  });
  await check('SitePhotos viewer supports 1x-4x zoom clamping, focal zoom, pinch zoom, mouse drag pan, and keeps 1x swipe navigation',()=>{
    let bucket={states:[],refs:[]},cursor=0,refCursor=0;
    const react={useState(initial){const i=cursor++;if(!(i in bucket.states))bucket.states[i]=typeof initial==='function'?initial():initial;return [bucket.states[i],v=>{bucket.states[i]=typeof v==='function'?v(bucket.states[i]):v;}];},useRef(value){return bucket.refs[refCursor++] ||= {current:value};},useEffect(){}};
    react.default=react;react.Fragment='Fragment';
    const jsx=(type,props)=>({type,props});
    const all=(node,fn)=>!node||typeof node!=='object'?[]:Array.isArray(node)?node.flatMap(n=>all(n,fn)):[...(fn(node)?[node]:[]),...all(node.props?.children,fn)];
    const api=load('components/SitePhotos.tsx',{
      react,'@/lib/event-log':eventLogStub,'react/jsx-runtime':{jsx,jsxs:jsx,Fragment:'Fragment'},
      '@/lib/date-only':load('lib/date-only.ts'),'@/lib/floor':load('lib/floor.ts'),'@/lib/photo-zip':load('lib/photo-zip.ts'),
      '@/lib/photo-duplicate':load('lib/photo-duplicate.ts'),'@/lib/clipboard-images':load('lib/clipboard-images.ts'),
      '@/lib/photo-vaults':load('lib/photo-vaults.ts'),'@/lib/cloud-storage':{cloudStorageEnabled:()=>false},
      './ConfirmDialog':{askConfirm:async()=>true},'./PhotoDuplicateModal':{PhotoDuplicateModal:'PhotoDuplicateModal'},
      '@/lib/site-photos-cloud':{photoArchive:()=>undefined,pendingArchive:async()=>null,archiveDelay:()=>null,latestDeletedBatch:()=>[],photoBlob:async()=>new Blob(['x'])},
    },{Blob});
    // Pure math checks
    assert.equal(api.VIEWER_MIN_ZOOM,1);
    assert.equal(api.VIEWER_MAX_ZOOM,4);
    assert.equal(JSON.stringify(api.clampViewerZoom(0.5,120,-80,800,600)),JSON.stringify({scale:1,x:0,y:0}));
    assert.equal(JSON.stringify(api.clampViewerZoom(6,9999,-9999,800,600)),JSON.stringify({scale:4,x:1200,y:-900}));
    const focal=api.zoomViewerAtPoint({scale:1,x:0,y:0},2,600,400,{left:0,top:0,width:800,height:600});
    assert.equal(focal.scale,2);
    assert.equal(focal.x,-200);
    assert.equal(focal.y,-100);
    // Component viewer interaction checks
    const photos=[
      {id:'v1',siteId:site.id,date:'2026-11-25',building:'101동',floor:'5F',name:'A.jpg',createdAt:1000},
      {id:'v2',siteId:site.id,date:'2026-11-25',building:'101동',floor:'5F',name:'B.jpg',createdAt:2000},
    ];
    bucket={states:[photos,true],refs:[]};
    const render=()=>{cursor=0;refCursor=0;return api.SitePhotos({site,onWorkPending(){}});};
    let tree=render();
    all(tree,n=>n.type==='button'&&n.props?.['aria-label']==='26.11.25 101동 사진 보기')[0].props.onClick();
    tree=render();
    all(tree,n=>n.type===api.PhotoImage&&typeof n.props?.onOpen==='function')[0].props.onOpen();
    tree=render();
    // Zoom in via '+' button -> 150%
    all(tree,n=>n.type==='button'&&n.props?.['aria-label']==='확대')[0].props.onClick();
    tree=render();
    const pctBtn=()=>all(tree,n=>n.type==='button'&&n.props?.['aria-label']==='배율 100% 맞춤')[0];
    assert.equal(JSON.stringify(pctBtn().props.children),JSON.stringify([150,'%']));
    // Pinch zoom (2x distance) -> 300%
    const rectStub={left:0,top:0,width:400,height:400};
    let well=all(tree,n=>n.type==='div'&&String(n.props?.className||'').includes('photo-well'))[0];
    well.props.onTouchStart({touches:[{clientX:150,clientY:200},{clientX:250,clientY:200}]});
    tree=render();
    well=all(tree,n=>n.type==='div'&&String(n.props?.className||'').includes('photo-well'))[0];
    well.props.onTouchMove({touches:[{clientX:100,clientY:200},{clientX:300,clientY:200}],currentTarget:{getBoundingClientRect:()=>rectStub}});
    tree=render();
    assert.equal(JSON.stringify(pctBtn().props.children),JSON.stringify([300,'%']));
    // Mouse drag pan while zoomed shifts transform translate3d
    well=all(tree,n=>n.type==='div'&&String(n.props?.className||'').includes('photo-well'))[0];
    well.props.onPointerDown({pointerType:'mouse',button:0,pointerId:1,clientX:200,clientY:200,preventDefault(){},currentTarget:{setPointerCapture(){}}});
    well.props.onPointerMove({pointerId:1,clientX:260,clientY:170,currentTarget:{getBoundingClientRect:()=>rectStub}});
    well.props.onPointerUp({pointerId:1});
    tree=render();
    const stage=all(tree,n=>n.type==='div'&&n.props?.className==='photo-well-stage')[0];
    assert.equal(stage.props.style.transform,'translate3d(60px, -30px, 0) scale(3)');
    // Reset to 100% and swipe left -> advances to v2
    pctBtn().props.onClick();
    tree=render();
    assert.equal(JSON.stringify(pctBtn().props.children),JSON.stringify([100,'%']));
    well=all(tree,n=>n.type==='div'&&String(n.props?.className||'').includes('photo-well'))[0];
    well.props.onTouchStart({touches:[{clientX:300,clientY:200}]});
    well.props.onTouchEnd({touches:[],changedTouches:[{clientX:120,clientY:205}]});
    tree=render();
    const heading=all(tree,n=>n.type==='h2'&&n.props?.id==='photo-viewer-title')[0];
    assert.equal(heading.props.children,'B.jpg');
  });
  await check('corrupt JSON blocks reads without rewriting source',()=>{for(const key of ['cp_sites','cp_logs']){storage.entries.clear();storage.setItem(key,'{broken');assert.throws(()=>data.readLocalData(storage));assert.equal(storage.getItem(key),'{broken');}});
  await check('invalid arrays and fields are rejected',()=>{storage.entries.clear();storage.setItem('cp_sites','{}');assert.throws(()=>data.readLocalData(storage));assert.throws(()=>data.validateLogs([{...log,building:null}]));});
  await check('defaults contain no unconfirmed temperature volume weather or curing claims',()=>{const input=data.newLog(site.id);same([input.min_temp,input.max_temp,input.volume,input.weather,input.curing_watering,input.curing_protection],[null,null,'','','','']);});
  await check('shared input validation covers location date temperatures and quantity',()=>{data.validateLogInput(log);for(const change of [{floor:''},{building:''},{date:'2026-02-30'},{min_temp:30,max_temp:20},{volume:-1}])assert.throws(()=>data.validateLogInput({...log,...change}));same(data.findLogInputIssue({...log,floor:''}),{fields:['floor'],focusField:'floor',message:'층을 입력해주세요.'});same(data.findLogInputIssue({...log,building:'',floor:''}),{fields:['building','floor'],focusField:'building',message:'동(구역)·층을 입력해주세요.'});same(data.findLogInputIssue({...log,member_type:''}),{fields:['member_type'],focusField:'member_type',message:'부위를 입력해주세요.'});same(data.findLogInputIssue({...log,min_temp:15,max_temp:10}),{fields:['min_temp','max_temp'],focusField:'min_temp',message:'최저온도는 최고온도보다 높을 수 없습니다.'});assert.equal(data.findLogInputIssue(log),null);});
  await check('local save persists before screen update and stale lists are rejected',()=>{storage.entries.clear();storage.setItem('cp_sites',JSON.stringify([site]));storage.setItem('cp_logs',JSON.stringify([log]));const before=data.readLocalData(storage);data.writeLocalData(storage,before,{sites:[site],logs:[{...log,floor:'2층'}]});assert.throws(()=>data.writeLocalData(storage,before,before),/다른 화면/);});
  await check('partial write failure rolls back original lists',()=>{const before=data.readLocalData(storage);const raw=storage.getItem('cp_sites');const set=storage.setItem.bind(storage);storage.setItem=(k,v)=>{if(k==='cp_logs')throw new Error('QuotaExceeded');set(k,v);};try{assert.throws(()=>data.writeLocalData(storage,before,{sites:[...before.sites,{id:'new',name:'다른 현장'}],logs:[log]}),/QuotaExceeded/);}finally{storage.setItem=set;}assert.equal(storage.getItem('cp_sites'),raw);same(data.readLocalData(storage),before);});
  await check('filters combine date building floor member weather and remarks',()=>{const logs=[log,{...log,id:'b',date:'2026-09-01',building:'102동',volume:20}];same(data.filterLogs(logs,{...data.emptyLogFilters(),from:'2026-08-01',to:'2026-08-31',building:'101동',floor:'1F',member:'슬라브',search:'특이사항'}).map(l=>l.id),['log-a']);assert.equal(data.filterLogs(logs,{...data.emptyLogFilters(),from:'2026-10-01',to:'2026-08-01'}).length,0);});
  await check('whole backup roundtrip preserves exact data and unrelated storage',()=>{storage.entries.clear();storage.setItem('cp_sites',JSON.stringify([site]));storage.setItem('cp_logs',JSON.stringify([log]));storage.setItem('cp_pouring_progress_v1:'+site.id,JSON.stringify({document:model.emptyProgress(),revision:2}));storage.setItem('cp_site_archive_v1:site-a:sample',JSON.stringify({version:1,key:'cp_site_archive_v1:site-a:sample',archivedAt:new Date().toISOString(),mode:'local',site,logs:[log],progressRaw:storage.getItem('cp_pouring_progress_v1:'+site.id)}));storage.setItem('unrelated','keep');const original=backup.parseBackup(JSON.stringify(backup.collectBackup(storage)));const other=memory();other.setItem('unrelated','keep');backup.restoreBackup(other,original,backup.collectBackup(other));same(backup.collectBackup(other).entries,original.entries);assert.equal(other.getItem('unrelated'),'keep');assert(other.getItem('cp_restore_recovery_v1'));});
  await check('legacy site archive files can be imported',()=>{const archive={version:1,site,logs:[log],mode:'local',archivedAt:new Date().toISOString(),progressRaw:null};const parsed=backup.parseBackup(JSON.stringify(archive));assert.equal(backup.backupCounts(parsed).logs,1);assert.throws(()=>backup.parseBackup(JSON.stringify({...archive,mode:'cloud'})),/DB/);});
  await check('invalid backup rejected without writes',()=>{const before=[...storage.entries];assert.throws(()=>backup.parseBackup('{'));assert.throws(()=>backup.parseBackup(JSON.stringify({format:'con1-backup',version:1,createdAt:'now',entries:[['unrelated','bad']]})));same([...storage.entries],before);});
  await check('changed preview blocks restore',()=>{const before=backup.collectBackup(storage);storage.setItem('cp_logs','[]');assert.throws(()=>backup.restoreBackup(storage,before,before),/미리보기/);});
  await check('corrupt source can be recovered while preserving the raw original',()=>{const other=memory();other.setItem('cp_sites','{broken');const before=backup.collectBackup(other,false),valid=backup.collectBackup(storage);backup.restoreBackup(other,valid,before);assert.equal(JSON.parse(other.getItem('cp_restore_recovery_v1')).entries.find(([k])=>k==='cp_sites')[1],'{broken');});
  await check('restore quota failure keeps source data and recovery copy',()=>{const before=backup.collectBackup(storage),other=memory();const expected=backup.collectBackup(other);const set=other.setItem.bind(other);other.setItem=(k,v)=>{if(k==='cp_logs')throw new Error('QuotaExceeded');set(k,v);};assert.throws(()=>backup.restoreBackup(other,before,expected),/QuotaExceeded/);same(backup.collectBackup(other).entries,expected.entries);assert(other.getItem('cp_restore_recovery_v1'));});
  for(const result of [{data:null,error:{message:'failure',code:'XX000'}},{data:null,error:null}])for(const action of ['insert','update','delete'])await check(`DB ${action} ${result.error?'error':'zero rows'} leaves screen unchanged`,async()=>{const h=appHarness(result),tree=h.render();if(action==='delete')await find(tree,'RecordTable').props.onDeleteLog(log.id);else await assert.rejects(()=>action==='update'?find(tree,'RecordTable').props.onQuickUpdateLog(log.id,{...log,floor:'2층'}):find(tree,'RecordTable').props.onQuickAddLog({...log,floor:'2층'}),result.error?/일지 저장에 실패.*\(오류 코드 XX000\)/:/^Error: 일지 저장에 실패[^(]*$/);same(h.states[2],[log]);});
  await check('DB site delete blocked by 타설현황 or photos says why and keeps the list',async()=>{const h=appHarness({data:null,error:{code:'23503',message:'violates foreign key constraint'}}),tree=h.render();await assert.rejects(find(tree,'SiteModal').props.onDeleteSite(site.id),/타설현황·사진이 남아 있는 현장은 DB에서 삭제할 수 없습니다.*\(오류 코드 23503\)/);same(h.states[0],[site]);same(h.states[2],[log]);});
  await check('a log insert past its deadline frees the screen, and pressing 추가 again reuses the id so only one row is kept',async()=>{
    const real=load('lib/request-timeout.ts',{},{AbortSignal,AbortController,setTimeout,clearTimeout}),inserted=[];let attempt=0;
    const supabase={from(table){const q={insert(row){q.row=row;inserted.push(row.id);return q;},select(){return q;},eq(){return q;},abortSignal(signal){q.signal=signal;return q;},
      single(){attempt++;return attempt===1?new Promise(resolve=>q.signal.addEventListener('abort',()=>resolve({data:null,error:{message:'AbortError'}}))):Promise.resolve({data:null,error:{code:'23505',message:'duplicate key'}});},
      maybeSingle:async()=>({data:{...log,...q.row,id:inserted[0]},error:null})};return q;}};
    const h=appHarness(null,false,{'@/lib/supabase':{supabase,checkSupabaseHealth:async()=>true},'@/lib/request-timeout':{...real,timed:(request,message)=>real.timed(request,message,30)}});
    const draft={...log,id:undefined,floor:'7F'};delete draft.id;
    await assert.rejects(find(h.render(),'RecordTable').props.onQuickAddLog(draft),new RegExp(real.WRITE_TIMEOUT_MESSAGE.slice(0,10)));
    same(h.states[2],[log]);
    await find(h.render(),'RecordTable').props.onQuickAddLog(draft);
    assert.equal(inserted.length,2);assert.equal(inserted[0],inserted[1]);assert.match(inserted[0],/^[0-9a-f-]{36}$/);
    assert.equal(h.states[2].length,2);assert.equal(h.states[2].filter(row=>row.id===inserted[0]).length,1);
  });
  await check('a blank 타설물량 is sent to the numeric column as null on add and edit, so the save is not refused with 22P02',async()=>{
    const sent=[];const supabase={from(){const q={insert(row){q.row=row;sent.push(row);return q;},update(row){q.row=row;sent.push(row);return q;},select(){return q;},eq(){return q;},abortSignal(){return q;},
      async single(){return {data:{...log,...q.row},error:null};},async maybeSingle(){return {data:{...log,...q.row},error:null};}};return q;}};
    const h=appHarness(null,false,{'@/lib/supabase':{supabase,checkSupabaseHealth:async()=>true}});
    const draft={...log,floor:'7F',volume:''};delete draft.id;
    await find(h.render(),'RecordTable').props.onQuickAddLog(draft);
    await find(h.render(),'RecordTable').props.onQuickUpdateLog(log.id,{...log,volume:'  '});
    assert.equal(sent.length,2);for(const row of sent)assert.strictEqual(row.volume,null);
    assert.strictEqual(h.states[2].find(row=>row.floor==='7F').volume,null);
  });
  await check('a value the DB cannot read (22P02) points at the input instead of the connection',async()=>{const h=appHarness({data:null,error:{code:'22P02',message:'invalid input syntax for type numeric: ""'}});await assert.rejects(find(h.render(),'RecordTable').props.onQuickAddLog({...log,floor:'2층'}),e=>/숫자 칸/.test(e.message)&&!/연결·권한/.test(e.message)&&/22P02/.test(e.message)&&/보낸 값: .*floor=글자 2자/.test(e.dbDetail)&&!e.dbDetail.includes('2층'));same(h.states[2],[log]);});
  await check('successful DB response commits saved row',async()=>{const h=appHarness({data:{...log,floor:'saved'},error:null}),tree=h.render();await find(tree,'RecordTable').props.onQuickUpdateLog(log.id,{...log,floor:'2층'});assert.equal(h.states[2][0].floor,'saved');});
  await check('saving a log records the outcome with its ID, 일자, 동·층 and 부위, never the values typed in',async()=>{
    storage.entries.clear();storage.setItem('cp_sites',JSON.stringify([site]));storage.setItem('cp_logs',JSON.stringify([log]));events.length=0;
    const h=appHarness(null,true);
    await find(h.render(),'RecordTable').props.onQuickAddLog({...data.newLog(site.id,'2'),date:'2026-11-05',building:'103동',floor:'5F',member_type:'슬라브',volume:4217.5,remicon_company:'성진'});
    const ok=events.find(e=>e.action==='일지 추가');assert.equal(ok.outcome,'ok');assert.equal(ok.page,'일지');assert.equal(ok.siteId,site.id);
    assert.match(ok.target,/^log-.+ · 2026-11-05 103동 5F 슬라브$/);assert(!JSON.stringify(ok).includes('성진'));assert(!JSON.stringify(ok).includes('4217.5'));
    events.length=0;
    await assert.rejects(find(h.render(),'RecordTable').props.onQuickAddLog({...data.newLog(site.id,'3'),date:'',building:'103동',floor:'5F'}));
    const failed=events.find(e=>e.action==='일지 추가');assert.equal(failed.outcome,'error');assert(failed.message);assert.match(failed.target,/^새 일지 · /);
  });
  await check('local submit failure leaves screen unchanged',async()=>{storage.entries.clear();storage.setItem('cp_sites','{broken');const h=appHarness(null,true),tree=h.render();await assert.rejects(()=>find(tree,'RecordTable').props.onQuickAddLog(log));same(h.states[2],[log]);assert.equal(storage.getItem('cp_sites'),'{broken');});
  await check('print scope uses the same filtered data as the table',()=>{const h=appHarness(null),second={...log,id:'b',date:'2026-09-01'};h.states[2]=[log,second];let tree=h.render();find(tree,'RecordTable').props.onFiltersChange({...data.emptyLogFilters(),from:'2026-09-01'});tree=h.render();find(tree,'RecordTable').props.onPrint();tree=h.render();same(find(tree,'PrintView').props.logs.map(l=>l.id),['b']);});
  await check('a fresh page starts with no filters and the toolbar has no reset button or output scope',()=>{const h=appHarness(null);h.states[2]=[log];const props=find(h.render(),'RecordTable').props;same(props.filters,data.emptyLogFilters());assert.equal(props.onOutputScopeChange,undefined);const table=JSON.stringify(uiHarness('components/RecordTable.tsx','RecordTable',{logs:[log],site,filters:data.emptyLogFilters(),sort:data.defaultLogSort,onSortChange(){},onFiltersChange(){}}).render());for(const gone of ['조회 초기화','출력·엑셀 범위','logs-output'])assert(!table.includes(gone),gone);});
  await check('actual initialization blocks corrupt data without an auto-save',async()=>{storage.entries.clear();storage.setItem('cp_sites','{broken');const h=appHarness(null,true);h.states[0]=[];h.states[1]='';h.states[2]=[];h.states[6]=true;h.states[8]=false;h.render();h.effects[0]();await new Promise(r=>setImmediate(r));h.render();h.effects[1]();assert.equal(storage.getItem('cp_sites'),'{broken');assert.equal(h.states[8],false);assert.match(h.states[7],/입력/);});
  await check('Excel export follows the table filter and keeps remarks',()=>{const h=appHarness(null);h.states[2]=[{...log,remarks:'특이 "기록"'},{...log,id:'b',building:'102동',date:'2026-09-01'}];let tree=h.render();find(tree,'RecordTable').props.onFiltersChange({...data.emptyLogFilters(),building:'101동'});tree=h.render();find(tree,'RecordTable').props.onExportExcel();assert(h.csv.includes('101동'));assert(!h.csv.includes('102동'));assert(h.csv.includes('특이 "기록"'));assert(h.csv.includes(' 콘크리트 타설·양생 일지</t>'));assert(/기간 \d\d\.\d\d\.\d\d\(.\) ~ \d\d\.\d\d\.\d\d\(.\) · 1건/.test(h.csv));assert(h.csv.includes('<f>SUBTOTAL(109,K4:K4)</f>'));find(tree,'RecordTable').props.onFiltersChange(data.emptyLogFilters());tree=h.render();find(tree,'RecordTable').props.onExportExcel();assert(h.csv.includes('102동'));});
  await check('Excel log columns line up like the screen: numbers right, 기상·레미콘사·살수 centered, 동·보양 left',()=>{
    const xlsx=load('lib/xlsx.ts',{},{TextEncoder}),exp=load('lib/log-export.ts',{'./xlsx':xlsx,'./strength':load('lib/strength.ts'),'./watering':load('lib/watering.ts')});
    const row={...log,min_temp:3,max_temp:15,weather:'맑음',remicon_company:'아주',strength:'21MPa',volume:348,curing_watering:'1일 2회 살수',curing_protection:'보양 없음',remarks:'메모'};
    const text=Buffer.from(xlsx.xlsxFile('타설일지',exp.LOG_COLUMNS,exp.logRows([row]),exp.logSheetOptions('현장',[row]))).toString('utf8');
    const styles=[...text.match(/<row r="4">(.*?)<\/row>/)[1].matchAll(/<c r="([A-Z]+)4" s="(\d+)"/g)].map(m=>m[1]+m[2]).join(' ');
    // 2 text left · 9 text center · 10 text right · 3 number right · 11 number center · 4 date
    assert.equal(styles,'A11 B4 C2 D9 E9 F3 G3 H9 I9 J10 K3 L9 M2 N2');
    for(const [s,h] of [[9,'center'],[10,'right'],[11,'center']])assert(text.split('<cellXfs')[1].split('<xf ')[s+1].includes(`horizontal="${h}"`),'style '+s);
  });
  await check('empty summary shows dashes without alert or success boxes',()=>{const h=uiHarness('components/SummaryCards.tsx','SummaryCards',{logs:[],site});const text=JSON.stringify(h.render());assert(!text.includes('확인 필요'));assert(!text.includes('경고 없음'));assert(text.includes('"-"'));});
  await check('automatic site codes avoid existing codes without changing them',()=>{const {nextSiteCode}=load('lib/site-code.ts');const existing=[{code:'a0001'},{code:' A0002 '},{code:'LEGACY'},{code:undefined}];const original=JSON.stringify(existing);assert.equal(nextSiteCode([]),'A0001');assert.equal(nextSiteCode(existing),'A0003');assert.equal(JSON.stringify(existing),original);assert.equal(nextSiteCode([{code:'A0001'},{code:'A0003'}]),'A0004');assert.equal(nextSiteCode([{code:'A9998'}]),'A9999');assert.equal(nextSiteCode([{code:'A9999'}]),'');assert.equal(nextSiteCode(Array.from({length:1000},(_,i)=>({code:`A${String(i+1).padStart(4,'0')}`}))),'A1001');});
  await check('site registration generates codes and reserves archived codes while preserving logs',async()=>{storage.entries.clear();const originalSite={...site,code:'A0001'};storage.setItem('cp_sites',JSON.stringify([originalSite]));storage.setItem('cp_logs',JSON.stringify([log]));const archived=load('lib/site-archive.ts').archiveSite(storage,{id:'archived-site',name:'보관 현장',code:'A0002'},[],'local');const archivedRaw=storage.getItem(archived.key);const h=appHarness(null,true);h.states[0]=[originalSite];await find(h.render(),'SiteModal').props.onAddSite('자동 등록 현장');assert.equal(h.states[0].find(s=>s.name==='자동 등록 현장').code,'A0003');same(h.states[0].find(s=>s.id===originalSite.id),originalSite);same(JSON.parse(storage.getItem('cp_logs')),[log]);await find(h.render(),'SiteModal').props.onAddSite('다음 현장');const added=h.states[0].find(s=>s.name==='다음 현장');assert.equal(added.code,'A0004');assert.equal(JSON.stringify(h.states[0].map(s=>s.name)),JSON.stringify(['검증 현장','다음 현장','자동 등록 현장']));assert.equal(storage.getItem(archived.key),archivedRaw);assert.equal(h.states[1],added.id);});
  await check('date sorting works both ways without rewriting stored categories',()=>{
    const rows=[{...log,id:'older',date:'2026-08-01',category:'49'},{...log,id:'newer',date:'2026-09-01',category:'49'}],before=JSON.stringify(rows);
    same(data.sortLogs(rows,{key:'date',direction:'desc'}).map(l=>l.id),['newer','older']);
    same(data.sortLogs(rows,{key:'date',direction:'asc'}).map(l=>l.id),['older','newer']);assert.equal(JSON.stringify(rows),before);
  });
  await check('numeric sorting handles strings zero negatives and missing values',()=>{
    const rows=[{...log,id:'ten',volume:'10',min_temp:10},{...log,id:'two',volume:'2',min_temp:2},{...log,id:'zero',volume:0,min_temp:0},{...log,id:'blank',volume:'',min_temp:null},{...log,id:'negative',volume:3,min_temp:-2}];
    same(data.sortLogs(rows,{key:'volume',direction:'asc'}).map(l=>l.id),['zero','two','negative','ten','blank']);
    same(data.sortLogs(rows,{key:'volume',direction:'desc'}).map(l=>l.id),['ten','negative','two','zero','blank']);
    same(data.sortLogs(rows,{key:'min_temp',direction:'asc'}).map(l=>l.id),['negative','zero','two','ten','blank']);
    same(data.sortLogs(rows,{key:'min_temp',direction:'desc'}).map(l=>l.id),['ten','two','zero','negative','blank']);
  });
  await check('text sorting uses natural numeric order and keeps equal rows stable',()=>{
    const rows=[{...log,id:'ten',building:'110동'},{...log,id:'two-a',building:'102동'},{...log,id:'one',building:'101동'},{...log,id:'two-b',building:'102동'}];
    same(data.sortLogs(rows,{key:'building',direction:'asc'}).map(l=>l.id),['one','two-a','two-b','ten']);
  });
  await check('sorting and filtering feed matching table print and sequential Excel output',()=>{
    const h=appHarness(null);const rows=[{...log,id:'ten',category:'49',volume:10},{...log,id:'two',category:'49',volume:2},{...log,id:'other',category:'1',building:'102동',volume:20}];h.states[2]=rows;const before=JSON.stringify(rows);
    let tree=h.render();find(tree,'RecordTable').props.onSortChange({key:'volume',direction:'asc'});tree=h.render();same(find(tree,'RecordTable').props.logs.map(l=>l.id),['two','ten','other']);
    find(tree,'RecordTable').props.onFiltersChange({...data.emptyLogFilters(),building:'101동'});tree=h.render();find(tree,'RecordTable').props.onExportExcel();
    same([...h.csv.matchAll(/<c r="A(\d+)" s="11"><v>(\d+)<\/v>/g)].map(m=>m[1]+':'+m[2]),['4:1','5:2']);assert(!h.csv.includes('102동'));
    find(tree,'RecordTable').props.onPrint();same(find(h.render(),'PrintView').props.logs.map(l=>l.id),['two','ten']);assert.equal(JSON.stringify(h.states[2]),before);
  });
  await check('display numbers ignore duplicate categories',()=>{
    const all=(node,type)=>!node||typeof node!=='object'?[]:Array.isArray(node)?node.flatMap(n=>all(n,type)):[...(node.type===type?[node]:[]),...all(node.props?.children,type)];
    const rows=[{...log,id:'a',category:'49'},{...log,id:'b',category:'49'}];
    const table=uiHarness('components/RecordTable.tsx','RecordTable',{logs:rows,site,filters:data.emptyLogFilters(),sort:data.defaultLogSort,onSortChange(){},onFiltersChange(){}}).render();
    const body=find(table,'tbody');same(all(body,'tr').map(row=>all(row,'td')[0].props.children),['자동',1,2]);
    const print=uiHarness('components/PrintView.tsx','PrintView',{logs:rows,sites:[site],currentSite:site,onBack(){}}).render();same(all(find(print,'tbody'),'tr').slice(0,3).map(row=>all(row,'td')[0].props.children),[1,2,'']);
  });
  await check('volume cell adds ready-mix trucks at 6 m3 each, rounding a part load up',()=>{
    const all=(node,type)=>!node||typeof node!=='object'?[]:Array.isArray(node)?node.flatMap(n=>all(n,type)):[...(node.type===type?[node]:[]),...all(node.props?.children,type)];
    const rows=[12,7,12.5,0,null].map((volume,i)=>({...log,id:'v'+i,volume}));
    const table=uiHarness('components/RecordTable.tsx','RecordTable',{logs:rows,site,filters:data.emptyLogFilters(),sort:data.defaultLogSort,onSortChange(){},onFiltersChange(){}}).render();
    // 물량 and (N대) are separate parts so the screen can line them up; an empty volume stays a plain dash.
    const txt=n=>n==null||n===false?'':typeof n!=='object'?String(n):Array.isArray(n)?n.map(txt).join(''):txt(n.props?.children);
    const parts=cell=>typeof cell.props.children==='string'?cell.props.children:cell.props.children.props.children.map(txt);
    same(all(find(table,'tbody'),'tr').slice(1).map(row=>parts(all(row,'td')[10])),[['12 m³','(2대)'],['7 m³','(2대)'],['12.5 m³','(3대)'],['0 m³',''],'-']);
    assert.equal(find(table,'table').props.style['--log-truck-digits'],1);
  });
  await check('an empty 살수 reads 없음 and empty 보양 reads 보양 없음 on screen, in print and in Excel, while print filler rows stay blank',()=>{
    const all=(node,type)=>!node||typeof node!=='object'?[]:Array.isArray(node)?node.flatMap(n=>all(n,type)):[...(node.type===type?[node]:[]),...all(node.props?.children,type)];
    const txt=n=>n==null||n===false?'':typeof n!=='object'?String(n):Array.isArray(n)?n.map(txt).join(''):txt(n.props?.children);
    const rows=[{...log,id:'c1',curing_watering:'',curing_protection:''},{...log,id:'c2',curing_watering:'1일 2회 살수',curing_protection:'비닐 보양'}];
    const table=uiHarness('components/RecordTable.tsx','RecordTable',{logs:rows,site,filters:data.emptyLogFilters(),sort:data.defaultLogSort,onSortChange(){},onFiltersChange(){}}).render();
    same(all(find(table,'tbody'),'tr').slice(1).map(row=>[txt(all(row,'td')[11]).trim(),txt(all(row,'td')[12]).trim()]),[['없음','보양 없음'],['1일 2회 살수','비닐 보양']]);
    const print=uiHarness('components/PrintView.tsx','PrintView',{logs:rows,sites:[site],currentSite:site,onBack(){}}).render();
    same(all(find(print,'tbody'),'tr').slice(0,3).map(row=>[txt(all(row,'td')[11]),txt(all(row,'td')[12])]),[['없음','보양 없음'],['1일 2회 살수','비닐 보양'],['','']]);
    const exp=load('lib/log-export.ts',{'./xlsx':load('lib/xlsx.ts',{},{TextEncoder}),'./strength':load('lib/strength.ts'),'./watering':load('lib/watering.ts')});
    same(exp.logRows(rows).map(r=>[r[11],r[12]]),[['없음','보양 없음'],['1일 2회 살수','비닐 보양']]);
    assert.equal(JSON.parse(JSON.stringify(rows))[0].curing_protection,'');
  });
  await check('an empty weather cell shows - like the other empty cells, and a set one keeps its icon',()=>{
    const all=(node,type)=>!node||typeof node!=='object'?[]:Array.isArray(node)?node.flatMap(n=>all(n,type)):[...(node.type===type?[node]:[]),...all(node.props?.children,type)];
    const rows=[{...log,id:'w1',weather:''},{...log,id:'w2',weather:'흐림'}];
    const table=uiHarness('components/RecordTable.tsx','RecordTable',{logs:rows,site,filters:data.emptyLogFilters(),sort:data.defaultLogSort,onSortChange(){},onFiltersChange(){}}).render();
    const cells=all(find(table,'tbody'),'tr').slice(1).map(row=>all(row,'td')[7].props.children);
    assert.equal(cells[0],'-');
    same(cells[1].props.children.map(c=>typeof c==='string'?c:c.type),['svg','흐림']);
    assert.equal(cells[1].props.children[0].props.children.props.href,'#log-icon-cloud');
  });
  // 타설일지 사진 was removed on 2026-11-06: the table has no photo column and deleting a log never touches the photo store.
  await check('the 타설일지 table has no photo column and each row ends with 관리',()=>{
    const all=(node,type)=>!node||typeof node!=='object'?[]:Array.isArray(node)?node.flatMap(n=>all(n,type)):[...(node.type===type?[node]:[]),...all(node.props?.children,type)];
    const h=uiHarness('components/RecordTable.tsx','RecordTable',{logs:[{...log,id:'p1'}],site,filters:data.emptyLogFilters(),sort:data.defaultLogSort,onSortChange(){},onFiltersChange(){}});
    const table=h.render();
    assert(!JSON.stringify(find(table,'thead')).includes('사진'));
    assert.equal(all(find(table,'colgroup'),'col').length,14);
    const display=all(find(table,'tbody'),'tr').filter(row=>String(row.props.className).includes('record-display-row'));
    for(const row of [all(find(table,'tbody'),'tr')[0],display[0]])assert.equal(all(row,'td').length,14);
  });
  await check('deleting a log does not read or change photos',async()=>{
    const h=appHarness(null,true,{'@/lib/site-photos-cloud':{photoArchive:()=>undefined,pendingArchive:async()=>null,archiveDelay:()=>null,listPhotos:async()=>{throw new Error('photos must not be read');},markPhotosDeleted:async()=>{throw new Error('photos must not be changed');}}});
    storage.entries.clear();storage.setItem('cp_sites',JSON.stringify([site]));storage.setItem('cp_logs',JSON.stringify([log]));
    await find(h.render(),'RecordTable').props.onDeleteLog(log.id);
    same(JSON.parse(storage.getItem('cp_logs')),[]);
  });
  await check('the record card shows count and volume only, without the logged temperature range',()=>{
    const show=(min,max)=>JSON.stringify(uiHarness('components/SummaryCards.tsx','SummaryCards',{logs:[{...log,min_temp:min,max_temp:max}],site}).render());
    const both=show(-1,36);assert(both.includes('조회된 타설/양생 기록'));assert(both.includes('타설물량 합계'));
    for(const gone of ['기록 온도','-1°C','36°C','기록 -1~36°','온도 미입력'])assert(!both.includes(gone),gone);
    assert(!show(null,null).includes('온도 미입력'));
  });
  await check('the weather card asks for an address, shows today and keeps the last values when a refresh fails',()=>{
    const text=(state,weatherArea)=>{const h=uiHarness('components/SummaryCards.tsx','SummaryCards',{logs:[log],site:{...site,weather_area:weatherArea}});if(state)h.states[0]=state;return JSON.stringify(h.render());};
    const banpo={code:'1165056000',label:'서울특별시 서초구 반포동',nx:60,ny:125};
    const none=text(null,null);assert(none.includes('현장 관리에서 현장 주소를 넣으면 표시됩니다.'));assert(none.includes('주소 미등록'));
    const unpicked=JSON.stringify(uiHarness('components/SummaryCards.tsx','SummaryCards',{logs:[log],site:{...site,address:'OO산업단지',weather_area:null}}).render());assert(unpicked.includes('⋯ › 주소 수정으로 기상 위치를 고르면 표시됩니다.'));assert(unpicked.includes('위치 선택 필요'));
    assert(text(null,banpo).includes('오늘 날씨를 불러오는 중입니다.'));
    const at=new Date(2026,10,5,14,30).getTime(),weather={date:'2026-11-05',temp:12.3,observedAt:'14:00',min:3,max:13,pop:60,rain:{hours:'15~17시',kind:'비',amount:'약 6mm'},popTomorrow:20,rainTomorrow:null};
    const shown=text({grid:'60,125',weather,at,error:''},banpo);
    for(const part of ['오늘 날씨 · 서초구 반포동','12.3°','3°','13°','(14:00 관측)','오늘 최저 / 최고 (예보)','현재 기온','예보 3~13°','기상특보 확인 중','오늘 강수확률','"60%"','today-weather-grid has-rain','today-weather-divider','today-weather-cell is-right','오늘 15~17시 비 예보 · 약\u00A06mm','"children":"약 6mm"','내일 강수확률','"20%"','강수 60%','비 15~17시','내일 강수 20%'])assert(shown.includes(part),part);
    assert(!shown.includes('내일 null'));const dry=text({grid:'60,125',weather:{...weather,pop:null,rain:null,popTomorrow:null},at,error:''},banpo);assert(!dry.includes('강수'));assert(!dry.includes('today-weather-divider'));assert(!dry.includes('has-rain'));
    assert(shown.includes('{"className":"summary-compact-alert is-advisory","children":"강수 60%"}'));assert(shown.includes('{"className":"text-slate-400","children":"내일 강수 20%"}'));assert(shown.includes('today-weather-pop summary-compact-alert is-advisory'));assert(shown.includes('today-weather-pop text-slate-100'));
    const noAmount=text({grid:'60,125',weather:{...weather,rain:{hours:'15~17시',kind:'비',amount:''}},at,error:''},banpo);assert(noAmount.includes('"오늘 15~17시 비 예보"'));assert(!noAmount.includes(' · "'));
    const edge=text({grid:'60,125',weather:{...weather,pop:59,popTomorrow:60},at,error:''},banpo);assert(edge.includes('{"className":"text-slate-400","children":"강수 59%"}'));assert(edge.includes('{"className":"summary-compact-alert is-advisory","children":"내일 강수 60%"}'));
    assert(!shown.includes('오늘 예보'));assert(!shown.includes('현재 12.3°'));
    assert(!shown.includes('30분마다'));
    const stale=text({grid:'60,125',weather,at,error:'기상청 하루 호출 한도를 넘었습니다.'},banpo);assert(stale.includes('14:30 값 · 새로 불러오지 못해 이전 값을 보여 줍니다. 기상청 하루 호출 한도를 넘었습니다.'));assert(stale.includes('12.3°'));assert(stale.includes('14:30 값'));
    assert(text({grid:'60,125',weather:null,at:0,error:'기상청 연결 키가 아직 설정되지 않았습니다.'},banpo).includes('기상청 연결 키가 아직 설정되지 않았습니다.'));
    // Values of another site's grid are not shown while the new site loads.
    assert(text({grid:'89,90',weather,at,error:''},banpo).includes('오늘 날씨를 불러오는 중입니다.'));
  });
  await check('the weather card puts the site\'s 기상특보 on one line where the refresh note was, and the phone card names the first 특보',()=>{
    const banpo={code:'1165056000',label:'서울특별시 서초구 반포동',nx:60,ny:125};
    const text=(alerts)=>{const h=uiHarness('components/SummaryCards.tsx','SummaryCards',{logs:[log],site:{...site,weather_area:banpo}});h.states[0]={grid:'60,125',weather:{date:'2026-11-05',temp:-3,observedAt:'14:00',min:-9,max:1},at:0,error:''};h.states[1]=alerts;return JSON.stringify(h.render());};
    const data={issuedAt:'07:00',warnings:[{kind:'한파',level:'경보',zones:['서울동남권']},{kind:'건조',level:'주의보',zones:['서울']}],previews:[{kind:'강풍',when:'11/6 새벽(00시~06시)',zones:['서울']}]};
    const shown=text({code:'1165056000',data,error:''});
    for(const part of ['한파경보','서울동남권','건조주의보','강풍 예비특보','11/6 새벽(00시~06시) · 서울','기상청 07:00 발표','한파경보 외 1','is-warning','is-advisory','is-preview'])assert(shown.includes(part),part);
    const quiet=text({code:'1165056000',data:{issuedAt:'07:00',warnings:[],previews:[]},error:''});assert(quiet.includes('기상특보 없음 · 기상청 07:00 발표 기준'));
    // The 특보 line is the third left-hand cell, level with the third 강수 line, not a separate line under the grid.
    assert(/today-weather-cell is-left","style":\{"--row":3\}[^]*?기상특보 없음/.test(quiet),'특보 in left row 3');
    assert(text({code:'1165056000',data,error:'기상청 서버가 응답하지 않습니다 (502).'}).includes('새로 불러오지 못해 이전 특보입니다'));
    assert(text({code:'1165056000',data:null,error:'기상청 연결 키가 아직 설정되지 않았습니다.'}).includes('기상청 연결 키가 아직 설정되지 않았습니다.'));
    // 특보 of another site's 위치 are not shown while the new site loads.
    assert(!text({code:'4113500000',data,error:''}).includes('한파경보'));
  });
  await check('site address and 기상 위치 save with the site in browser storage and DB, and an empty address clears both',async()=>{
    const banpo={code:'1165056000',label:'서울특별시 서초구 반포동',nx:60,ny:125};
    storage.entries.clear();storage.setItem('cp_sites',JSON.stringify([site]));storage.setItem('cp_logs',JSON.stringify([log]));
    const h=appHarness(null,true);
    await find(h.render(),'SiteModal').props.onSaveSiteAddress(site.id,'  서울 서초구 반포동 1-1 ',banpo);
    same(JSON.parse(storage.getItem('cp_sites')),[{...site,address:'서울 서초구 반포동 1-1',weather_area:banpo}]);same(h.states[0],[{...site,address:'서울 서초구 반포동 1-1',weather_area:banpo}]);
    await find(h.render(),'SiteModal').props.onSaveSiteAddress(site.id,'  ',banpo);
    same(JSON.parse(storage.getItem('cp_sites')),[{...site,address:'',weather_area:null}]);
    await find(h.render(),'SiteModal').props.onAddSite('주소 있는 현장','대구 수성구 범어동',null);
    const added=JSON.parse(storage.getItem('cp_sites')).find(s=>s.name==='주소 있는 현장');assert.equal(added.address,'대구 수성구 범어동');assert.equal(added.weather_area,null);
    same(JSON.parse(storage.getItem('cp_logs')),[log]);
    const failed=appHarness({data:null,error:{message:'column does not exist'}});
    await assert.rejects(find(failed.render(),'SiteModal').props.onSaveSiteAddress(site.id,'서울 서초구',banpo),/현장 주소 저장에 실패/);same(failed.states[0],[site]);
    const saved=appHarness({data:{id:site.id},error:null});await find(saved.render(),'SiteModal').props.onSaveSiteAddress(site.id,'서울 서초구 반포동',banpo);same(saved.states[0],[{...site,address:'서울 서초구 반포동',weather_area:banpo}]);
  });
  await check('a new site that sorts before the others does not block the next browser-storage save',async()=>{
    storage.entries.clear();storage.setItem('cp_sites',JSON.stringify([site]));storage.setItem('cp_logs',JSON.stringify([log]));
    const h=appHarness(null,true);
    await find(h.render(),'SiteModal').props.onAddSite('가나다 현장');
    assert.equal(h.states[0][0].name,'가나다 현장');assert.equal(JSON.parse(storage.getItem('cp_sites'))[0].name,'검증 현장');
    await find(h.render(),'SiteModal').props.onSaveSiteAddress(site.id,'대구 수성구',null);
    await find(h.render(),'SiteModal').props.onRenameSite(site.id,'검증 현장 2');
    same(JSON.parse(storage.getItem('cp_sites')).find(s=>s.id===site.id),{...site,name:'검증 현장 2',address:'대구 수성구',weather_area:null});
    // A real change made elsewhere is still caught.
    storage.setItem('cp_sites',JSON.stringify([...JSON.parse(storage.getItem('cp_sites')),{id:'other',name:'다른 화면 현장'}]));
    await assert.rejects(find(h.render(),'SiteModal').props.onSaveSiteAddress(site.id,'서울',null),/다른 화면에서 현장 또는 일지를 변경/);
  });
  await check('custom member names cannot collide with Object prototype in summary counts',()=>{
    const tree=uiHarness('components/SummaryCards.tsx','SummaryCards',{logs:[{...log,id:'a',member_type:'constructor'},{...log,id:'b',member_type:'constructor'}],site}).render();
    const all=(n,type)=>!n||typeof n!=='object'?[]:Array.isArray(n)?n.flatMap(x=>all(x,type)):[...(n.type===type?[n]:[]),...all(n.props?.children,type)];
    assert(all(tree,'strong').some(n=>n.props.children===2));
  });
  await check('phone log sheet blocks missing fields, normalizes on save and keeps basics for the next entry',async()=>{
    const all=(n,type)=>!n||typeof n!=='object'?[]:Array.isArray(n)?n.flatMap(x=>all(x,type)):[...(n.type===type?[n]:[]),...all(n.props?.children,type)];
    const added=[];const h=uiHarness('components/MobileLogSheet.tsx','MobileLogSheet',{log:null,logs:[log],site,onAdd:async d=>{added.push(d);},onUpdate:async()=>{throw new Error('no update');},onDelete(){},onClose(){}});
    const byId=(id)=>all(h.render(),'input').find(n=>n.props.id===id);
    const submit=()=>all(h.render(),'form')[0].props.onSubmit({preventDefault(){}});
    await submit();assert.equal(added.length,0);assert(JSON.stringify(h.render()).includes('동(구역)을 입력해주세요.'));
    byId('mobile-log-building').props.onChange({target:{value:'102동'}});byId('mobile-log-floor').props.onChange({target:{value:'3층'}});
    byId('mobile-log-strength').props.onChange({target:{value:'30'}});byId('mobile-log-volume').props.onChange({target:{value:'12.5'}});
    byId('mobile-log-min').props.onChange({target:{value:'-3'}});byId('mobile-log-remicon_company').props.onChange({target:{value:'아주'}});
    const next=all(h.render(),'button').find(n=>n.props.children==='이어서 입력');next.props.onClick();await new Promise(r=>setImmediate(r));
    assert.equal(added.length,1);const saved=added[0];
    assert.equal(saved.strength,'30MPa');assert.equal(saved.volume,12.5);assert.equal(saved.min_temp,-3);assert.equal(saved.max_temp,null);assert.equal(saved.site_id,site.id);assert.equal(saved.member_type,'슬라브');
    assert.equal(byId('mobile-log-building').props.value,'102동');assert.equal(byId('mobile-log-remicon_company').props.value,'아주');
    assert.equal(byId('mobile-log-strength').props.value,'');assert.equal(byId('mobile-log-volume').props.value,'');assert.equal(byId('mobile-log-min').props.value,'-3');
  });
  await check('phone log sheet edits the chosen log and rejects a non-numeric volume',async()=>{
    const all=(n,type)=>!n||typeof n!=='object'?[]:Array.isArray(n)?n.flatMap(x=>all(x,type)):[...(n.type===type?[n]:[]),...all(n.props?.children,type)];
    const updates=[];const h=uiHarness('components/MobileLogSheet.tsx','MobileLogSheet',{log,logs:[log],site,onAdd:async()=>{throw new Error('no add');},onUpdate:async(id,d)=>{updates.push([id,d]);},onDelete(){},onClose(){}});
    const byId=(id)=>all(h.render(),'input').find(n=>n.props.id===id);
    const submit=()=>all(h.render(),'form')[0].props.onSubmit({preventDefault(){}});
    assert(JSON.stringify(h.render()).includes('일지 수정'));
    await submit();assert.equal(updates.length,0);
    byId('mobile-log-volume').props.onChange({target:{value:'12a'}});await submit();assert.equal(updates.length,0);assert(JSON.stringify(h.render()).includes('타설물량은 숫자로 입력해주세요.'));
    byId('mobile-log-volume').props.onChange({target:{value:'20'}});byId('mobile-log-floor').props.onChange({target:{value:'2층'}});await submit();
    assert.equal(updates.length,1);assert.equal(updates[0][0],log.id);assert.equal(updates[0][1].floor,'2층');assert.equal(updates[0][1].volume,20);assert.equal(updates[0][1].building,'101동');
  });
  await check('stage 수정 renames inside its own list row and Esc cancels',async()=>{
    const all=(node,pred)=>!node||typeof node!=='object'?[]:Array.isArray(node)?node.flatMap(n=>all(n,pred)):[...(pred(node)?[node]:[]),...all(node.props?.children,pred)];
    const one=(tree,pred)=>all(tree,pred)[0];
    const progressModel=load('lib/pouring-progress.ts'),doc={version:1,buildings:[{id:'b1',name:'101동',stages:progressModel.presetStages(3,1),records:{}}]};
    let saved=null;const props={document:doc,buildingId:'b1',stageId:'f2',disabled:false,adding:false,onAdding(){},onClose(){},onSelect(next,bid,sid){props.document=next;props.stageId=sid;},commit:async next=>{saved=next;return true;},canUndo:false,onUndo:async()=>{}};
    const h=uiHarness('components/ProgressStructure.tsx','ProgressStructure',props);
    one(h.render(),n=>n.props?.['aria-label']==='2F 수정').props.onClick();
    let tree=h.render();
    assert(!one(tree,n=>n.props?.className==='structure-form'));
    const row=one(tree,n=>n.props?.className==='structure-stage-row'&&n.props['aria-current']===true);
    const form=one(row,n=>n.type==='form');assert.equal(form.props.className,'structure-stage-edit');
    one(form,n=>n.type==='input').props.onChange({target:{value:'기준층'}});
    tree=h.render();await one(tree,n=>n.props?.className==='structure-stage-edit').props.onSubmit({preventDefault(){}});
    assert.equal(saved.buildings[0].stages.find(s=>s.id==='f2').name,'기준층');
    assert(!one(h.render(),n=>n.props?.className==='structure-stage-edit'));
    one(h.render(),n=>n.props?.['aria-label']==='3F 수정').props.onClick();saved=null;
    one(h.render(),n=>n.props?.className==='structure-stage-edit').props.onKeyDown({key:'Escape',preventDefault(){},nativeEvent:{isComposing:false}});
    assert(!one(h.render(),n=>n.props?.className==='structure-stage-edit'));assert.equal(saved,null);
    // Conflict state shows reload guidance instead of blaming network connection, and redundant structure-selected label is gone.
    const staleTree=JSON.stringify(uiHarness('components/ProgressStructure.tsx','ProgressStructure',{...props,disabled:true,stale:true}).render());
    assert(staleTree.includes('새로 불러오기'));assert(!staleTree.includes('연결 상태'));assert(!staleTree.includes('structure-selected'));
    // Add building/stage passes a rebase callback and selects the resolved stageId; rename/delete pass undefined.
    const base2={version:1,buildings:[{id:'b1',name:'101동',stages:progressModel.presetStages(3,1),records:{}},{id:'b2',name:'102동',stages:progressModel.presetStages(3,1),records:{}}]};
    const structureMod=load('lib/progress-structure.ts');
    const seen=[];let pickedStage='';
    const addProps={document:base2,buildingId:'b1',stageId:'f2',disabled:false,adding:false,onAdding(){},onClose(){},onSelect(_doc,_bid,sid){pickedStage=sid||'';},commit:async(next,rebase)=>{seen.push(typeof rebase);if(rebase){const latest=structureMod.changeStage(base2,'b2','add','shared-f4','4F','f3');const merged=rebase(base2,latest);assert.ok(merged);return merged;}return next;},canUndo:false,onUndo:async()=>{}};
    const addH=uiHarness('components/ProgressStructure.tsx','ProgressStructure',addProps);
    one(addH.render(),n=>n.type==='button'&&n.props.children==='+ 층 추가').props.onClick();
    one(addH.render(),n=>n.props?.['aria-label']==='층·단계 이름').props.onChange({target:{value:'4F'}});
    await one(addH.render(),n=>n.props?.className==='structure-form').props.onSubmit({preventDefault(){}});
    assert.equal(seen[0],'function');assert.equal(pickedStage,'shared-f4');
    // Delete building does not pass a rebase callback.
    one(addH.render(),n=>n.type==='button'&&n.props.children==='동 삭제').props.onClick();
    const delModal=one(addH.render(),n=>n.type==='Modal');
    await one(delModal,n=>n.type==='button'&&n.props.children==='삭제').props.onClick();
    assert.equal(seen[1],'undefined');
  });
  await check('site rename saves the trimmed name, keeps the id and rejects failures and duplicates',async()=>{
    const ok=appHarness({data:{id:site.id},error:null});await find(ok.render(),'SiteModal').props.onRenameSite(site.id,'  새 현장명 ');
    assert.equal(JSON.stringify(ok.states[0]),JSON.stringify([{...site,name:'새 현장명'}]));
    const failed=appHarness({data:null,error:{message:'offline'}});
    await assert.rejects(find(failed.render(),'SiteModal').props.onRenameSite(site.id,'다른 이름'),/현장명 변경에 실패/);assert.deepEqual(failed.states[0],[site]);
    const dup=appHarness({data:{id:site.id},error:null});dup.states[0]=[site,{id:'site-b',name:'다른 현장'}];
    await assert.rejects(find(dup.render(),'SiteModal').props.onRenameSite(site.id,' 다른  현장 '),/같은 이름/);assert.equal(dup.states[0][0].name,site.name);
  });
  await check('site list 수정 edits the name in its own row and Esc cancels',async()=>{
    const all=(node,pred)=>!node||typeof node!=='object'?[]:Array.isArray(node)?node.flatMap(n=>all(n,pred)):[...(pred(node)?[node]:[]),...all(node.props?.children,pred)];
    const one=(tree,pred)=>all(tree,pred)[0];const renamed=[];const item=(tree,label)=>{const a=all(tree,n=>Array.isArray(n.props?.actions)).flatMap(n=>n.props.actions).find(x=>x[0]===label);return a&&{props:{onClick:a[2]}};};
    const props={isOpen:true,onClose(){},sites:[site],selectedSiteId:site.id,onSelectSite(){},onAddSite:async()=>{},onRenameSite:async(id,name)=>{renamed.push([id,name]);},onDeleteSite:async()=>{},archives:[],archiveError:'',canRestore:true,onRestoreSite:async()=>{}};
    const h=uiHarness('components/SiteModal.tsx','SiteModal',props);
    item(h.render(),site.name+' 현장명 수정').props.onClick();
    let form=one(h.render(),n=>n.type==='form'&&String(n.props.className).includes('site-rename-row'));assert(form);
    one(form,n=>n.type==='input').props.onChange({target:{value:'바뀐 현장'}});
    form=one(h.render(),n=>n.type==='form'&&String(n.props.className).includes('site-rename-row'));
    form.props.onSubmit({preventDefault(){}});await new Promise(r=>setImmediate(r));
    assert.deepEqual(renamed,[[site.id,'바뀐 현장']]);assert(!one(h.render(),n=>n.type==='form'&&String(n.props.className).includes('site-rename-row')));
    item(h.render(),site.name+' 현장명 수정').props.onClick();
    let stopped=false;one(h.render(),n=>n.type==='form'&&String(n.props.className).includes('site-rename-row')).props.onKeyDown({key:'Escape',preventDefault(){},stopPropagation(){stopped=true;},nativeEvent:{isComposing:false}});
    assert(stopped);assert(!one(h.render(),n=>n.type==='form'&&String(n.props.className).includes('site-rename-row')));assert.equal(renamed.length,1);
  });
  await check('a site row keeps 선택 on the row and puts 현장명 수정, 주소 and 종료 처리 behind ⋯',()=>{
    const all=(node,pred)=>!node||typeof node!=='object'?[]:Array.isArray(node)?node.flatMap(n=>all(n,pred)):[...(pred(node)?[node]:[]),...all(node.props?.children,pred)];
    const other={id:'site-b',name:'다른 현장',address:'대구 수성구'},picked=[];let closed=0;
    const props={isOpen:true,onClose(){closed++;},sites:[site,other],selectedSiteId:site.id,onSelectSite(id){picked.push(id);},onAddSite:async()=>{},onRenameSite:async()=>{},onSaveSiteAddress:async()=>{},onDeleteSite:async()=>{},onSetSiteStatus:async()=>{},archives:[],archiveError:'',canRestore:true,onRestoreSite:async()=>{}};
    const h=uiHarness('components/SiteModal.tsx','SiteModal',props),tree=h.render();
    const menus=all(tree,n=>Array.isArray(n.props?.actions));assert.equal(menus.length,2);
    same(menus.map(n=>n.props.actions.map(a=>a[1])),[['현장명 수정','주소 입력','종료 처리'],['현장명 수정','주소 수정','종료 처리']]);
    same(menus[1].props.actions.map(a=>a[0]),['다른 현장 현장명 수정','다른 현장 주소 수정','다른 현장 종료 처리']);
    assert(JSON.stringify(tree).includes('현재 현장'));assert(!all(tree,n=>n.props?.['aria-label']===site.name+' 선택').length);
    all(tree,n=>n.props?.['aria-label']==='다른 현장 선택')[0].props.onClick();same(picked,['site-b']);assert.equal(closed,1);
    menus[1].props.actions[1][2]();assert(all(h.render(),n=>n.type==='form'&&String(n.props.className).includes('site-address-row')).length===1);
  });
  await check('log floors save as B2F and 21F while other floor text is kept',async()=>{
    const {normalizeFloor,normalizePhotoFloor,normalizePhotoBuilding}=load('lib/floor.ts');
    for(const [input,expected] of [['101','101동'],[' 101 ','101동'],['101동','101동'],['a동','A동'],['A구역','A구역'],['101,102','101,102'],['1공구','1공구'],['','']])assert.equal(normalizePhotoBuilding(input),expected);
    for(const [input,expected] of [['35','35F'],[' 35 ','35F'],['6층','6F'],['3F','3F'],['3f','3F'],['b2','B2F'],['B2F','B2F'],['지하 1층','B1F'],['PH2','PH2'],['옥상','옥상'],['1~3층','1~3F'],['','']])assert.equal(normalizePhotoFloor(input),expected);
    for(const [input,expected] of [['지하 2층','B2F'],['지하2층','B2F'],['지하1F','B1F'],['B2층','B2F'],['21층','21F'],['21 층','21F'],['19층(옥상 파라펫)','19F(옥상 파라펫)'],['1~3층','1~3F'],['B1층~1F층','B1F~1F'],['3층, 5층','3F, 5F'],['PH2','PH2'],['옥상','옥상'],['B1F','B1F'],['15','15'],['','']])assert.equal(normalizeFloor(input),expected);
    const h=appHarness(null,true);storage.entries.clear();storage.setItem('cp_sites',JSON.stringify([site]));storage.setItem('cp_logs',JSON.stringify([log]));
    await find(h.render(),'RecordTable').props.onQuickAddLog({...data.newLog(site.id,'2'),date:'2026-08-02',building:'101동',floor:'지하 2층',member_type:'슬라브'});
    assert.equal(JSON.parse(storage.getItem('cp_logs')).find(l=>l.id!==log.id).floor,'B2F');
  });
  await check('site status is 진행 or 종료 with a 종료일 only while closed',()=>{
    data.validateSites([site,{id:'b',name:'진행',status:'active',closed_at:null},{id:'c',name:'종료',status:'closed',closed_at:'2026-10-15'}]);
    for(const bad of [{status:'closed'},{status:'closed',closed_at:'2026-13-01'},{status:'active',closed_at:'2026-10-15'},{status:'paused'}])assert.throws(()=>data.validateSites([{id:'x',name:'x',...bad}]),/진행·종료/);
    const archive=load('lib/site-archive.ts'),sites=[site,{id:'c',name:'종료 현장',status:'closed',closed_at:'2026-10-15'}];
    same(archive.pickerSites(sites,site.id).map(s=>s.id),[site.id]);same(archive.pickerSites(sites,'c').map(s=>s.id),[site.id,'c']);
  });
  await check('closing a site keeps its logs, hides it from the picker and makes it read-only until 다시 진행',async()=>{
    const other={id:'site-b',name:'다른 현장'};
    const h=appHarness(null,true);storage.entries.clear();storage.setItem('cp_sites',JSON.stringify([site,other]));storage.setItem('cp_logs',JSON.stringify([log]));h.states[0]=[site,other];
    await find(h.render(),'SiteModal').props.onSetSiteStatus(site.id,'2026-10-15');
    const stored=JSON.parse(storage.getItem('cp_sites')).find(s=>s.id===site.id);assert.equal(stored.status,'closed');assert.equal(stored.closed_at,'2026-10-15');
    same(JSON.parse(storage.getItem('cp_logs')),[log]);assert.equal(h.states[1],other.id);
    same(find(h.render(),'Header').props.sites.map(s=>s.id),[other.id]);
    h.states[1]=site.id;let tree=h.render();
    same(find(tree,'Header').props.sites.map(s=>s.id),[other.id,site.id]);assert.equal(find(tree,'RecordTable').props.readOnly,true);assert.equal(find(tree,'RecordTable').props.blocked,false);
    await assert.rejects(find(tree,'RecordTable').props.onQuickAddLog({...data.newLog(site.id,'2'),date:'2026-08-02',building:'101동',floor:'2F'}),/읽기 전용/);
    same(JSON.parse(storage.getItem('cp_logs')),[log]);
    await assert.rejects(find(tree,'SiteModal').props.onSetSiteStatus(site.id,'2026-13-40'),/종료일/);
    await find(tree,'SiteModal').props.onSetSiteStatus(site.id,null);
    const reopened=JSON.parse(storage.getItem('cp_sites')).find(s=>s.id===site.id);assert.equal(reopened.status,'active');assert.equal(reopened.closed_at,null);
    assert.equal(find(h.render(),'RecordTable').props.readOnly,false);
  });
  await check('현장 관리 tabs split 진행 and 종료, and 종료 처리 sends the chosen date',async()=>{
    const all=(node,pred)=>!node||typeof node!=='object'?[]:Array.isArray(node)?node.flatMap(n=>all(n,pred)):[...(pred(node)?[node]:[]),...all(node.props?.children,pred)];
    const item=(tree,label)=>{const a=all(tree,n=>Array.isArray(n.props?.actions)).flatMap(n=>n.props.actions).find(x=>x[0]===label);return a&&{props:{onClick:a[2]}};};
    const one=(tree,pred)=>all(tree,pred)[0],closedSite={id:'c',name:'종료 현장',status:'closed',closed_at:'2026-10-15'},calls=[];
    const props={isOpen:true,onClose(){},sites:[site,closedSite],selectedSiteId:site.id,onSelectSite(){},onAddSite:async()=>{},onRenameSite:async()=>{},onDeleteSite:async()=>{},onSetSiteStatus:async(id,date)=>{calls.push([id,date]);},archives:[],archiveError:'',canRestore:true,onRestoreSite:async()=>{}};
    const h=uiHarness('components/SiteModal.tsx','SiteModal',props);
    const label=n=>n.props?.['aria-label']||'';
    let tree=h.render();assert(item(tree,site.name+' 종료 처리'));assert(!one(tree,n=>label(n)===closedSite.name+' 다시 진행'));
    item(tree,site.name+' 종료 처리').props.onClick();
    const form=one(h.render(),n=>n.type==='form'&&String(n.props.className).includes('site-close-row'));assert(form);
    one(form,n=>n.type==='ShortDateInput').props.onChange('2026-10-20');
    one(h.render(),n=>n.type==='form'&&String(n.props.className).includes('site-close-row')).props.onSubmit({preventDefault(){}});await new Promise(r=>setImmediate(r));
    same(calls,[[site.id,'2026-10-20']]);
    one(h.render(),n=>n.props?.role==='tab'&&[].concat(n.props.children).includes('종료')).props.onClick();
    tree=h.render();assert(one(tree,n=>label(n)===closedSite.name+' 다시 진행'));assert(one(tree,n=>label(n)===closedSite.name+' 보기 (읽기 전용)'));assert(!item(tree,site.name+' 종료 처리'));
    one(tree,n=>label(n)===closedSite.name+' 다시 진행').props.onClick();await new Promise(r=>setImmediate(r));
    same(calls[1],['c',null]);
  });
  await check('popups put the action left and 취소 or the second choice right',()=>{
    const all=(node,pred)=>!node||typeof node!=='object'?[]:Array.isArray(node)?node.flatMap(n=>all(n,pred)):[...(pred(node)?[node]:[]),...all(node.props?.children,pred)];
    const text=node=>typeof node==='string'?node:!node||typeof node!=='object'?'':Array.isArray(node)?node.map(text).join(''):text(node.props?.children);
    for(const [entry,expected] of [[null,['저장','이어서 입력']],[log,['저장','취소']]]){
      const sheet=uiHarness('components/MobileLogSheet.tsx','MobileLogSheet',{log:entry,logs:[log],site,onAdd:async()=>{},onUpdate:async()=>{},onDelete(){},onClose(){}});
      same(all(all(sheet.render(),n=>n.type==='footer')[0],n=>n.type==='button').map(text),expected);
    }
    const progressModel=load('lib/pouring-progress.ts'),doc={version:1,buildings:[{id:'b1',name:'101동',stages:progressModel.presetStages(3,1),records:{}},{id:'b2',name:'102동',stages:progressModel.presetStages(3,1),records:{}}]};
    const h=uiHarness('components/ProgressStructure.tsx','ProgressStructure',{document:doc,buildingId:'b1',stageId:'f2',disabled:false,adding:false,onAdding(){},onClose(){},onSelect(){},commit:async()=>true,canUndo:false,onUndo:async()=>{}});
    all(h.render(),n=>n.type==='button'&&text(n)==='동 삭제')[0].props.onClick();
    const modal=all(h.render(),n=>n.type==='Modal')[0];
    same(all(modal,n=>n.type==='button').map(text),['삭제','취소']);
  });
  await check('a 동 이동 button tells the page which building was picked so 동·층 관리 can follow, and supports drag and Alt+Arrow reorder',()=>{
    const all=(n,type)=>!n||typeof n!=='object'?[]:Array.isArray(n)?n.flatMap(x=>all(x,type)):[...(n.type===type?[n]:[]),...all(n.props?.children,type)];
    const picked=[],reordered=[];
    const h=uiHarness('components/ProgressBuildingNav.tsx','ProgressBuildingNav',{wrapRef:{current:null},buildings:[{id:'b1',label:'101동',summary:''},{id:'b2',label:'102동',summary:''},{id:'b3',label:'103동',summary:''}],canReorder:true,onPick:id=>picked.push(id),onReorder:(id,to)=>reordered.push([id,to])});
    // Row renders whenever there are 2+ buildings (even without overflow), while scrollbar waits for overflow.
    let tree=h.render();
    assert.equal(all(tree,'button').length,3);
    assert(!JSON.stringify(tree).includes('progress-building-scroll'));
    h.states[0]={...h.states[0],overflow:true};
    tree=h.render();
    assert(JSON.stringify(tree).includes('progress-building-scroll'));
    const btn2=all(tree,'button').find(b=>b.props['data-building-id']==='b2');
    btn2.props.onClick();
    same(picked,['b2']);
    // Alt+ArrowLeft / Alt+ArrowRight reorders within bounds.
    let prevented=0;
    btn2.props.onKeyDown({altKey:true,key:'ArrowLeft',preventDefault(){prevented++;}});
    same(reordered,[['b2',0]]);assert.equal(prevented,1);
    all(tree,'button').find(b=>b.props['data-building-id']==='b1').props.onKeyDown({altKey:true,key:'ArrowLeft',preventDefault(){prevented++;}});
    assert.equal(reordered.length,1);
    // Pointer drag reorders from layout midpoints; dropping in place is a no-op.
    const chipsDiv=all(tree,'div').find(d=>d.props?.className==='progress-building-chips');
    const chipRects=[{offsetLeft:0,offsetWidth:80,getBoundingClientRect:()=>({left:0,right:80,top:10,height:24})},{offsetLeft:86,offsetWidth:80,getBoundingClientRect:()=>({left:86,right:166,top:10,height:24})},{offsetLeft:172,offsetWidth:80,getBoundingClientRect:()=>({left:172,right:252,top:10,height:24})}];
    chipsDiv.props.ref.current={scrollLeft:0,clientLeft:0,scrollWidth:260,clientWidth:260,getBoundingClientRect:()=>({left:0,right:260,width:260}),querySelectorAll:()=>chipRects,setAttribute(){},removeAttribute(){},style:{setProperty(){},removeProperty(){}}};
    const btn3=all(tree,'button').find(b=>b.props['data-building-id']==='b3');
    const fakeBtn={setPointerCapture(){},hasPointerCapture:()=>false};
    btn3.props.onPointerDown({button:0,pointerId:1,pointerType:'mouse',clientX:210,target:{closest:()=>null},currentTarget:fakeBtn});
    btn3.props.onPointerMove({pointerId:1,clientX:20});
    btn3.props.onPointerUp({pointerId:1});
    same(reordered,[['b2',0],['b3',0]]);
    // Dropping back into own slot does not fire onReorder.
    btn3.props.onPointerDown({button:0,pointerId:2,pointerType:'mouse',clientX:210,target:{closest:()=>null},currentTarget:fakeBtn});
    btn3.props.onPointerMove({pointerId:2,clientX:200});
    btn3.props.onPointerUp({pointerId:2});
    assert.equal(reordered.length,2);
    // Split drag threshold: 5px on label stays a click (<8px), while 5px on grip activates drag (>=3px) and shows hint.
    btn3.props.onPointerDown({button:0,pointerId:3,pointerType:'mouse',clientX:210,target:{closest:()=>null},currentTarget:fakeBtn});
    btn3.props.onPointerMove({pointerId:3,clientX:205});
    assert(!JSON.stringify(h.render()).includes('놓으면 순서 저장'));
    btn3.props.onPointerUp({pointerId:3});
    btn3.props.onPointerDown({button:0,pointerId:4,pointerType:'mouse',clientX:210,target:{closest:s=>s==='.progress-building-grip'?{}:null},currentTarget:fakeBtn});
    btn3.props.onPointerMove({pointerId:4,clientX:205});
    assert(JSON.stringify(h.render()).includes('놓으면 순서 저장 · Esc 취소'));
    btn3.props.onPointerCancel({pointerId:4});
  });
  await check('ProgressFloatingHeader skips column layout reads during vertical scroll unless visibility flips or table resizes',()=>{
    let cursor=0,refCursor=0,effects=[];const states=[],refs=[],winListeners=new Map(),resizeCallbacks=[];
    const react={
      Fragment:'Fragment',
      useState(init){const i=cursor++;if(!(i in states))states[i]=typeof init==='function'?init():init;return [states[i],v=>{states[i]=typeof v==='function'?v(states[i]):v;}];},
      useEffect(fn){effects.push(fn);},
      useRef(v){return refs[refCursor++] ||= {current:v};},
    };
    react.default=react;
    const jsx=(type,props)=>({type,props});
    class FakeResizeObserver{constructor(cb){this.cb=cb;resizeCallbacks.push(cb);}observe(){}disconnect(){}}
    const {ProgressFloatingHeader}=load('components/ProgressBuildingNav.tsx',{react,'react/jsx-runtime':{jsx,jsxs:jsx,Fragment:'Fragment'}},{
      ResizeObserver:FakeResizeObserver,
      requestAnimationFrame:fn=>{fn();return 0;},
      cancelAnimationFrame(){},
      document:{documentElement:{style:{setProperty(){}}}},
      window:{
        addEventListener(type,fn){winListeners.set(type,fn);},
        removeEventListener(type,fn){if(winListeners.get(type)===fn)winListeners.delete(type);},
      },
    });
    let headBottom=200,colWidth=60,widthReads=0;
    const makeLeaf=()=>({get offsetWidth(){widthReads++;return colWidth;}});
    const leaves=[makeLeaf(),makeLeaf(),makeLeaf(),makeLeaf()];
    const groups=[{offsetHeight:36}];
    const head={
      isConnected:true,
      getBoundingClientRect:()=>({bottom:headBottom}),
      querySelectorAll:sel=>sel.includes('first-child')?groups:leaves,
    };
    const table={offsetWidth:240};
    const wrap={
      clientWidth:400,
      scrollLeft:0,
      getBoundingClientRect:()=>({left:20}),
      querySelector:sel=>sel==='thead'?head:sel==='table'?table:null,
      addEventListener(){},
      removeEventListener(){},
    };
    const anchor={getBoundingClientRect:()=>({top:100,left:20})};
    const render=()=>{cursor=0;refCursor=0;effects=[];return ProgressFloatingHeader({wrapRef:{current:wrap},buildings:[{id:'b1',label:'101동',summary:'1/5단계 완료'}]});};
    let tree=render();
    tree.props.ref.current=anchor;
    effects.forEach(fn=>fn());
    assert.equal(widthReads,4,'initial mount reads leaf widths once');
    assert(!JSON.stringify(render()).includes('progress-float-header'));
    const onScroll=winListeners.get('scroll');
    assert.equal(typeof onScroll,'function');
    for(const y of [180,150,120,105]){headBottom=y;onScroll();}
    assert.equal(widthReads,4,'vertical scroll before threshold does not re-read column widths');
    headBottom=80;onScroll();
    assert.equal(widthReads,8,'crossing into sticky visibility refreshes geometry once');
    tree=render();
    assert(JSON.stringify(tree).includes('progress-float-header'));
    assert(JSON.stringify(tree).includes('60px 60px 60px 60px'));
    for(const y of [40,0,-60,-140,-220]){headBottom=y;onScroll();}
    assert.equal(widthReads,8,'vertical scroll while floating header is shown skips column width reads');
    headBottom=150;onScroll();
    assert.equal(widthReads,8,'hiding floating header does not re-read column widths');
    assert(!JSON.stringify(render()).includes('progress-float-header'));
    headBottom=70;colWidth=72;resizeCallbacks[0]();
    assert.equal(widthReads,12,'ResizeObserver refreshes column widths');
    const resizedTree=JSON.stringify(render());
    assert(resizedTree.includes('72px 72px 72px 72px'));
    assert(resizedTree.includes('min(100%, 240px)'),'floating header width tracks container via CSS min(100%, tableWidth)');
  });
  await check('ProgressBuildingNav useFrame resets pending frame id on cleanup so resize listeners never stall',()=>{
    let cursor=0,refCursor=0,effects=[],cleanups=[];const states=[],refs=[];
    const react={
      Fragment:'Fragment',
      useState(init){const i=cursor++;if(!(i in states))states[i]=typeof init==='function'?init():init;return [states[i],v=>{states[i]=typeof v==='function'?v(states[i]):v;}];},
      useEffect(fn){effects.push(fn);},
      useRef(v){return refs[refCursor++] ||= {current:v};},
    };
    react.default=react;
    const jsx=(type,props)=>({type,props});
    let nextRafId=1,rafQueue=[],cancelled=[];
    class FakeResizeObserver{constructor(cb){this.cb=cb;}observe(){}disconnect(){}}
    const {ProgressFloatingHeader}=load('components/ProgressBuildingNav.tsx',{react,'react/jsx-runtime':{jsx,jsxs:jsx,Fragment:'Fragment'}},{
      ResizeObserver:FakeResizeObserver,
      requestAnimationFrame:fn=>{const id=nextRafId++;rafQueue.push({id,fn});return id;},
      cancelAnimationFrame:id=>{cancelled.push(id);rafQueue=rafQueue.filter(item=>item.id!==id);},
      document:{documentElement:{style:{setProperty(){}}}},
      window:{addEventListener(){},removeEventListener(){}},
    });
    const leaves=[{offsetWidth:60},{offsetWidth:60},{offsetWidth:60},{offsetWidth:60}];
    const head={isConnected:true,getBoundingClientRect:()=>({bottom:50}),querySelectorAll:sel=>sel.includes('first-child')?[{offsetHeight:36}]:leaves};
    const wrap={clientWidth:400,scrollLeft:0,getBoundingClientRect:()=>({left:0}),querySelector:sel=>sel==='thead'?head:sel==='table'?{offsetWidth:240}:null,addEventListener(){},removeEventListener(){}};
    const anchor={getBoundingClientRect:()=>({top:100,left:0})};
    const render=()=>{cursor=0;refCursor=0;effects=[];return ProgressFloatingHeader({wrapRef:{current:wrap},buildings:[{id:'b1',label:'101동',summary:''}]});};
    const tree=render();tree.props.ref.current=anchor;
    effects.forEach(fn=>{const c=fn();if(typeof c==='function')cleanups.push(c);});
    assert(rafQueue.length>0,'initial mount queues rAF');
    cleanups.forEach(fn=>fn());
    assert(cancelled.length>0,'cleanup cancels queued rAF');
    const queuedBefore=rafQueue.length;
    effects.forEach(fn=>fn());
    assert(rafQueue.length>queuedBefore,'rAF can be queued again after cleanup resets frame id');
    rafQueue.splice(0).forEach(item=>item.fn());
    assert(JSON.stringify(render()).includes('progress-float-header'));
  });
  await check('a mouse wheel notch glides when reduced motion is set, and touchpads, edges and normal settings are left alone',()=>{
    const run=(reduce)=>{
      let frames=[],now=0;
      const box={scrollTop:0,scrollHeight:1000,clientHeight:400,listener:null,addEventListener(type,fn,opts){assert.equal(type,'wheel');assert.equal(opts.passive,false);this.listener=fn;},removeEventListener(){this.listener=null;}};
      const {smoothWheel}=load('lib/smooth-wheel.ts',{},{window:{matchMedia:()=>({matches:reduce})},WheelEvent:{DOM_DELTA_PIXEL:0,DOM_DELTA_LINE:1,DOM_DELTA_PAGE:2},Element:class{},performance:{now:()=>now},requestAnimationFrame:fn=>{frames.push(fn);return frames.length;},cancelAnimationFrame(){},getComputedStyle:()=>({overflowY:'visible'})});
      const cleanup=smoothWheel(box);
      const wheel=(deltaY,extra={})=>{const e={deltaY,deltaX:0,deltaMode:0,ctrlKey:false,shiftKey:false,defaultPrevented:false,target:null,prevented:false,preventDefault(){this.prevented=true;},...extra};box.listener(e);return e.prevented;};
      const flush=()=>{while(frames.length){const fn=frames.shift();now+=16;fn(now);}};
      return {box,wheel,flush,cleanup,get frames(){return frames;}};
    };
    const off=run(false);
    assert.equal(off.wheel(100),false);
    const on=run(true);
    assert.equal(on.wheel(10),false,'touchpad step stays native');
    assert.equal(on.wheel(100,{ctrlKey:true}),false,'ctrl+wheel zoom stays native');
    assert.equal(on.wheel(-100),false,'already at the top');
    assert.equal(on.wheel(100),true);
    assert.equal(on.box.scrollTop,0,'does not jump in the event itself');
    on.frames.shift()(1);
    assert.ok(on.box.scrollTop>=0&&on.box.scrollTop<100,'first frame is not past the target');
    on.wheel(100);on.flush();
    assert.equal(on.box.scrollTop,200,'two quick notches add up');
    on.wheel(1000);on.flush();
    assert.equal(on.box.scrollTop,600,'stops at the bottom');
    assert.equal(on.wheel(100),false,'already at the bottom');
    on.cleanup();assert.equal(on.box.listener,null);
  });
  await check('RecordTable weather helper fills today weather, applies curing chips, and hides in readOnly mode',()=>{
    const todayDate=data.localToday();
    const todayWeather={date:todayDate,temp:1,observedAt:'10:00',min:-2,max:5,pop:0,rain:null,popTomorrow:0,rainTomorrow:null,condition:'맑음'};
    const h=uiHarness('components/RecordTable.tsx','RecordTable',{logs:[log],site,filters:data.emptyLogFilters(),sort:data.defaultLogSort,todayWeather});
    const bar=find(h.render(),'LogWeatherHelperBar');
    assert.ok(bar);
    bar.props.onFillWeather();
    let after=find(h.render(),'LogWeatherHelperBar');
    assert.equal(after.props.minTemp,-2);assert.equal(after.props.maxTemp,5);assert.equal(after.props.weather,'맑음');
    after.props.onApplyChip({label:'보온양생 (열풍기)',field:'protection',value:'보온양생 (열풍기)'});
    after=find(h.render(),'LogWeatherHelperBar');
    after.props.onApplyChip({label:'천막 보양',field:'protection',value:'천막 보양'});
    after=find(h.render(),'LogWeatherHelperBar');
    after.props.onApplyChip({label:'1일 3회 살수',field:'watering',value:'1일 3회 살수'});
    after=find(h.render(),'LogWeatherHelperBar');
    assert.equal(after.props.protection,'보온양생 (열풍기), 천막 보양');
    assert.equal(after.props.watering,'1일 3회 살수');
    // 같은 칩을 한 번 더 누르면 해당 항목만 취소된다.
    after.props.onApplyChip({label:'보온양생 (열풍기)',field:'protection',value:'보온양생 (열풍기)'});
    after=find(h.render(),'LogWeatherHelperBar');
    after.props.onApplyChip({label:'1일 3회 살수',field:'watering',value:'1일 3회 살수'});
    after=find(h.render(),'LogWeatherHelperBar');
    assert.equal(after.props.protection,'천막 보양');
    assert.equal(after.props.watering,'');
    // 일자를 다른 날짜로 바꾸면 이전 날짜의 자동 입력 기온·기상이 즉시 비워져 도우미 바가 새 날짜 기준으로 갱신된다.
    const dateInput=find(h.render(),'ShortDateInput');
    // 첫 번째 ShortDateInput은 필터 시작일, 세 번째가 새 일지 일자
    const allShort=(n)=>!n||typeof n!=='object'?[]:Array.isArray(n)?n.flatMap(allShort):[...(n.type==='ShortDateInput'?[n]:[]),...allShort(n.props?.children)];
    const newDateInput=allShort(h.render()).find(n=>n.props.label==='새 일지 일자');
    newDateInput.props.onChange('2026-11-15');
    after=find(h.render(),'LogWeatherHelperBar');
    assert.equal(after.props.date,'2026-11-15');
    assert.equal(after.props.minTemp,null);
    assert.equal(after.props.maxTemp,null);
    assert.equal(after.props.weather,'');
    const ro=uiHarness('components/RecordTable.tsx','RecordTable',{logs:[log],site,filters:data.emptyLogFilters(),sort:data.defaultLogSort,readOnly:true,todayWeather});
    assert.equal(find(ro.render(),'LogWeatherHelperBar'),null);
    const rendered=JSON.stringify(h.render());
    assert(!rendered.includes('기상 필터'),'weather filter dropdown removed');
    assert(rendered.includes('log-filter-building'),'building filter keeps max-width class');
    assert(rendered.includes('log-toolbar-divider'),'toolbar integrates filters in one row');
  });
  await check('PouringProgress refreshes on visibilitychange and focus after cooldown, pauses while editing, and keeps 새로 불러오기 clickable on inline conflict',async()=>{
    let now=10_000,fetchCount=0,visibility='visible';
    const docListeners=new Map(),winListeners=new Map();
    const doc1={version:1,buildings:[{id:'b1',name:'101동',stages:model.presetStages(3,1),records:{}}]};
    const doc2=structuredClone(doc1);doc2.buildings[0].records.f2={date:'',status:'none',color:'#ffffff',plannedDate:'2026-06-01'};
    const doc3=structuredClone(doc2);doc3.buildings[0].records.f3={date:'',status:'none',color:'#ffffff',plannedDate:'2026-06-05'};
    let server={document:doc1,revision:1,mode:'cloud'};
    const conflictErr=Object.assign(new Error('다른 화면에서 변경되었습니다. 새로 불러온 뒤 다시 입력해주세요.'),{isProgressConflict:true});
    const states=[],refs=[],prevDeps=[];let cursor=0,refCursor=0,effectCursor=0,effects=[];
    const react={
      Fragment:'Fragment',
      useState(init){const i=cursor++;if(!(i in states))states[i]=typeof init==='function'?init():init;return [states[i],v=>{states[i]=typeof v==='function'?v(states[i]):v;}];},
      useEffect(fn,deps){const i=effectCursor++;const prev=prevDeps[i];const changed=!deps||!prev||deps.length!==prev.length||deps.some((d,k)=>!Object.is(d,prev[k]));prevDeps[i]=deps;if(changed)effects.push({fn,deps});},
      useCallback(fn){return fn;},
      useRef(v){return refs[refCursor++] ||= {current:v};},
    };
    react.default=react;
    const jsx=(type,props)=>({type,props});
    const progressEntries=load('lib/progress-entries.ts');
    const deps={
      react,'react/jsx-runtime':{jsx,jsxs:jsx,Fragment:'Fragment'},
      clsx:{clsx:(...a)=>a.filter(Boolean).join(' ')},
      'tailwind-merge':{twMerge:s=>s},
      './ShortDateInput':{ShortDateInput:'ShortDateInput'},
      './ConfirmDialog':{askConfirm:async()=>true},'./PhotoDuplicateModal':{PhotoDuplicateModal:'PhotoDuplicateModal'},'@/lib/photo-duplicate':load('lib/photo-duplicate.ts'),'@/lib/clipboard-images':load('lib/clipboard-images.ts'),
      './ProgressPrint':{ProgressPrint:'ProgressPrint'},
      './ProgressStructure':{ProgressStructure:'ProgressStructure'},
      './ExportMenu':{ExportMenu:'ExportMenu'},
      './ProgressBuildingNav':{ProgressBuildingNav:'ProgressBuildingNav',ProgressFloatingHeader:'ProgressFloatingHeader'},
      '@/lib/date-only':load('lib/date-only.ts'),
      '@/lib/progress-schedule':load('lib/progress-schedule.ts'),
      '@/lib/inline-date':load('lib/inline-date.ts'),
      '@/lib/progress-color':load('lib/progress-color.ts'),
      '@/lib/pouring-progress':model,
      '@/lib/progress-structure':load('lib/progress-structure.ts'),
      '@/lib/progress-entries':progressEntries,
      '@/lib/progress-storage':{
        loadProgress:async()=>server,
        fetchCloudProgress:async()=>{fetchCount++;return server;},
        saveProgressWithRebase:async()=>{throw conflictErr;},
        isProgressConflictError:e=>Boolean(e&&e.isProgressConflict),
        isProgressMismatchError:e=>Boolean(e&&e.isProgressMismatch),
      },
      '@/lib/progress-rebase':load('lib/progress-rebase.ts'),
      '@/lib/event-log':eventLogStub,
      '@/lib/cloud-storage':{cloudStorageEnabled:()=>true},
      '@/lib/xlsx':{XLSX_TYPE:'',xlsxFile:()=>'',xlsxWorkbook:()=>''},
      '@/lib/progress-image':{progressImage:async()=>''},
      '@/lib/progress-editor':load('lib/progress-editor.ts'),
      '@/lib/progress-3d':{prefetchSite3DLayout(){}},
      'next/dynamic':{default:()=>'Progress3DModal'},
    };
    const win={
      document:{
        get visibilityState(){return visibility;},
        documentElement:{style:{setProperty(){}}},
        querySelector:()=>null,
        addEventListener:(t,fn)=>docListeners.set(t,fn),
        removeEventListener:(t)=>docListeners.delete(t),
      },
      addEventListener:(t,fn)=>winListeners.set(t,fn),
      removeEventListener:(t)=>winListeners.delete(t),
      setTimeout,clearTimeout,
    };
    const FakeDate=class extends Date{static now(){return now;}};
    const {PouringProgress}=load('components/PouringProgress.tsx',deps,{window:win,Date:FakeDate,ResizeObserver:class{observe(){}disconnect(){}},requestAnimationFrame:fn=>fn(),setTimeout,clearTimeout});
    const render=()=>{cursor=0;refCursor=0;effectCursor=0;effects=[];return PouringProgress({site});};
    const all=(node,pred)=>!node||typeof node!=='object'?[]:Array.isArray(node)?node.flatMap(n=>all(n,pred)):[...(pred(node)?[node]:[]),...all(node.props?.children,pred)];
    // Mount & run initial effects (loadProgress + visibilitychange/focus listeners)
    render();
    effects.forEach(e=>e.fn());
    await new Promise(setImmediate);
    let tree=render();
    assert.equal(fetchCount,0);
    // Within 5s cooldown -> visibilitychange does not fetch
    server={document:doc2,revision:2,mode:'cloud'};
    now+=3000;
    docListeners.get('visibilitychange')();
    await new Promise(setImmediate);
    assert.equal(fetchCount,0);
    // Past 5s cooldown -> visibilitychange fetches rev 2 and notifies
    now+=3000;
    docListeners.get('visibilitychange')();
    await new Promise(setImmediate);
    assert.equal(fetchCount,1);
    tree=render();
    assert(JSON.stringify(tree).includes('다른 화면의 최신 변경을 반영했습니다.'));
    assert(JSON.stringify(tree).includes('26.06.01'));
    // Past 5s cooldown -> window focus fetches rev 3
    server={document:doc3,revision:3,mode:'cloud'};
    now+=6000;
    winListeners.get('focus')();
    await new Promise(setImmediate);
    assert.equal(fetchCount,2);
    tree=render();
    assert(JSON.stringify(tree).includes('26.06.05'));
    // 동·층 관리 panel starts open by default on PC, pauses focus refresh while editing, and toggles via the right-edge handle
    assert.equal(all(tree,n=>n.type==='ProgressStructure').length,1);
    const edgeHandle=all(tree,n=>n.type==='button'&&String(n.props?.className||'').includes('progress-edge-handle'))[0];
    assert(edgeHandle,'right-edge handle button rendered');
    find(tree,'ProgressStructure').props.onEditingChange(true);
    server={document:doc3,revision:4,mode:'cloud'};
    now+=6000;
    winListeners.get('focus')();
    await new Promise(setImmediate);
    assert.equal(fetchCount,2);
    find(tree,'ProgressStructure').props.onEditingChange(false);
    // Clicking the edge handle collapses the panel, and clicking again reopens it (without persisting closed state)
    edgeHandle.props.onClick();
    tree=render();
    assert.equal(all(tree,n=>n.type==='ProgressStructure').length,0);
    assert.notEqual(global.localStorage?.getItem?.('cp_progress_structure_panel'),'closed');
    const progressSrc=fs.readFileSync(path.join(root,'components/PouringProgress.tsx'),'utf8');
    assert(!progressSrc.includes('cp_progress_structure_panel'),'PC 동·층 관리 패널 닫힘 상태를 localStorage에 저장하지 않아야 한다');
    all(tree,n=>n.type==='button'&&String(n.props?.className||'').includes('progress-edge-handle'))[0].props.onClick();
    tree=render();
    assert.equal(all(tree,n=>n.type==='ProgressStructure').length,1);
    all(tree,n=>n.type==='button'&&String(n.props?.className||'').includes('progress-edge-handle'))[0].props.onClick();
    tree=render();
    assert.equal(all(tree,n=>n.type==='ProgressStructure').length,0);
    // Inline edit hitting conflict keeps 새로 불러오기 clickable (not deadlocked) and Esc closes inline edit
    const cellBtn=all(tree,n=>n.type==='button'&&n.props?.['aria-label']?.includes('101동 1F 예정일'))[0];
    cellBtn.props.onDoubleClick();
    tree=render();
    effects.forEach(e=>e.fn());
    const form=all(tree,n=>n.type==='form'&&n.props?.className==='inline-cell-edit')[0];
    await form.props.onSubmit({preventDefault(){}});
    await new Promise(setImmediate);
    tree=render();
    const reloadBtn=all(tree,n=>n.type==='button'&&n.props?.children==='새로 불러오기')[0];
    assert.ok(reloadBtn,'새로 불러오기 button rendered on conflict');
    assert.equal(reloadBtn.props.disabled,false,'새로 불러오기 must stay enabled during inline conflict');
    assert(JSON.stringify(tree).includes('다른 화면에서 변경되었습니다. 위쪽 ‘새로 불러오기’를 눌러주세요.'));
    // Pressing Escape on window closes the inline edit even when the input is disabled
    winListeners.get('keydown')({key:'Escape',preventDefault(){}});
    tree=render();
    assert.equal(all(tree,n=>n.type==='form'&&n.props?.className==='inline-cell-edit').length,0);
  });
  await check('nextFloorLabel, PC row copy button, and mobile new-log copy bar copy repeatable fields with +1 floor without auto-saving',()=>{
    const {nextFloorLabel}=load('lib/floor.ts');
    same(nextFloorLabel('14F'),{value:'15F',incremented:true});
    same(nextFloorLabel('B2F'),{value:'B1F',incremented:true});
    same(nextFloorLabel('B1F'),{value:'1F',incremented:true});
    same(nextFloorLabel('B2F 수평'),{value:'B1F 수평',incremented:true});
    same(nextFloorLabel('PIT'),{value:'PIT',incremented:false});
    same(nextFloorLabel('1~3F'),{value:'1~3F',incremented:false});
    const all=(n,type)=>!n||typeof n!=='object'?[]:Array.isArray(n)?n.flatMap(x=>all(x,type)):[...(n.type===type?[n]:[]),...all(n.props?.children,type)];
    const src={...log,id:'src1',date:'2026-11-20',building:'아파트동',floor:'14F',member_type:'슬라브',min_temp:-3,max_temp:4,weather:'흐림',remicon_company:'아주',strength:'27MPa',volume:180,curing_watering:'1일 2회 살수',curing_protection:'천막 보양',remarks:'이전 비고'};
    let added=0;
    const h=uiHarness('components/RecordTable.tsx','RecordTable',{logs:[src],site,filters:data.emptyLogFilters(),sort:data.defaultLogSort,onQuickAddLog:async()=>{added++;}});
    let tree=h.render();
    // Set today's weather on quick-add row before copying, to confirm copy preserves today's date/weather.
    const origDate=h.states[4].date;
    h.states[4]={...h.states[4],min_temp:2,max_temp:11,weather:'맑음'};
    tree=h.render();
    const copyBtn=all(tree,'button').find(b=>b.props['data-log-copy']==='src1');
    assert.ok(copyBtn,'PC row copy button exists');
    copyBtn.props.onClick();
    assert.equal(added,0,'copy must not auto-save');
    assert.equal(h.states[4].date,origDate);
    assert.equal(h.states[4].min_temp,2);assert.equal(h.states[4].max_temp,11);assert.equal(h.states[4].weather,'맑음');
    assert.equal(h.states[4].building,'아파트동');assert.equal(h.states[4].floor,'15F');
    assert.equal(h.states[4].remicon_company,'아주');assert.equal(h.states[4].strength,'27MPa');
    assert.equal(h.states[4].curing_watering,'1일 2회 살수');assert.equal(h.states[4].curing_protection,'천막 보양');
    assert.equal(h.states[4].volume,'');assert.equal(h.states[4].remarks,'');
    // Mobile new log sheet shows copy bar and fills +1F; edit sheet hides it.
    const mobNew=uiHarness('components/MobileLogSheet.tsx','MobileLogSheet',{log:null,logs:[src],site,onAdd:async()=>{},onUpdate:async()=>{},onDelete(){},onClose(){}});
    const mobBtn=all(mobNew.render(),'button').find(b=>b.props.children==='+1층 채우기');
    assert.ok(mobBtn,'mobile new sheet renders copy button');
    mobBtn.props.onClick();
    assert.equal(mobNew.states[1].building,'아파트동');assert.equal(mobNew.states[1].floor,'15F');assert.equal(mobNew.states[1].volume,'');
    const mobEdit=uiHarness('components/MobileLogSheet.tsx','MobileLogSheet',{log:src,logs:[src],site,onAdd:async()=>{},onUpdate:async()=>{},onDelete(){},onClose(){}});
    assert.equal(all(mobEdit.render(),'button').find(b=>b.props.children==='+1층 채우기'),undefined,'mobile edit sheet hides copy bar');
    // Non-incrementable floor (e.g. PH1) omits misleading (+1층) / PH1 -> PH1 text.
    const mobPh=uiHarness('components/MobileLogSheet.tsx','MobileLogSheet',{log:null,logs:[{...src,floor:'PH1'}],site,onAdd:async()=>{},onUpdate:async()=>{},onDelete(){},onClose(){}});
    const phTree=mobPh.render();
    assert.ok(all(phTree,'button').find(b=>b.props.children==='직전 채우기'),'non-incrementable floor shows 직전 채우기');
    assert.equal(all(phTree,'button').find(b=>b.props.children==='+1층 채우기'),undefined);
  });
  await check('progress and photos views request sitesOnly while logs view loads all logs, and client router resets pageLeaving',async()=>{
    const calls=[];
    const navCalls=[];
    const assignCalls=[];
    const h=appHarness(null,false,{
      '@/lib/cloud-log-data':{loadCloudLogData:async opts=>{calls.push(opts??null);return {sites:[site],logs:opts?.sitesOnly?[]:[log]};}},
      '@/lib/supabase':{supabase:{from:()=>{throw new Error('unexpected table query');},loadLogData:async()=>{}},checkSupabaseHealth:async()=>true},
      'next/navigation':{useRouter:()=>({push:url=>navCalls.push(url)})},
    });
    h.location.assign=url=>assignCalls.push(url);
    // /progress calls loadCloudLogData({ sitesOnly: true })
    h.render('progress');
    h.effects[0]();
    await new Promise(setImmediate);
    same(calls[0],{sitesOnly:true});
    // /3d (progress3d) calls loadCloudLogData({ sitesOnly: true })
    h.render('progress3d');
    h.effects[0]();
    await new Promise(setImmediate);
    same(calls[1],{sitesOnly:true});
    // /photos calls loadCloudLogData({ sitesOnly: true })
    h.render('photos');
    h.effects[0]();
    await new Promise(setImmediate);
    same(calls[2],{sitesOnly:true});
    // / (logs) calls loadCloudLogData without sitesOnly
    h.render('logs');
    h.effects[0]();
    await new Promise(setImmediate);
    assert.equal(calls[3],null);
    // Tab navigation uses Next.js router.push (not window.location.assign) and next mount resets pageLeaving
    const tree=h.render('logs');
    find(tree,'Header').props.onNavigate('progress3d');
    same(navCalls,[`/3d?site=${encodeURIComponent(site.id)}`]);
    assert.equal(assignCalls.length,0);
    assert.equal(eventLogStub.isPageLeaving(),true);
    h.render('progress3d');
    h.effects[0]();
    assert.equal(eventLogStub.isPageLeaving(),false);
  });
  await check('Header navigation lists 01 타설일지, 02 타설현황, 03 3D보기, 04 알폼핀 체결 사진 in order',()=>{
    const headerH=uiHarness('components/Header.tsx','Header',{
      sites:[site],selectedSiteId:site.id,onSelectSite(){},onOpenAddSite(){},onOpenHome(){},
      isSupabase:true,current:'progress3d',onNavigate(){},
    },{'./PwaInstallButton':{PwaInstallButton:'PwaInstallButton',PwaInstallGuideModal:'PwaInstallGuideModal',usePwaInstall:()=>({})}});
    const tree=headerH.render();
    const all=(n,type)=>!n||typeof n!=='object'?[]:Array.isArray(n)?n.flatMap(x=>all(x,type)):[...(n.type===type?[n]:[]),...all(n.props?.children,type)];
    const links=all(tree,'a');
    same(links.map(a=>[a.props.href,a.props['aria-current']??null,a.props.children.map(c=>c.props.children).join(' ')]),[
      [`/?site=${site.id}`,null,'01 타설일지'],
      [`/progress?site=${site.id}`,null,'02 타설현황'],
      [`/3d?site=${site.id}`,'page','03 3D보기'],
      [`/photos?site=${site.id}`,null,'04 알폼핀 체결 사진'],
    ]);
  });
  await check('PWA install mode resolves PC/Android prompt, iOS Safari guide, KakaoTalk in-app guide, and hides when standalone',()=>{
    const pwa=load('lib/pwa-install.ts');
    const pcChrome='Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
    const iosSafari='Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
    const ipadDesktopUa='Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15';
    const iosChrome='Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.0.0 Mobile/15E148 Safari/604.1';
    const kakaoIos=`${iosSafari} KAKAOTALK 11.0.0`;
    const kakaoAndroid='Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/131.0.0.0 Mobile Safari/537.36 KAKAOTALK 11.0.0';
    assert.equal(pwa.resolveInstallMode({standalone:true,hasPrompt:true,userAgent:pcChrome}),'hidden');
    assert.equal(pwa.resolveInstallMode({standalone:true,hasPrompt:false,userAgent:iosSafari}),'hidden');
    assert.equal(pwa.resolveInstallMode({standalone:false,hasPrompt:true,userAgent:pcChrome}),'prompt');
    assert.equal(pwa.installButtonLabel('prompt'),'앱 설치');
    assert.equal(pwa.resolveInstallMode({standalone:false,hasPrompt:false,userAgent:pcChrome}),'hidden');
    assert.equal(pwa.resolveInstallMode({standalone:false,hasPrompt:false,userAgent:iosSafari}),'ios');
    assert.equal(pwa.installButtonLabel('ios'),'홈 화면 추가');
    assert.equal(pwa.resolveInstallMode({standalone:false,hasPrompt:false,userAgent:ipadDesktopUa,maxTouchPoints:5}),'ios');
    assert.equal(pwa.resolveInstallMode({standalone:false,hasPrompt:false,userAgent:ipadDesktopUa,maxTouchPoints:0}),'hidden');
    assert.equal(pwa.resolveInstallMode({standalone:false,hasPrompt:false,userAgent:iosChrome}),'hidden');
    assert.equal(pwa.resolveInstallMode({standalone:false,hasPrompt:false,userAgent:kakaoIos}),'kakao');
    assert.equal(pwa.resolveInstallMode({standalone:false,hasPrompt:true,userAgent:kakaoAndroid}),'kakao');
    assert.equal(pwa.isStandaloneDisplay({matchMedia:()=>({matches:true})}),true);
    assert.equal(pwa.isStandaloneDisplay({matchMedia:()=>({matches:false}),navigator:{standalone:true}}),true);
    assert.equal(pwa.isStandaloneDisplay({matchMedia:()=>({matches:false}),navigator:{standalone:false}}),false);
  });
  await check('PwaInstallButton and PwaInstallGuideModal handle prompt install, iOS/Kakao modal open-close, and standalone hide',async()=>{
    function mountPwa({userAgent,standalone=false,maxTouchPoints=0}){
      const states=[],refs=[],effects=[],listeners=new Map(),swRegistered=[];
      let cursor=0,refCursor=0;
      const react={
        useState(initial){const i=cursor++;if(!(i in states))states[i]=typeof initial==='function'?initial():initial;return [states[i],v=>{states[i]=typeof v==='function'?v(states[i]):v;}];},
        useRef(value){return refs[refCursor++] ||= {current:value};},
        useCallback(fn){return fn;},
        useEffect(fn){effects.push(fn);},
      };
      react.default=react;react.Fragment='Fragment';
      const jsx=(type,props)=>({type,props});
      const all=(node,fn)=>!node||typeof node!=='object'?[]:Array.isArray(node)?node.flatMap(n=>all(n,fn)):[...(fn(node)?[node]:[]),...all(node.props?.children,fn)];
      const nav={userAgent,maxTouchPoints,standalone:false,serviceWorker:{register:async p=>{swRegistered.push(p);}}};
      const win={
        location:{protocol:'https:',hostname:'concrete-pouring-curing-log.vercel.app'},
        navigator:nav,
        matchMedia:()=>({matches:standalone,addEventListener(){},removeEventListener(){}}),
        addEventListener(type,fn){listeners.set(type,fn);},
        removeEventListener(type){listeners.delete(type);},
      };
      const comp=load('components/PwaInstallButton.tsx',{
        react,'react/jsx-runtime':{jsx,jsxs:jsx,Fragment:'Fragment'},
        'lucide-react':{Download:'Download',X:'X'},
        './Modal':{Modal:'Modal'},
        '@/lib/pwa-install':load('lib/pwa-install.ts'),
      },{window:win,navigator:nav});
      const render=(slot='pc')=>{
        cursor=0;refCursor=0;effects.length=0;
        const state=comp.usePwaInstall();
        return {
          state,
          button:comp.PwaInstallButton({state,slot}),
          modal:comp.PwaInstallGuideModal({state}),
          all,
        };
      };
      const first=render();
      for(const ef of effects)ef();
      return {render,listeners,swRegistered};
    }

    // 1) PC Chrome: hidden before beforeinstallprompt, visible on event, prompt accepted hides button.
    const pcUa='Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36';
    const pc=mountPwa({userAgent:pcUa});
    assert.deepEqual(pc.swRegistered,['/sw.js']);
    assert.equal(pc.render('pc').button,null);
    let prevented=false,promptCalls=0;
    pc.listeners.get('beforeinstallprompt')({
      preventDefault(){prevented=true;},
      prompt:async()=>{promptCalls++;},
      userChoice:Promise.resolve({outcome:'accepted',platform:'web'}),
    });
    assert.equal(prevented,true);
    let pcView=pc.render('pc');
    assert.equal(pcView.button.props.className,'app-install-btn is-pc');
    assert(JSON.stringify(pcView.button).includes('앱 설치'));
    assert.equal(pcView.modal,null);
    const flush=()=>new Promise(r=>setImmediate(r));
    pcView.button.props.onClick();
    await flush();
    assert.equal(promptCalls,1);
    assert.equal(pc.render('pc').button,null);

    // 2) PC Chrome appinstalled event also hides button after a dismissed prompt.
    const pc2=mountPwa({userAgent:pcUa});
    pc2.listeners.get('beforeinstallprompt')({
      preventDefault(){},
      prompt:async()=>{},
      userChoice:Promise.resolve({outcome:'dismissed',platform:'web'}),
    });
    pc2.render('pc').button.props.onClick();
    await flush();
    assert(pc2.render('pc').button!==null);
    pc2.listeners.get('appinstalled')();
    assert.equal(pc2.render('pc').button,null);

    // 3) iPhone Safari: opens 2-step guide modal on click, closes via 확인 and Modal onClose.
    const iosUa='Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1';
    const ios=mountPwa({userAgent:iosUa});
    let iosView=ios.render('mobile');
    assert.equal(iosView.button.props.className,'app-install-btn is-mobile');
    assert(JSON.stringify(iosView.button).includes('홈 화면 추가'));
    assert.equal(iosView.modal,null);
    await iosView.button.props.onClick();
    iosView=ios.render('mobile');
    assert.equal(iosView.modal.type,'Modal');
    assert.equal(iosView.modal.props.labelledBy,'pwa-install-guide-title');
    assert(JSON.stringify(iosView.modal).includes('아이폰 홈 화면에 추가'));
    assert(JSON.stringify(iosView.modal).includes('공유 버튼(□↑)'));
    const okBtn=iosView.all(iosView.modal,n=>n.type==='button'&&n.props?.children==='확인')[0];
    assert(okBtn);
    okBtn.props.onClick();
    assert.equal(ios.render('mobile').modal,null);
    // Re-open and close via Modal ESC/onClose callback.
    await ios.render('mobile').button.props.onClick();
    iosView=ios.render('mobile');
    assert(iosView.modal!==null);
    iosView.modal.props.onClose();
    assert.equal(ios.render('mobile').modal,null);

    // 4) KakaoTalk in-app browser: opens external browser guide and closes via X button.
    const kakao=mountPwa({userAgent:`${iosUa} KAKAOTALK 11.0.0`});
    let kakaoView=kakao.render('mobile');
    assert(JSON.stringify(kakaoView.button).includes('앱 설치'));
    await kakaoView.button.props.onClick();
    kakaoView=kakao.render('mobile');
    assert(JSON.stringify(kakaoView.modal).includes('외부 브라우저에서 설치해 주세요'));
    assert(JSON.stringify(kakaoView.modal).includes('다른 브라우저로 열기'));
    const closeBtn=kakaoView.all(kakaoView.modal,n=>n.type==='button'&&n.props?.['aria-label']==='설치 안내 닫기')[0];
    assert(closeBtn);
    closeBtn.props.onClick();
    assert.equal(kakao.render('mobile').modal,null);

    // 5) Standalone mode: stays hidden even on iOS Safari.
    const standaloneIos=mountPwa({userAgent:iosUa,standalone:true});
    assert.equal(standaloneIos.render('mobile').button,null);
    assert.equal(standaloneIos.render('mobile').modal,null);
  });
  await check('SummaryCards hides hourly timeline by default and toggles WeatherHourlyPanel when hourly slots exist',()=>{
    const all=(n,fn)=>!n||typeof n!=='object'?[]:Array.isArray(n)?n.flatMap(x=>all(x,fn)):[...(fn(n)?[n]:[]),...all(n.props?.children,fn)];
    const hourlyToday=[{hour:6,temp:-1,pop:10,pcp:'',condition:'맑음'},{hour:13,temp:8,pop:70,pcp:'2mm',condition:'비'}];
    const h=uiHarness('components/SummaryCards.tsx','SummaryCards',{
      logs:[log],
      site:{...site,weather_area:{code:'11',label:'서울 서초구 잠원동',nx:60,ny:125}},
      todayWeather:{grid:'60,125',weather:{date:'2026-12-04',temp:2,observedAt:'09:00',min:-1,max:8,pop:70,rain:null,popTomorrow:10,rainTomorrow:null,condition:'비',hourlyToday,hourlyTomorrow:[]},at:0,error:''},
      weatherWarnings:{code:'11',data:null,error:''},
    });
    let tree=h.render();
    assert.equal(all(tree,n=>n.type==='WeatherHourlyPanel').length,0);
    const toggleBtn=all(tree,n=>n.type==='button'&&String(n.props?.className||'').includes('weather-hourly-toggle is-full'))[0];
    assert(toggleBtn);
    assert.equal(toggleBtn.props.children,'시간별 ▾');
    toggleBtn.props.onClick();
    tree=h.render();
    const panel=all(tree,n=>n.type==='WeatherHourlyPanel')[0];
    assert(panel);
    assert.equal(panel.props.hourlyToday.length,2);
    panel.props.onClose();
    tree=h.render();
    assert.equal(all(tree,n=>n.type==='WeatherHourlyPanel').length,0);
  });
  await check('extractClipboardImages renames generic pasted captures, keeps real names, and ignores plain text',()=>{
    const clip=load('lib/clipboard-images.ts');
    const fixed=new Date(2026,11,4,13,25,9);
    // Plain text clipboard yields empty list (never hijacks text paste).
    same(clip.extractClipboardImages({items:[{kind:'string',type:'text/plain',getAsFile:()=>null}]}),[]);
    // Generic image.png gets timestamp filename; real KakaoTalk filename stays intact.
    const pasted=clip.extractClipboardImages({
      items:[
        {kind:'file',type:'image/png',getAsFile:()=>({name:'image.png',type:'image/png',size:120,lastModified:1})},
        {kind:'file',type:'image/jpeg',getAsFile:()=>({name:'KakaoTalk_20261204_01.jpg',type:'image/jpeg',size:240,lastModified:2})},
      ],
    },fixed);
    same(pasted.map(f=>f.name),['paste_261204_132509_1.png','KakaoTalk_20261204_01.jpg']);
    const single=clip.extractClipboardImages({
      files:[{name:'',type:'image/webp',size:90,lastModified:3}],
    },fixed);
    same(single.map(f=>f.name),['paste_261204_132509.webp']);
  });
  await check('RecordTable toggles back-to-top button at 360px scroll',()=>{
    const all=(n,fn)=>!n||typeof n!=='object'?[]:Array.isArray(n)?n.flatMap(x=>all(x,fn)):[...(fn(n)?[n]:[]),...all(n.props?.children,fn)];
    const winListeners=new Map();
    const scrolled=[];
    const winObj={
      scrollY:0,
      addEventListener:(t,fn)=>winListeners.set(t,fn),
      removeEventListener:t=>winListeners.delete(t),
      scrollTo:opts=>scrolled.push(opts),
    };
    const docObj={querySelector:()=>null,addEventListener(){},removeEventListener(){}};
    let cursor=0,refCursor=0,effects=[];const states=[],refs=[];
    const react={useState(initial){const i=cursor++;if(!(i in states))states[i]=typeof initial==='function'?initial():initial;return [states[i],v=>{states[i]=typeof v==='function'?v(states[i]):v;}];},useEffect(fn){effects.push(fn);},useCallback(fn){return fn;},useMemo(fn){return fn();},useRef(value){return refs[refCursor++] ||= {current:value};}};
    const jsx=(type,props)=>({type,props});
    const mod=load('components/RecordTable.tsx',{
      react,'react/jsx-runtime':{jsx,jsxs:jsx,Fragment:'Fragment'},
      './WateringSelect':{WateringSelect:'WateringSelect'},'./MobileLogSheet':{MobileLogSheet:'MobileLogSheet'},
      './ShortDateInput':{ShortDateInput:'ShortDateInput'},'./DailyReportDialog':{DailyReportDialog:'DailyReportDialog'},'./VolumeSummaryDialog':{VolumeSummaryDialog:'VolumeSummaryDialog'},
      './ExportMenu':{ExportMenu:'ExportMenu'},'./WeatherCuringHelper':{LogWeatherHelperBar:'LogWeatherHelperBar',MobileCuringNotice:'MobileCuringNotice'},
      '@/lib/curing-guide':load('lib/curing-guide.ts'),'@/lib/use-site-weather':load('lib/use-site-weather.ts',{react},{setTimeout,clearTimeout}),
      '@/lib/date-only':load('lib/date-only.ts'),'@/lib/pouring-progress':load('lib/pouring-progress.ts'),
      '@/lib/watering':load('lib/watering.ts'),'@/lib/floor':load('lib/floor.ts'),
      '@/lib/strength':load('lib/strength.ts'),'@/lib/remicon':load('lib/remicon.ts'),
      '@/lib/log-data':data,'lucide-react':new Proxy({},{get:(_,n)=>n}),
    },{window:winObj,document:docObj,Node:TestNode,CSS:{escape:v=>v},setTimeout,clearTimeout});
    const render=()=>{cursor=0;refCursor=0;effects=[];return mod.RecordTable({logs:[log],site,onDeleteLog(){},filters:data.emptyLogFilters(),onFiltersChange(){},sort:data.defaultLogSort,onSortChange(){}});};
    let tree=render();
    for(const ef of effects)ef();
    tree=render();
    assert.equal(all(tree,n=>n.type==='button'&&n.props?.className==='log-back-top').length,0);
    winObj.scrollY=400;
    winListeners.get('scroll')();
    tree=render();
    const topBtn=all(tree,n=>n.type==='button'&&n.props?.className==='log-back-top')[0];
    assert(topBtn);
    topBtn.props.onClick();
    same(scrolled,[{top:0,behavior:'smooth'}]);
  });
  await check('volumeTruckPreview computes live ready-mix truck count and renders in RecordTable and MobileLogSheet',()=>{
    const remicon=load('lib/remicon.ts');
    assert.equal(remicon.volumeTruckPreview(''),null);
    assert.equal(remicon.volumeTruckPreview(0),null);
    assert.equal(remicon.volumeTruckPreview(-12),null);
    assert.equal(remicon.volumeTruckPreview('abc'),null);
    same(remicon.volumeTruckPreview(216),{trucks:36,label:'36대',high:false});
    same(remicon.volumeTruckPreview('7'),{trucks:2,label:'2대',high:false});
    same(remicon.volumeTruckPreview(2160),{trucks:360,label:'360대',high:true});
    const all=(n,fn)=>!n||typeof n!=='object'?[]:Array.isArray(n)?n.flatMap(x=>all(x,fn)):[...(fn(n)?[n]:[]),...all(n.props?.children,fn)];
    const h=uiHarness('components/RecordTable.tsx','RecordTable',{logs:[log],site,filters:data.emptyLogFilters(),sort:data.defaultLogSort});
    let tree=h.render();
    assert.equal(all(tree,n=>n.type==='span'&&String(n.props?.className||'').includes('log-volume-preview')).length,0);
    const volInput=all(tree,n=>n.type==='input'&&n.props?.['aria-label']==='새 일지 타설물량')[0];
    volInput.props.onChange({target:{value:'2160'}});
    tree=h.render();
    const preview=all(tree,n=>n.type==='span'&&String(n.props?.className||'').includes('log-volume-preview'))[0];
    assert(preview);
    assert.equal(preview.props.children,'360대');
    assert(String(preview.props.className).includes('is-high'));
    const mh=uiHarness('components/MobileLogSheet.tsx','MobileLogSheet',{log:{...log,volume:216},logs:[log],site,onAdd:async()=>{},onUpdate:async()=>{},onDelete(){},onClose(){}});
    const mTree=mh.render();
    const mPreview=all(mTree,n=>n.type==='span'&&String(n.props?.className||'').includes('mobile-volume-trucks'))[0];
    assert(mPreview);
    assert.equal(mPreview.props.children,' · 36대');
  });
  await check('SummaryCards member chips trigger member filter toggle while keeping sibling chips visible via memberLogs',()=>{
    const all=(n,fn)=>!n||typeof n!=='object'?[]:Array.isArray(n)?n.flatMap(x=>all(x,fn)):[...(fn(n)?[n]:[]),...all(n.props?.children,fn)];
    const slab={...log,id:'l1',member_type:'슬라브'};
    const wall={...log,id:'l2',member_type:'벽체'};
    const picked=[];
    const h=uiHarness('components/SummaryCards.tsx','SummaryCards',{
      logs:[wall],
      memberLogs:[slab,wall],
      selectedMember:'벽체',
      onSelectMember:m=>picked.push(m),
      site,
    });
    const tree=h.render();
    const chips=all(tree,n=>n.type==='button'&&String(n.props?.className||'').includes('summary-member-chip'));
    assert.equal(chips.length,2);
    const wallChip=chips.find(c=>JSON.stringify(c.props.children).includes('벽체'));
    const slabChip=chips.find(c=>JSON.stringify(c.props.children).includes('슬라브'));
    assert.equal(wallChip.props['aria-pressed'],true);
    assert(String(wallChip.props.className).includes('is-active'));
    assert.equal(slabChip.props['aria-pressed'],false);
    slabChip.props.onClick();
    wallChip.props.onClick();
    same(picked,['슬라브','벽체']);
  });
  await check('PC quick add carries over date, temperature, and weather for same-day pours and clears them when switching dates',async()=>{
    const all=(n,fn)=>!n||typeof n!=='object'?[]:Array.isArray(n)?n.flatMap(x=>all(x,fn)):[...(fn(n)?[n]:[]),...all(n.props?.children,fn)];
    const saved=[];
    const h=uiHarness('components/RecordTable.tsx','RecordTable',{
      logs:[log],site,filters:data.emptyLogFilters(),sort:data.defaultLogSort,
      onQuickAddLog:async row=>{saved.push(row);},
    });
    let tree=h.render();
    const shortInput=label=>all(tree,n=>n.type==='ShortDateInput'&&n.props?.label===label)[0];
    const inputBy=label=>all(tree,n=>n.type==='input'&&n.props?.['aria-label']===label)[0];
    const selectBy=label=>all(tree,n=>n.type==='select'&&n.props?.['aria-label']===label)[0];
    shortInput('새 일지 일자').props.onChange('2026-12-02');
    tree=h.render();
    inputBy('새 일지 동·구역').props.onChange({target:{value:'103동'}});
    tree=h.render();
    inputBy('새 일지 층').props.onChange({target:{value:'7F'}});
    tree=h.render();
    inputBy('새 일지 최저온도').props.onChange({target:{value:'-1'}});
    tree=h.render();
    inputBy('새 일지 최고온도').props.onChange({target:{value:'17'}});
    tree=h.render();
    selectBy('새 일지 기상').props.onChange({target:{value:'맑음'}});
    tree=h.render();
    inputBy('새 일지 타설물량').props.onChange({target:{value:'330'}});
    tree=h.render();
    const addBtn=all(tree,n=>n.type==='button'&&String(n.props?.className||'').includes('log-add-button'))[0]
      || all(tree,n=>n.type==='button'&&JSON.stringify(n.props?.children).includes('추가'))[0];
    assert(addBtn);
    await addBtn.props.onClick();
    tree=h.render();
    assert.equal(saved.length,1);
    // Date and weather stay filled while location and volume clear for the next same-day entry.
    assert.equal(shortInput('새 일지 일자').props.value,'2026-12-02');
    assert.equal(inputBy('새 일지 최저온도').props.value,-1);
    assert.equal(inputBy('새 일지 최고온도').props.value,17);
    assert.equal(selectBy('새 일지 기상').props.value,'맑음');
    assert.equal(inputBy('새 일지 동·구역').props.value,'');
    assert.equal(inputBy('새 일지 층').props.value,'');
    assert.equal(inputBy('새 일지 타설물량').props.value,'');
    // Switching to another date automatically clears the carried-over previous-day weather.
    shortInput('새 일지 일자').props.onChange('2026-12-03');
    tree=h.render();
    assert.equal(inputBy('새 일지 최저온도').props.value,'');
    assert.equal(inputBy('새 일지 최고온도').props.value,'');
    assert.equal(selectBy('새 일지 기상').props.value,'');
  });
  await check('periodPresetRange computes today, Mon-Sun week, this month, and last month including Jan and leap Feb, and RecordTable dropdown applies and clears them',()=>{
    same(data.periodPresetRange('today','2026-12-04'),{from:'2026-12-04',to:'2026-12-04'});
    same(data.periodPresetRange('thisWeek','2026-12-04'),{from:'2026-11-30',to:'2026-12-06'});
    same(data.periodPresetRange('thisWeek','2026-12-06'),{from:'2026-11-30',to:'2026-12-06'});
    same(data.periodPresetRange('thisWeek','2026-11-30'),{from:'2026-11-30',to:'2026-12-06'});
    same(data.periodPresetRange('thisMonth','2026-12-04'),{from:'2026-12-01',to:'2026-12-31'});
    same(data.periodPresetRange('lastMonth','2026-01-15'),{from:'2025-12-01',to:'2025-12-31'});
    same(data.periodPresetRange('lastMonth','2024-03-10'),{from:'2024-02-01',to:'2024-02-29'});
    same(data.periodPresetRange('lastMonth','2026-03-10'),{from:'2026-02-01',to:'2026-02-28'});
    const all=(n,fn)=>!n||typeof n!=='object'?[]:Array.isArray(n)?n.flatMap(x=>all(x,fn)):[...(fn(n)?[n]:[]),...all(n.props?.children,fn)];
    const updates=[];
    const baseFilters={...data.emptyLogFilters(),building:'101동'};
    const h=uiHarness('components/RecordTable.tsx','RecordTable',{
      logs:[log],site,filters:baseFilters,sort:data.defaultLogSort,
      onFiltersChange:next=>updates.push(next),
    });
    const select=all(h.render(),n=>n.type==='select'&&n.props?.['aria-label']==='빠른 기간 선택')[0];
    assert(select);
    assert.equal(select.props.value,'');
    const options=all(select,n=>n.type==='option');
    same(options.map(o=>o.props.children),['전체 기간','오늘','이번 주','이번 달','지난 달']);
    select.props.onChange({target:{value:'thisMonth'}});
    const expectedMonth=data.periodPresetRange('thisMonth');
    same(updates[0],{...baseFilters,from:expectedMonth.from,to:expectedMonth.to});
    // Active preset reflects in value/class and selecting 전체 clears from/to while keeping other filters.
    const hActive=uiHarness('components/RecordTable.tsx','RecordTable',{
      logs:[log],site,filters:updates[0],sort:data.defaultLogSort,
      onFiltersChange:next=>updates.push(next),
    });
    const activeSelect=all(hActive.render(),n=>n.type==='select'&&n.props?.['aria-label']==='빠른 기간 선택')[0];
    assert.equal(activeSelect.props.value,'thisMonth');
    assert(String(activeSelect.props.className).includes('is-active'));
    activeSelect.props.onChange({target:{value:''}});
    same(updates[1],{...baseFilters,from:'',to:''});
    // Custom typed date range shows 직접 입력 without pretending to be 전체.
    const hCustom=uiHarness('components/RecordTable.tsx','RecordTable',{
      logs:[log],site,filters:{...baseFilters,from:'2026-11-05',to:'2026-11-12'},sort:data.defaultLogSort,
      onFiltersChange:next=>updates.push(next),
    });
    const customSelect=all(hCustom.render(),n=>n.type==='select'&&n.props?.['aria-label']==='빠른 기간 선택')[0];
    assert.equal(customSelect.props.value,'custom');
    assert(all(customSelect,n=>n.type==='option'&&n.props.value==='custom')[0]);
  });
  await check('logFieldSuggestions ranks site values by frequency and recency and wires datalists in RecordTable and MobileLogSheet',()=>{
    const all=(n,fn)=>!n||typeof n!=='object'?[]:Array.isArray(n)?n.flatMap(x=>all(x,fn)):[...(fn(n)?[n]:[]),...all(n.props?.children,fn)];
    const sampleLogs=[
      {...log,id:'s1',date:'2026-11-01',building:'102동',remicon_company:'유진',strength:'24 MPa',curing_protection:'비닐 보양'},
      {...log,id:'s2',date:'2026-11-10',building:'101동',remicon_company:'삼표',strength:'27 MPa',curing_protection:'보양 없음'},
      {...log,id:'s3',date:'2026-11-20',building:'101동',remicon_company:'유진',strength:'27 MPa',curing_protection:'보온덮개'},
      {...log,id:'s4',date:'2026-11-25',building:'103동',remicon_company:'한라',strength:'',curing_protection:'비닐 보양'},
    ];
    const s=data.logFieldSuggestions(sampleLogs);
    // Count first (101동=2), then latest date (103동 11-25 before 102동 11-01).
    same(s.building,['101동','103동','102동']);
    same(s.remicon_company,['유진','한라','삼표']);
    same(s.strength,['27 MPa','24 MPa']);
    // Placeholder curing text '보양 없음' is excluded.
    same(s.curing_protection,['비닐 보양','보온덮개']);
    const pc=uiHarness('components/RecordTable.tsx','RecordTable',{
      logs:sampleLogs,site,filters:data.emptyLogFilters(),sort:data.defaultLogSort,
    });
    const pcTree=pc.render();
    const inputBy=(t,label)=>all(t,n=>n.type==='input'&&n.props?.['aria-label']===label)[0];
    const listVals=(t,id)=>all(all(t,n=>n.type==='datalist'&&n.props?.id===id)[0],n=>n.type==='option').map(o=>o.props.value);
    assert.equal(inputBy(pcTree,'새 일지 동·구역').props.list,'log-suggest-building');
    assert.equal(inputBy(pcTree,'새 일지 레미콘사').props.list,'log-suggest-remicon');
    assert.equal(inputBy(pcTree,'새 일지 타설강도').props.list,'log-suggest-strength');
    assert.equal(inputBy(pcTree,'새 일지 보양').props.list,'log-suggest-protection');
    same(listVals(pcTree,'log-suggest-building'),['101동','103동','102동']);
    same(listVals(pcTree,'log-suggest-remicon'),['유진','한라','삼표']);
    same(listVals(pcTree,'log-suggest-strength'),['27 MPa','24 MPa']);
    same(listVals(pcTree,'log-suggest-protection'),['비닐 보양','보온덮개']);
    const mob=uiHarness('components/MobileLogSheet.tsx','MobileLogSheet',{
      log:null,logs:sampleLogs,site,onAdd:async()=>{},onUpdate:async()=>{},onDelete(){},onClose(){},
    });
    const mobTree=mob.render();
    const byId=(t,id)=>all(t,n=>n.type==='input'&&n.props?.id===id)[0];
    assert.equal(byId(mobTree,'mobile-log-building').props.list,'mobile-log-suggest-building');
    assert.equal(byId(mobTree,'mobile-log-remicon_company').props.list,'mobile-log-suggest-remicon');
    assert.equal(byId(mobTree,'mobile-log-strength').props.list,'mobile-log-suggest-strength');
    assert.equal(byId(mobTree,'mobile-log-curing_protection').props.list,'mobile-log-suggest-protection');
    same(listVals(mobTree,'mobile-log-suggest-protection'),['비닐 보양','보온덮개']);
  });
  await check('ProgressStructure keeps + 동 추가 and + 층 추가 secondary and tags inner close button for PC hide',()=>{
    const all=(n,fn)=>!n||typeof n!=='object'?[]:Array.isArray(n)?n.flatMap(x=>all(x,fn)):[...(fn(n)?[n]:[]),...all(n.props?.children,fn)];
    const progressModel=load('lib/pouring-progress.ts');
    const doc={version:1,buildings:[{id:'b1',name:'101동',stages:progressModel.presetStages(3,1),records:{}},{id:'b2',name:'102동',stages:progressModel.presetStages(3,1),records:{}}]};
    const added=[];
    const h=uiHarness('components/ProgressStructure.tsx','ProgressStructure',{
      document:doc,buildingId:'b1',stageId:'f2',disabled:false,adding:false,
      onAdding:v=>added.push(v),onClose(){},onSelect(){},commit:async()=>true,canUndo:false,onUndo:async()=>{},
    });
    const tree=h.render();
    const addBuildingBtn=all(tree,n=>n.type==='button'&&n.props?.children==='+ 동 추가')[0];
    const addStageBtn=all(tree,n=>n.type==='button'&&n.props?.children==='+ 층 추가')[0];
    const closeBtn=all(tree,n=>n.type==='button'&&n.props?.children==='닫기')[0];
    assert(addBuildingBtn);
    assert(addStageBtn);
    assert(closeBtn);
    assert(!String(addBuildingBtn.props.className).includes('ui-primary'));
    assert(!String(addStageBtn.props.className).includes('ui-primary'));
    assert(String(closeBtn.props.className).includes('progress-panel-inner-close'));
    addBuildingBtn.props.onClick();
    same(added,[true]);
  });
  await check('RecordTable renders all watering and curing text with uniform crisp log-curing-text style',()=>{
    const all=(n,fn)=>!n||typeof n!=='object'?[]:Array.isArray(n)?n.flatMap(x=>all(x,fn)):[...(fn(n)?[n]:[]),...all(n.props?.children,fn)];
    const realLog={...log,id:'c1',curing_watering:'1일 3회 살수',curing_protection:'비닐 보양'};
    const emptyLog={...log,id:'c2',curing_watering:'',curing_protection:''};
    const h=uiHarness('components/RecordTable.tsx','RecordTable',{
      logs:[realLog,emptyLog],site,filters:data.emptyLogFilters(),sort:data.defaultLogSort,
    });
    const spans=all(h.render(),n=>n.type==='span'&&String(n.props?.className||'').includes('log-curing-text'));
    same(spans.map(s=>[s.props.children,String(s.props.className).includes('is-empty')]),[
      ['1일 3회 살수',false],
      ['비닐 보양',false],
      ['없음',false],
      ['보양 없음',false],
    ]);
  });
  await check('Header hides local-only and add-site flashes while loading, and RecordTable quick-add shows building and floor placeholders',()=>{
    const textOf=n=>n==null||typeof n==='boolean'?'':typeof n==='string'||typeof n==='number'?String(n):Array.isArray(n)?n.map(textOf).join(''):textOf(n.props?.children);
    const all=(n,fn)=>!n||typeof n!=='object'?[]:Array.isArray(n)?n.flatMap(x=>all(x,fn)):[...(fn(n)?[n]:[]),...all(n.props?.children,fn)];
    const headerLoading=uiHarness('components/Header.tsx','Header',{
      sites:[],selectedSiteId:'',onSelectSite(){},onOpenAddSite(){},onOpenHome(){},isSupabase:false,loading:true,current:'logs',onNavigate(){},
    },{ './PwaInstallButton':{ PwaInstallButton:'PwaInstallButton', PwaInstallGuideModal:'PwaInstallGuideModal', usePwaInstall:()=>({}) } });
    const loadingText=textOf(headerLoading.render());
    assert(loadingText.includes('연결 확인 중'));
    assert(loadingText.includes('현장 불러오는 중'));
    assert(!loadingText.includes('이 기기에만 저장'));
    assert(!loadingText.includes('+ 첫 현장 등록하기'));
    const rec=uiHarness('components/RecordTable.tsx','RecordTable',{
      logs:[log],site,filters:data.emptyLogFilters(),sort:data.defaultLogSort,
    });
    const tree=rec.render();
    assert.equal(all(tree,n=>n.type==='input'&&n.props?.['aria-label']==='새 일지 동·구역')[0]?.props.placeholder,'동·구역');
    assert.equal(all(tree,n=>n.type==='input'&&n.props?.['aria-label']==='새 일지 층')[0]?.props.placeholder,'층');
    assert.equal(all(tree,n=>n.type==='input'&&n.props?.['aria-label']==='일지 검색')[0]?.props.placeholder,'동·층·레미콘사·강도 검색');
  });
  await check('SiteModal collapses 신규 현장 등록 when sites exist and opens automatically when empty',()=>{
    const all=(node,pred)=>!node||typeof node!=='object'?[]:Array.isArray(node)?node.flatMap(n=>all(n,pred)):[...(pred(node)?[node]:[]),...all(node.props?.children,pred)];
    const one=(tree,pred)=>all(tree,pred)[0];
    const base={isOpen:true,onClose(){},selectedSiteId:site.id,onSelectSite(){},onAddSite:async()=>{},onRenameSite:async()=>{},onDeleteSite:async()=>{},archives:[],archiveError:'',canRestore:true,onRestoreSite:async()=>{}};
    const h=uiHarness('components/SiteModal.tsx','SiteModal',{...base,sites:[site]});
    assert(!one(h.render(),n=>n.props?.['aria-label']==='신규 현장명'));
    const toggle=one(h.render(),n=>String(n.props?.className||'').includes('site-modal-add-toggle'));
    assert(toggle);assert.equal(toggle.props['aria-expanded'],false);
    toggle.props.onClick();
    assert(one(h.render(),n=>n.props?.['aria-label']==='신규 현장명'));
    assert.equal(one(h.render(),n=>String(n.props?.className||'').includes('site-modal-add-toggle')).props['aria-expanded'],true);
    const empty=uiHarness('components/SiteModal.tsx','SiteModal',{...base,sites:[],selectedSiteId:''});
    assert(one(empty.render(),n=>n.props?.['aria-label']==='신규 현장명'));
    assert(!one(empty.render(),n=>String(n.props?.className||'').includes('site-modal-add-toggle')));
  });
  await check('RecordTable volume summary button passes filteredLogs to VolumeSummaryDialog and works in readOnly mode',()=>{
    const all=(node,pred)=>!node||typeof node!=='object'?[]:Array.isArray(node)?node.flatMap(n=>all(n,pred)):[...(pred(node)?[node]:[]),...all(node.props?.children,pred)];
    const one=(tree,pred)=>all(tree,pred)[0];
    const log2={...log,id:'log-b',date:'2026-09-01',building:'102동',volume:24};
    const h=uiHarness('components/RecordTable.tsx','RecordTable',{
      logs:[log,log2],site,filters:{...data.emptyLogFilters(),building:'102동'},sort:data.defaultLogSort,readOnly:true,onExportExcel(){},
    });
    const btn=one(h.render(),n=>n.type==='button'&&String(n.props?.className||'').includes('log-summary-button'));
    assert(btn);assert.equal(btn.props.disabled,false);
    btn.props.onClick();
    const dlg=one(h.render(),n=>n.type==='VolumeSummaryDialog');
    assert(dlg);assert.equal(dlg.props.logs.length,1);assert.equal(dlg.props.logs[0].id,'log-b');
    const empty=uiHarness('components/RecordTable.tsx','RecordTable',{
      logs:[log],site,filters:{...data.emptyLogFilters(),building:'999동'},sort:data.defaultLogSort,
    });
    const emptyBtn=one(empty.render(),n=>n.type==='button'&&String(n.props?.className||'').includes('log-summary-button'));
    assert(emptyBtn);assert.equal(emptyBtn.props.disabled,true);
  });
  await check('RecordTable mounts only the active viewport tree after matchMedia sync',()=>{
    const all=(node,pred)=>!node||typeof node!=='object'?[]:Array.isArray(node)?node.flatMap(n=>all(n,pred)):[...(pred(node)?[node]:[]),...all(node.props?.children,pred)];
    const runWith=(matches)=>{
      const winObj={matchMedia:()=>({matches,addEventListener(){},removeEventListener(){}}),addEventListener(){},removeEventListener(){}};
      const docObj={querySelector:()=>null,addEventListener(){},removeEventListener(){}};
      let cursor=0,refCursor=0,effects=[];const states=[],refs=[];
      const react={useState(initial){const i=cursor++;if(!(i in states))states[i]=typeof initial==='function'?initial():initial;return [states[i],v=>{states[i]=typeof v==='function'?v(states[i]):v;}];},useEffect(fn){effects.push(fn);},useCallback(fn){return fn;},useMemo(fn){return fn();},useRef(value){return refs[refCursor++] ||= {current:value};}};
      const jsx=(type,props)=>({type,props});
      const mod=load('components/RecordTable.tsx',{
        react,'react/jsx-runtime':{jsx,jsxs:jsx,Fragment:'Fragment'},
        './WateringSelect':{WateringSelect:'WateringSelect'},'./MobileLogSheet':{MobileLogSheet:'MobileLogSheet'},
        './ShortDateInput':{ShortDateInput:'ShortDateInput'},'./DailyReportDialog':{DailyReportDialog:'DailyReportDialog'},
        './VolumeSummaryDialog':{VolumeSummaryDialog:'VolumeSummaryDialog'},'./ExportMenu':{ExportMenu:'ExportMenu'},
        './WeatherCuringHelper':{LogWeatherHelperBar:'LogWeatherHelperBar',MobileCuringNotice:'MobileCuringNotice'},
        '@/lib/curing-guide':load('lib/curing-guide.ts'),'@/lib/use-site-weather':load('lib/use-site-weather.ts',{react},{setTimeout,clearTimeout}),
        '@/lib/date-only':load('lib/date-only.ts'),'@/lib/pouring-progress':load('lib/pouring-progress.ts'),
        '@/lib/watering':load('lib/watering.ts'),'@/lib/floor':load('lib/floor.ts'),
        '@/lib/strength':load('lib/strength.ts'),'@/lib/remicon':load('lib/remicon.ts'),
        '@/lib/log-data':data,'lucide-react':new Proxy({},{get:(_,n)=>n}),
      },{window:winObj,document:docObj,Node:TestNode,CSS:{escape:v=>v},setTimeout,clearTimeout});
      const render=()=>{cursor=0;refCursor=0;effects=[];return mod.RecordTable({logs:[log],site,onDeleteLog(){},filters:data.emptyLogFilters(),onFiltersChange(){},sort:data.defaultLogSort,onSortChange(){}});};
      render();
      for(const ef of effects)ef();
      const tree=render();
      return {
        hasTable:all(tree,n=>n.type==='table'&&String(n.props?.className||'').includes('record-log-table')).length>0,
        hasCards:all(tree,n=>n.type==='ul'&&n.props?.className==='log-card-list').length>0,
      };
    };
    same(runWith(false),{hasTable:true,hasCards:false});
    same(runWith(true),{hasTable:false,hasCards:true});
  });
  await check('VolumeSummaryDialog exports only drilled month logs with month suffix',()=>{
    const all=(node,pred)=>!node||typeof node!=='object'?[]:Array.isArray(node)?node.flatMap(n=>all(n,pred)):[...(pred(node)?[node]:[]),...all(node.props?.children,pred)];
    let cursor=0,refCursor=0;const states=[],refs=[];
    const react={useState(initial){const i=cursor++;if(!(i in states))states[i]=typeof initial==='function'?initial():initial;return [states[i],v=>{states[i]=typeof v==='function'?v(states[i]):v;}];},useEffect(){},useMemo(fn){return fn();},useRef(value){return refs[refCursor++] ||= {current:value};}};
    const jsx=(type,props)=>typeof type==='function'?type(props):({type,props});
    const strength=load('lib/strength.ts');
    const remicon=load('lib/remicon.ts');
    const model=load('lib/pouring-progress.ts');
    const dateOnly=load('lib/date-only.ts',{'./pouring-progress':model});
    const vs=load('lib/volume-summary.ts',{'./remicon':remicon,'./strength':strength,'./pouring-progress':model});
    const logExport=load('lib/log-export.ts',{'./xlsx':load('lib/xlsx.ts',{},{TextEncoder}),'./strength':strength,'./watering':load('lib/watering.ts'),'./date-only':dateOnly,'./volume-summary':vs});
    const mod=load('components/VolumeSummaryDialog.tsx',{
      react,'react/jsx-runtime':{jsx,jsxs:jsx,Fragment:'Fragment'},
      'lucide-react':new Proxy({},{get:(_,n)=>n}),
      '@/lib/log-export':logExport,'@/lib/volume-summary':vs,'./Modal':{Modal:({children})=>children},
    });
    const novLog={...log,id:'nov-1',date:'2026-11-10',volume:30};
    const octLog={...log,id:'oct-1',date:'2026-10-10',volume:18};
    const exported=[];
    const render=()=>{cursor=0;refCursor=0;return mod.VolumeSummaryDialog({siteName:'테스트현장',logs:[novLog,octLog],onExportExcel:(rows,suffix)=>exported.push({ids:rows.map(r=>r.id),suffix}),onClose(){}});};
    let tree=render();
    const novBtn=all(tree,n=>n.type==='button'&&String(n.props?.title||'').includes('2026년 11월'))[0];
    assert(novBtn);
    novBtn.props.onClick();
    tree=render();
    const exportBtn=all(tree,n=>n.type==='button'&&String(n.props?.className||'').includes('page-output-button'))[0];
    assert(exportBtn);assert.equal(exportBtn.props.disabled,false);
    exportBtn.props.onClick();
    same(exported,[{ids:['nov-1'],suffix:'2026-11'}]);
  });
  await check('MobileLogSheet surfaces delete failure inside modal and ignores stale weather response after date change',async()=>{
    const all=(node,pred)=>!node||typeof node!=='object'?[]:Array.isArray(node)?node.flatMap(n=>all(n,pred)):[...(pred(node)?[node]:[]),...all(node.props?.children,pred)];
    let cursor=0,refCursor=0;const states=[],refs=[];
    const react={useState(initial){const i=cursor++;if(!(i in states))states[i]=typeof initial==='function'?initial():initial;return [states[i],v=>{states[i]=typeof v==='function'?v(states[i]):v;}];},useEffect(){},useRef(value){return refs[refCursor++] ||= {current:value};}};
    const jsx=(type,props)=>({type,props});
    let resolveWeather;
    const weatherMod={
      useSelectedDateWeather:()=>({data:null,loading:false,error:''}),
      fetchSiteDayWeather:()=>new Promise(resolve=>{resolveWeather=resolve;}),
    };
    const mod=load('components/MobileLogSheet.tsx',{
      react,'react/jsx-runtime':{jsx,jsxs:jsx,Fragment:'Fragment'},
      '@/lib/log-data':data,'@/lib/strength':load('lib/strength.ts'),'@/lib/remicon':load('lib/remicon.ts'),
      '@/lib/floor':load('lib/floor.ts'),'./WateringSelect':{WateringSelect:'WateringSelect'},
      './ConfirmDialog':{askConfirm:async()=>true},'@/lib/event-log':eventLogStub,
      '@/lib/curing-guide':load('lib/curing-guide.ts'),'@/lib/kma-asos':load('lib/kma-asos.ts'),
      '@/lib/use-site-weather':weatherMod,'@/lib/date-only':load('lib/date-only.ts'),
      '@/lib/pouring-progress':load('lib/pouring-progress.ts'),'./WeatherCuringHelper':{MobileCuringNotice:'MobileCuringNotice'},
    });
    const siteWithArea={...site,weather_area:{code:'11',name:'동작구',nx:59,ny:125}};
    const targetLog={...log,id:'m-1',date:'2026-11-10',min_temp:5,max_temp:15,weather:'맑음'};
    const render=()=>{cursor=0;refCursor=0;return mod.MobileLogSheet({
      log:targetLog,logs:[targetLog],site:siteWithArea,
      todayWeather:{date:'2026-11-15',temp:10,min:4,max:14,condition:'맑음'},
      onAdd:async()=>{},onUpdate:async()=>{},
      onDelete:async()=>{throw new Error('서버 삭제로 거부됨');},
      onClose(){},
    });};
    let tree=render();
    // 1) Delete failure renders alert inside modal and unlocks saving.
    const delBtn=all(tree,n=>n.type==='button'&&String(n.props?.className||'').includes('mobile-log-delete'))[0];
    assert(delBtn);
    delBtn.props.onClick();
    await new Promise(r=>setImmediate(r));
    tree=render();
    const alertNode=all(tree,n=>n.type==='p'&&n.props?.role==='alert'&&String(n.props?.children||'').includes('서버 삭제로 거부됨'))[0];
    assert(alertNode);
    // 2) Start weather fetch for 2026-11-10, change date to 2026-11-11 before response arrives -> stale response ignored.
    const fillBtn=all(tree,n=>n.type==='button'&&String(n.props?.className||'').includes('mobile-weather-fill-btn'))[0];
    assert(fillBtn);
    fillBtn.props.onClick();
    tree=render();
    const dateInput=all(tree,n=>n.type==='input'&&n.props?.id==='mobile-log-date')[0];
    dateInput.props.onChange({target:{value:'2026-11-11'}});
    tree=render();
    resolveWeather({date:'2026-11-10',min:-9,max:-1,condition:'눈',source:'asos',station:'서울'});
    await new Promise(r=>setImmediate(r));
    tree=render();
    const minInput=all(tree,n=>n.type==='input'&&n.props?.id==='mobile-log-min')[0];
    assert.equal(minInput.props.value,'5');
  });
  await check('RecordTable preserves partial numeric drafts (-5, 12.05), nonstandard options, and orphan filter recovery',async()=>{
    const all=(node,pred)=>!node||typeof node!=='object'?[]:Array.isArray(node)?node.flatMap(n=>all(n,pred)):[...(pred(node)?[node]:[]),...all(node.props?.children,pred)];
    const added=[];
    const customLog={...log,id:'custom-1',member_type:'특수부위',weather:'안개'};
    let appliedFilters={...data.emptyLogFilters(),building:'삭제된동'};
    const h=uiHarness('components/RecordTable.tsx','RecordTable',{
      logs:[customLog],site,filters:appliedFilters,
      onFiltersChange:f=>{appliedFilters=f;},
      sort:data.defaultLogSort,
      onQuickAddLog:async d=>{added.push(d);},
    });
    let tree=h.render();
    // Orphan filter stays selected as an option and shows reset button on empty desktop table.
    const bFilter=all(tree,n=>n.type==='select'&&n.props?.id==='logs-building')[0];
    assert(all(bFilter,n=>n.type==='option'&&n.props?.children==='삭제된동').length===1);
    const resetBtn=all(tree,n=>n.type==='button'&&n.props?.children==='필터 초기화')[0];
    assert(resetBtn);
    resetBtn.props.onClick();
    assert.equal(appliedFilters.building,'');
    // Partial numeric inputs '-' -> '-5' and '12.0' -> '12.05' survive typing and submit as numbers.
    const minIn=all(tree,n=>n.type==='input'&&n.props?.['aria-label']==='새 일지 최저온도')[0];
    const volIn=all(tree,n=>n.type==='input'&&n.props?.['aria-label']==='새 일지 타설물량')[0];
    const bIn=all(tree,n=>n.type==='input'&&n.props?.['aria-label']==='새 일지 동·구역')[0];
    const fIn=all(tree,n=>n.type==='input'&&n.props?.['aria-label']==='새 일지 층')[0];
    bIn.props.onChange({target:{value:'101동'}});
    fIn.props.onChange({target:{value:'5F'}});
    minIn.props.onChange({target:{value:'-'}});
    volIn.props.onChange({target:{value:'12.0'}});
    tree=h.render();
    assert.equal(all(tree,n=>n.type==='input'&&n.props?.['aria-label']==='새 일지 최저온도')[0].props.value,'-');
    assert.equal(all(tree,n=>n.type==='input'&&n.props?.['aria-label']==='새 일지 타설물량')[0].props.value,'12.0');
    all(tree,n=>n.type==='input'&&n.props?.['aria-label']==='새 일지 최저온도')[0].props.onChange({target:{value:'-5'}});
    all(tree,n=>n.type==='input'&&n.props?.['aria-label']==='새 일지 타설물량')[0].props.onChange({target:{value:'12.05'}});
    tree=h.render();
    const addBtn=all(tree,n=>n.type==='button'&&String(n.props?.title||'').includes('추가'))[0];
    addBtn.props.onClick();
    await new Promise(r=>setImmediate(r));
    assert.equal(added.length,1);
    assert.equal(added[0].min_temp,-5);
    assert.equal(added[0].volume,12.05);
  });
  await check('PouringProgress color picker previews on onChange and commits only on native change',async()=>{
    const all=(node,pred)=>!node||typeof node!=='object'?[]:Array.isArray(node)?node.flatMap(n=>all(n,pred)):[...(pred(node)?[node]:[]),...all(node.props?.children,pred)];
    let cursor=0,refCursor=0;const states=[],refs=[],effects=[];
    const react={useState(initial){const i=cursor++;if(!(i in states))states[i]=typeof initial==='function'?initial():initial;return [states[i],v=>{states[i]=typeof v==='function'?v(states[i]):v;}];},useEffect(fn){effects.push(fn);},useCallback(fn){return fn;},useRef(value){return refs[refCursor++] ||= {current:value};}};
    react.default=react;react.Fragment='Fragment';
    const jsx=(type,props)=>({type,props});
    const model=load('lib/pouring-progress.ts');
    const doc={version:1,buildings:[{id:'b1',name:'101동',stages:[{id:'f1',name:'1F',order:1}],records:{}}]};
    const savedColors=[];
    const mod=load('components/PouringProgress.tsx',{
      react,'react/jsx-runtime':{jsx,jsxs:jsx,Fragment:'Fragment'},'next/dynamic':{default:()=>'Progress3DModal'},
      'clsx':{clsx:(...v)=>v.filter(Boolean).join(' ')},'tailwind-merge':{twMerge:v=>v},
      '@/lib/date-only':load('lib/date-only.ts',{'./pouring-progress':model}),
      '@/lib/progress-schedule':load('lib/progress-schedule.ts'),
      './ShortDateInput':{ShortDateInput:'ShortDateInput'},'./ConfirmDialog':{askConfirm:async()=>true},
      './ProgressPrint':{ProgressPrint:'ProgressPrint'},'./ProgressStructure':{ProgressStructure:'ProgressStructure'},
      './ExportMenu':{ExportMenu:'ExportMenu'},'./ProgressBuildingNav':{ProgressBuildingNav:'ProgressBuildingNav',ProgressFloatingHeader:'ProgressFloatingHeader'},
      '@/lib/inline-date':load('lib/inline-date.ts'),'@/lib/progress-color':load('lib/progress-color.ts'),
      '@/lib/pouring-progress':model,'@/lib/progress-structure':load('lib/progress-structure.ts'),
      '@/lib/progress-entries':load('lib/progress-entries.ts',{'./date-only':load('lib/date-only.ts',{'./pouring-progress':model})}),
      '@/lib/progress-storage':{
        readCachedProgress:()=>({document:doc,revision:1,mode:'cloud'}),
        loadProgress:async()=>({document:doc,revision:1,mode:'cloud'}),
        fetchCloudProgress:async()=>({document:doc,revision:1,mode:'cloud'}),
        isProgressConflictError:()=>false,
        isProgressMismatchError:()=>false,
        saveProgressWithRebase:async(_site,_cur,next)=>{savedColors.push(next.buildings[0].records.f1?.color);return {snapshot:{document:next,revision:2,mode:'cloud'},rebased:false};},
      },
      '@/lib/progress-rebase':load('lib/progress-rebase.ts'),'@/lib/event-log':eventLogStub,
      '@/lib/cloud-storage':{cloudStorageEnabled:()=>true},'@/lib/xlsx':{XLSX_TYPE:'',xlsxFile:()=>new Uint8Array()},
      '@/lib/progress-image':{progressImage:async()=>new Blob()},'@/lib/progress-editor':load('lib/progress-editor.ts'),
      '@/lib/progress-3d':{prefetchSite3DLayout(){}},
    },{window:{document:{querySelector:()=>null,addEventListener(){},removeEventListener(){},documentElement:{style:{setProperty(){}}}},addEventListener(){},removeEventListener(){}},localStorage:{getItem:()=>null,setItem(){}},structuredClone});
    const render=()=>{cursor=0;refCursor=0;effects.length=0;return mod.PouringProgress({site});};
    let tree=render();
    // Attach fake color input DOM element to colorInputRef and run mount effects.
    const listeners={};
    const fakeInput={value:'#ffffff',addEventListener(ev,fn){listeners[ev]=fn;},removeEventListener(){}};
    const colorInputNode=all(tree,n=>n.type==='input'&&n.props?.id==='progress-cell-color')[0];
    assert(colorInputNode);assert.equal(colorInputNode.props.onInput,undefined);
    colorInputNode.props.ref.current=fakeInput;
    for(const ef of effects)ef();
    // Select 1F cell first.
    const cellBtn=all(tree,n=>n.type==='button'&&String(n.props?.className||'').includes('progress-cell'))[0];
    cellBtn.props.onClick();
    tree=render();
    // Drag preview via onChange does not trigger DB save.
    const picker=all(tree,n=>n.type==='input'&&n.props?.id==='progress-cell-color')[0];
    fakeInput.value='#112233';
    picker.props.onChange({currentTarget:{value:'#112233'}});
    await new Promise(r=>setImmediate(r));
    assert.equal(savedColors.length,0);
    // Native change event commits the final picked color once.
    fakeInput.value='#334455';
    listeners.change();
    await new Promise(r=>setImmediate(r));
    same(savedColors,['#334455']);
  });
  await check('ConcreteApp logs target/durationMs on load failure and recovers via 다시 불러오기 button',async()=>{
    const all=(node,pred)=>!node||typeof node!=='object'?[]:Array.isArray(node)?node.flatMap(n=>all(n,pred)):[...(pred(node)?[node]:[]),...all(node.props?.children,pred)];
    const events=[];
    let attempts=0;
    const h=appHarness(null,false,{
      '@/lib/event-log':{...eventLogStub,logEvent:e=>events.push(e)},
      '@/lib/cloud-log-data':{async loadCloudLogData(){
        attempts++;
        if(attempts===1)throw new Error('임시 조회 실패');
        return {sites:[site],logs:[log]};
      }},
      '@/lib/supabase':{
        supabase:{loadLogData:async()=>({data:null,error:null})},
        checkSupabaseHealth:async()=>true,
      },
    });
    h.render();
    for(const ef of h.effects)ef();
    await new Promise(r=>setImmediate(r));
    await new Promise(r=>setImmediate(r));
    let tree=h.render();
    assert.equal(events.length,1);
    assert.equal(events[0].target,'log-data(full)');
    assert(typeof events[0].durationMs==='number' && events[0].durationMs>=0);
    const retryBtn=all(tree,n=>n.type==='button'&&n.props?.children==='다시 불러오기')[0];
    assert(retryBtn);
    retryBtn.props.onClick();
    await new Promise(r=>setImmediate(r));
    await new Promise(r=>setImmediate(r));
    tree=h.render();
    assert.equal(all(tree,n=>n.type==='button'&&n.props?.children==='다시 불러오기').length,0);
    assert.equal(find(tree,'RecordTable').props.logs.length,1);
  });
  await check('SummaryCards and WeatherHourlyPanel render wind speeds with 10/15 m/s warn/danger states',()=>{
    const banpo={code:'1165056000',label:'서울특별시 서초구 반포동',nx:60,ny:125};
    const renderCard=(wind,maxWind)=>{
      const h=uiHarness('components/SummaryCards.tsx','SummaryCards',{logs:[log],site:{...site,weather_area:banpo}});
      h.states[0]={grid:'60,125',weather:{date:'2026-11-05',temp:6.3,observedAt:'10:00',min:2,max:9,pop:20,rain:null,popTomorrow:10,rainTomorrow:null,wind,maxWind},at:0,error:''};
      return JSON.stringify(h.render());
    };
    const calm=renderCard(3.2,7);
    for(const part of ['현재 풍속 / 오늘 최대','3.2m/s','최대 7m/s','풍속 3.2m/s (최대 7)'])assert(calm.includes(part),part);
    assert(!calm.includes('today-weather-wind-badge'));

    const warn=renderCard(11.4,13);
    for(const part of ['today-weather-wind is-warn','today-weather-wind-badge is-warn','"주의"','풍속 11.4m/s (최대 13 · 주의)'])assert(warn.includes(part),part);

    const danger=renderCard(15.6,17);
    for(const part of ['today-weather-wind is-danger','today-weather-wind-badge is-danger','"경고"','풍속 15.6m/s (최대 17 · 경고)'])assert(danger.includes(part),part);

    const hourlyWithWind=JSON.stringify(uiHarness('components/WeatherHourlyPanel.tsx','WeatherHourlyPanel',{
      day:'today',onChangeDay(){},onClose(){},
      hourlyToday:[
        {hour:10,temp:6,pop:20,pcp:'',condition:'흐림',wind:4.5},
        {hour:11,temp:7,pop:20,pcp:'',condition:'흐림',wind:11.2},
        {hour:12,temp:8,pop:20,pcp:'',condition:'흐림',wind:16},
      ],
      hourlyTomorrow:[],
    }).render());
    for(const part of ['wh-wind-wrap','4.5m/s','wh-wind-val is-warn','11.2m/s','wh-wind-val is-danger','16m/s','wh-badge is-wind-danger','강풍 경고 12시 15m/s+ (최대 16m/s)'])assert(hourlyWithWind.includes(part),part);

    const hourlyNoWind=JSON.stringify(uiHarness('components/WeatherHourlyPanel.tsx','WeatherHourlyPanel',{
      day:'today',onChangeDay(){},onClose(){},
      hourlyToday:[{hour:10,temp:6,pop:20,pcp:'',condition:'흐림'}],
      hourlyTomorrow:[],
    }).render());
    assert(!hourlyNoWind.includes('wh-wind-wrap'));
  });
  await check('SitePhotos supports viewer arrow/swipe/zoom, photo load retry, and filter reset',async()=>{
    const jsx=(type,props)=>({type,props});
    const all=(node,pred)=>!node||typeof node!=='object'?[]:Array.isArray(node)?node.flatMap(n=>all(n,pred)):[...(pred(node)?[node]:[]),...all(node.props?.children,pred)];
    const p1={id:'p1',siteId:site.id,date:'2026-12-10',building:'101동',floor:'5F',name:'a.jpg',createdAt:100,category:'alform'};
    const p2={id:'p2',siteId:site.id,date:'2026-12-10',building:'101동',floor:'5F',name:'b.jpg',createdAt:200,category:'alform'};
    let blobCalls=0;
    let bucket={states:[],refs:[],effects:[]},cursor=0,refCursor=0;
    const react={
      useState(initial){const i=cursor++;if(!(i in bucket.states))bucket.states[i]=typeof initial==='function'?initial():initial;return [bucket.states[i],v=>{bucket.states[i]=typeof v==='function'?v(bucket.states[i]):v;}];},
      useRef(value){return bucket.refs[refCursor++] ||= {current:value};},
      useEffect(fn){bucket.effects.push(fn);},
    };
    react.default=react;react.Fragment='Fragment';
    const api=load('components/SitePhotos.tsx',{
      react,'@/lib/event-log':eventLogStub,'react/jsx-runtime':{jsx,jsxs:jsx,Fragment:'Fragment'},
      '@/lib/date-only':load('lib/date-only.ts'),'@/lib/floor':load('lib/floor.ts'),'@/lib/photo-zip':load('lib/photo-zip.ts'),
      '@/lib/photo-duplicate':load('lib/photo-duplicate.ts'),'@/lib/clipboard-images':load('lib/clipboard-images.ts'),
      '@/lib/photo-vaults':load('lib/photo-vaults.ts'),'@/lib/cloud-storage':{cloudStorageEnabled:()=>true},
      './ConfirmDialog':{askConfirm:async()=>true},'./PhotoDuplicateModal':{PhotoDuplicateModal:'PhotoDuplicateModal'},
      '@/lib/site-photos-cloud':{
        listPhotos:async()=>[p1,p2],
        photoBlob:async()=>{blobCalls++;if(blobCalls===1)throw new Error('temporary fail');return {size:10};},
        photoStorageUsage:async()=>null,photoArchive:()=>undefined,pendingArchive:async()=>null,archiveDelay:()=>null,latestDeletedBatch:()=>[],
      },
    },{URL:{createObjectURL:()=>'blob:ok',revokeObjectURL(){}},window:{location:{href:'https://app.test/photos',search:''},history:{replaceState(){}},addEventListener(){},removeEventListener(){}}});

    // 1) Filter reset + Viewer arrow keys, horizontal swipe, and click-to-zoom
    const renderSite=()=>{cursor=0;refCursor=0;bucket.effects=[];return api.SitePhotos({site,onWorkPending(){}});};
    let tree=renderSite();
    bucket.effects[0]();
    await new Promise(r=>setImmediate(r));
    tree=renderSite();
    assert.equal(all(tree,n=>n.type==='button'&&n.props?.children==='필터 초기화').length,0);
    const selects=all(tree,n=>n.type==='select');
    selects[0].props.onChange({target:{value:'2026-12'}});
    selects[1].props.onChange({target:{value:'101동'}});
    tree=renderSite();
    const resetBtn=all(tree,n=>n.type==='button'&&n.props?.children==='필터 초기화')[0];
    assert(resetBtn,'필터 초기화 버튼 표시');
    resetBtn.props.onClick();
    tree=renderSite();
    assert.equal(all(tree,n=>n.type==='button'&&n.props?.children==='필터 초기화').length,0);

    // Expand group and open photo 1 in lightbox
    const openGroupBtn=all(tree,n=>n.type==='button'&&n.props?.children==='보기')[0];
    openGroupBtn.props.onClick();
    tree=renderSite();
    const firstThumb=all(tree,n=>n.type===api.PhotoImage&&n.props?.photo?.id==='p1')[0];
    firstThumb.props.onOpen();
    tree=renderSite();
    const viewer=()=>all(tree,n=>n.type==='dialog'&&n.props?.className==='photo-viewer')[0];
    assert(JSON.stringify(viewer()).includes('a.jpg'));
    // Zoom toggle via lightbox PhotoImage click
    const wellImg=()=>all(viewer(),n=>n.type===api.PhotoImage&&n.props?.original)[0];
    wellImg().props.onToggleZoom();
    tree=renderSite();
    assert(all(viewer(),n=>String(n.props?.className||'').includes('photo-well is-zoom')).length===1);
    // ArrowRight moves to p2 and resets zoom
    let prevented=false;
    viewer().props.onKeyDown({key:'ArrowRight',target:{tagName:'DIALOG'},preventDefault(){prevented=true;}});
    tree=renderSite();
    assert.equal(prevented,true);
    assert(JSON.stringify(viewer()).includes('b.jpg'));
    assert(all(viewer(),n=>String(n.props?.className||'').includes('photo-well is-zoom')).length===0);
    // Swipe right moves back to p1; vertical drag does not move
    const well=()=>all(viewer(),n=>String(n.props?.className||'').startsWith('photo-well'))[0];
    well().props.onTouchStart({touches:[{clientX:100,clientY:200}]});
    well().props.onTouchEnd({changedTouches:[{clientX:160,clientY:290}]});
    tree=renderSite();
    assert(JSON.stringify(viewer()).includes('b.jpg'));
    well().props.onTouchStart({touches:[{clientX:100,clientY:200}]});
    well().props.onTouchEnd({changedTouches:[{clientX:210,clientY:205}]});
    tree=renderSite();
    assert(JSON.stringify(viewer()).includes('a.jpg'));

    // 2) PhotoImage individual retry recovers after initial load failure
    bucket={states:[],refs:[],effects:[]};
    const renderImg=()=>{cursor=0;refCursor=0;bucket.effects=[];return api.PhotoImage({photo:p1,onOpen(){}});};
    let imgTree=renderImg();
    bucket.effects[0]();
    await new Promise(r=>setImmediate(r));
    imgTree=renderImg();
    const retryBtn=all(imgTree,n=>n.type==='button'&&n.props?.children==='다시 불러오기')[0];
    assert(retryBtn,'실패 사진 다시 불러오기 버튼 표시');
    retryBtn.props.onClick();
    imgTree=renderImg();
    bucket.effects[0]();
    await new Promise(r=>setImmediate(r));
    imgTree=renderImg();
    assert.equal(blobCalls,2);
    assert(all(imgTree,n=>n.type==='img'&&n.props?.src==='blob:ok').length===1);
  });
  await check('RecordTable search clear/Esc, SiteModal quick search, and DailyReportDialog copy button feedback work',async()=>{
    const all=(node,pred)=>!node||typeof node!=='object'?[]:Array.isArray(node)?node.flatMap(n=>all(n,pred)):[...(pred(node)?[node]:[]),...all(node.props?.children,pred)];

    // 2) RecordTable search clear button + Esc
    const rtProps={logs:[log],site,filters:data.emptyLogFilters(),sort:data.defaultLogSort,onFiltersChange:f=>{rtProps.filters=f;}};
    const rt=uiHarness('components/RecordTable.tsx','RecordTable',rtProps);
    let tree=rt.render();
    assert.equal(all(tree,n=>n.props?.['aria-label']==='검색어 지우기').length,0);
    const searchInput=()=>all(tree,n=>n.type==='input'&&n.props?.['aria-label']==='일지 검색')[0];
    searchInput().props.onChange({target:{value:'101동'}});
    tree=rt.render();
    const clearBtn=all(tree,n=>n.type==='button'&&n.props?.['aria-label']==='검색어 지우기')[0];
    assert(clearBtn,'검색어 지우기 버튼 표시');
    clearBtn.props.onClick();
    tree=rt.render();
    assert.equal(searchInput().props.value,'');
    searchInput().props.onChange({target:{value:'삼표'}});
    tree=rt.render();
    let escPrevented=false,escStopped=false;
    searchInput().props.onKeyDown({key:'Escape',preventDefault(){escPrevented=true;},stopPropagation(){escStopped=true;}});
    tree=rt.render();
    assert.equal(escPrevented,true);assert.equal(escStopped,true);assert.equal(searchInput().props.value,'');

    // 3) SiteModal quick search (hidden when <6, filters by name/code/address when >=6)
    const baseModal={isOpen:true,onClose(){},selectedSiteId:'s1',onSelectSite(){},onAddSite:async()=>{},onRenameSite:async()=>{},onSaveSiteAddress:async()=>{},onDeleteSite:async()=>{},onSetSiteStatus:async()=>{},archives:[],archiveError:'',canRestore:false,onRestoreSite:async()=>{}};
    const few=uiHarness('components/SiteModal.tsx','SiteModal',{...baseModal,sites:[site]}).render();
    assert.equal(all(few,n=>n.props?.['aria-label']==='현장 목록 검색').length,0);
    const sixSites=[
      {id:'s1',name:'노량진 2구역',code:'A0001',address:'서울 동작구'},
      {id:'s2',name:'신반포 22차',code:'A0002',address:'서울 서초구'},
      {id:'s3',name:'부산 온천장',code:'A0003',address:'부산 동래구'},
      {id:'s4',name:'평택고덕 대우',code:'A0004',address:'경기 평택시'},
      {id:'s5',name:'의왕역 SK',code:'A0005',address:'경기 의왕시'},
      {id:'s6',name:'하남교산 대우',code:'A0006',address:'경기 하남시'},
    ];
    const sm=uiHarness('components/SiteModal.tsx','SiteModal',{...baseModal,sites:sixSites});
    let smTree=sm.render();
    const smInput=()=>all(smTree,n=>n.type==='input'&&n.props?.['aria-label']==='현장 목록 검색')[0];
    assert(smInput(),'6개 이상일 때 현장 목록 검색창 표시');
    smInput().props.onChange({target:{value:'A0003'}});
    smTree=sm.render();
    assert(JSON.stringify(smTree).includes('부산 온천장'));
    assert(!JSON.stringify(smTree).includes('노량진 2구역'));
    smInput().props.onChange({target:{value:'없는현장'}});
    smTree=sm.render();
    assert(JSON.stringify(smTree).includes('검색 조건에 맞는 현장이 없습니다.'));
    let smEscStopped=false;
    smInput().props.onKeyDown({key:'Escape',preventDefault(){},stopPropagation(){smEscStopped=true;}});
    smTree=sm.render();
    assert.equal(smEscStopped,true);
    assert(JSON.stringify(smTree).includes('노량진 2구역'));

    // 6) DailyReportDialog copy button shows 복사됨 then resets
    const timers=[];let copied='';
    const jsx=(type,props)=>({type,props});
    let cursor=0,refCursor=0;const states=[],refs=[];
    const react={useState(initial){const i=cursor++;if(!(i in states))states[i]=typeof initial==='function'?initial():initial;return [states[i],v=>{states[i]=typeof v==='function'?v(states[i]):v;}];},useRef(v){return refs[refCursor++] ||= {current:v};},useEffect(){}};
    react.default=react;react.Fragment='Fragment';
    const drApi=load('components/DailyReportDialog.tsx',{
      react,'react/jsx-runtime':{jsx,jsxs:jsx,Fragment:'Fragment'},
      'lucide-react':new Proxy({},{get:(_,name)=>name}),
      '@/lib/daily-report':load('lib/daily-report.ts'),
      '@/lib/date-only':load('lib/date-only.ts'),
      './Modal':{Modal:'Modal'},
    },{
      navigator:{clipboard:{writeText:async t=>{copied=t;}}},
      window:{matchMedia:()=>({matches:false})},
      setTimeout:fn=>{timers.push(fn);return timers.length;},
      clearTimeout(){},
    });
    const renderDr=()=>{cursor=0;refCursor=0;return drApi.DailyReportDialog({site,logs:[log],canSave:true,onSaveOptions:async()=>{},onClose(){}});};
    let drTree=renderDr();
    const copyBtn=()=>all(drTree,n=>n.type==='button'&&String(n.props?.className||'').includes('ui-primary'))[0];
    assert(JSON.stringify(copyBtn()).includes('"복사"'));
    await copyBtn().props.onClick();
    drTree=renderDr();
    assert(copied.length>0);
    assert(JSON.stringify(copyBtn()).includes('"복사됨"'));
    timers.pop()();
    drTree=renderDr();
    assert(JSON.stringify(copyBtn()).includes('"복사"'));
  });
  await check('SitePhotos waits for ready before fetching pendingArchive and photoStorageUsage once',async()=>{
    let bucket={states:[],refs:[],effects:[]},cursor=0,refCursor=0,resolveList;
    let usageCalls=0,pendingCalls=0;
    const react={
      useState(initial){const i=cursor++;if(!(i in bucket.states))bucket.states[i]=typeof initial==='function'?initial():initial;return [bucket.states[i],v=>{bucket.states[i]=typeof v==='function'?v(bucket.states[i]):v;}];},
      useRef(value){return bucket.refs[refCursor++] ||= {current:value};},
      useEffect(fn){bucket.effects.push(fn);},
    };
    react.default=react;react.Fragment='Fragment';
    const jsx=(type,props)=>({type,props});
    const api=load('components/SitePhotos.tsx',{
      react,'@/lib/event-log':eventLogStub,'react/jsx-runtime':{jsx,jsxs:jsx,Fragment:'Fragment'},
      '@/lib/date-only':load('lib/date-only.ts'),'@/lib/floor':load('lib/floor.ts'),'@/lib/photo-zip':load('lib/photo-zip.ts'),
      '@/lib/photo-duplicate':load('lib/photo-duplicate.ts'),'@/lib/clipboard-images':load('lib/clipboard-images.ts'),
      '@/lib/photo-vaults':load('lib/photo-vaults.ts'),'@/lib/cloud-storage':{cloudStorageEnabled:()=>true},
      './ConfirmDialog':{askConfirm:async()=>true},'./PhotoDuplicateModal':{PhotoDuplicateModal:'PhotoDuplicateModal'},
      '@/lib/site-photos-cloud':{
        listPhotos:()=>new Promise(yes=>{resolveList=yes;}),
        photoStorageUsage:async()=>{usageCalls++;return null;},
        photoArchive:()=>undefined,
        pendingArchive:async()=>{pendingCalls++;return null;},
        archiveDelay:()=>null,
        latestDeletedBatch:()=>[],
      },
    },{window:{location:{href:'https://app.test/photos',search:''},history:{replaceState(){}},addEventListener(){},removeEventListener(){}}});
    const render=()=>{cursor=0;refCursor=0;bucket.effects=[];return api.SitePhotos({site,onWorkPending(){}});};
    // Initial mount (ready=false): only listPhotos starts; usage & pendingArchive wait until ready.
    render();
    bucket.effects[0]();
    bucket.effects[4]();
    bucket.effects[5]();
    assert.equal(usageCalls,0);
    assert.equal(pendingCalls,0);
    // After listPhotos resolves (ready=true, count=1): each runs exactly once.
    resolveList([{id:'p1',siteId:site.id,date:'2026-12-10',building:'101동',floor:'5F',name:'a.jpg',createdAt:100,category:'alform'}]);
    await new Promise(setImmediate);
    render();
    bucket.effects[4]();
    bucket.effects[5]();
    assert.equal(usageCalls,1);
    assert.equal(pendingCalls,1);
  });
  await check('filterLogs matches strength and SummaryCards unifies 4.0°C curing band and decimal volume totals',()=>{
    const logs=[
      {...log,id:'s-1',strength:'30-180',volume:12.3},
      {...log,id:'s-2',strength:'24MPa',volume:4.1},
      {...log,id:'s-3',strength:'27-180',volume:0.2},
      {...log,id:'s-4',strength:'',volume:''},
    ];
    same(data.filterLogs(logs,{...data.emptyLogFilters(),search:'30-180'}).map(l=>l.id),['s-1']);
    same(data.filterLogs(logs,{...data.emptyLogFilters(),search:'24mpa'}).map(l=>l.id),['s-2']);
    const h=uiHarness('components/SummaryCards.tsx','SummaryCards',{
      logs,
      site:{...site,weather_area:{code:'1159063000',label:'서울특별시 동작구 노량진동',nx:59,ny:125}},
      todayWeather:{grid:'59,125',weather:{date:'2026-12-14',temp:3,observedAt:'09:00',min:1,max:7,pop:10,rain:null,popTomorrow:10,rainTomorrow:null,condition:'맑음'},at:1,error:''},
      weatherWarnings:{code:'1159063000',data:{issuedAt:'09:00',warnings:[],previews:[]},error:''},
    });
    const textOf=n=>n==null||typeof n==='boolean'?'':typeof n==='string'||typeof n==='number'?String(n):Array.isArray(n)?n.map(textOf).join(''):textOf(n.props?.children);
    const renderedText=textOf(h.render());
    assert(renderedText.includes('16.6 m³'));
    assert(!renderedText.includes('16.59999'));
    assert(renderedText.includes('0~4°C현재'));
    assert(!renderedText.includes('4~10°C현재'));
  });
  await check('RecordTable reuses SVG symbol icons and progressively mounts large desktop row lists',()=>{
    const all=(n,type)=>!n||typeof n!=='object'?[]:Array.isArray(n)?n.flatMap(x=>all(x,type)):[...(n.type===type?[n]:[]),...all(n.props?.children,type)];
    const manyLogs=Array.from({length:120},(_,i)=>({...log,id:`row-${i+1}`,date:`2026-10-${String((i%28)+1).padStart(2,'0')}`,building:`${101+(i%5)}동`,floor:`${(i%20)+1}F`,weather:['맑음','흐림','비','눈'][i%4]}));
    const h=uiHarness('components/RecordTable.tsx','RecordTable',{logs:manyLogs,site,filters:data.emptyLogFilters(),sort:data.defaultLogSort});
    let tree=h.render();
    // Frame 1 mounts initial 40 rows while keeping full count in toolbar and 1 shared SVG sprite.
    assert.equal(all(tree,'symbol').length,7,'7 shared row icon symbols defined once');
    const firstRows=all(tree,'tr').filter(r=>String(r.props?.className||'').includes('record-display-row'));
    assert.equal(firstRows.length,40,'initial desktop pass mounts first 40 rows');
    assert.equal(all(firstRows,'use').length,40*4,'each display row uses lightweight <use> references');
    assert(JSON.stringify(tree).includes('120'));
    // Running animation-frame effects expands mounted rows to all 120 logs.
    for(let step=0;step<4;step++){
      h.effects.forEach(fn=>fn());
      tree=h.render();
    }
    const finalRows=all(tree,'tr').filter(r=>String(r.props?.className||'').includes('record-display-row'));
    assert.equal(finalRows.length,120,'all 120 rows mount across animation frames');
  });
  await check('ProgressBuildingNav separates selected building (aria-current) from scroll-centered building (data-in-view)',()=>{
    const all=(n,fn)=>!n||typeof n!=='object'?[]:Array.isArray(n)?n.flatMap(x=>all(x,fn)):[...(fn(n)?[n]:[]),...all(n.props?.children,fn)];
    const buildings=[{id:'b1',label:'101동',summary:''},{id:'b2',label:'102동',summary:''},{id:'b3',label:'103동',summary:''}];
    const h=uiHarness('components/ProgressBuildingNav.tsx','ProgressBuildingNav',{wrapRef:{current:null},buildings,selectedId:'b3'});
    // Default state.active is 0 (b1), while selectedId is b3.
    const chips=all(h.render(),n=>n.type==='button'&&n.props?.['data-building-id']);
    assert.equal(chips[0].props['aria-current'],undefined);
    assert.equal(chips[0].props['data-in-view'],'true');
    assert.equal(chips[2].props['aria-current'],true);
    assert.equal(chips[2].props['data-in-view'],undefined);
  });
  await check('LogWeatherHelperBar omits default explanatory hint copy and toggles button-only vs detail layout',()=>{
    const textOf=n=>n==null||typeof n==='boolean'?'':typeof n==='string'||typeof n==='number'?String(n):Array.isArray(n)?n.map(textOf).join(''):textOf(n.props?.children);
    const todayIso=data.localToday();
    const baseProps={site:{...site,weather_area:{code:'1159063000',label:'서울특별시 동작구 노량진동',nx:59,ny:125}},date:todayIso,minTemp:18,maxTemp:26,weather:'맑음',watering:'',protection:'',todayWeather:{date:todayIso,temp:22,observedAt:'10:00',min:18,max:26,pop:10,rain:null,popTomorrow:10,rainTomorrow:null,condition:'맑음'},weatherError:'',warnings:null,fillLoading:false,fillNotice:'',fillError:'',onFillWeather(){},onApplyChip(){}};
    const normal=uiHarness('components/WeatherCuringHelper.tsx','LogWeatherHelperBar',baseProps).render();
    assert(String(normal.props.className).includes('is-button-only'));
    assert(!textOf(normal).includes('새 일지에'));
    const cold=uiHarness('components/WeatherCuringHelper.tsx','LogWeatherHelperBar',{...baseProps,minTemp:-2,maxTemp:3,todayWeather:{...baseProps.todayWeather,min:-2,max:3,temp:1}}).render();
    assert(String(cold.props.className).includes('has-detail'));
    assert(String(cold.props.className).includes('is-cold'));
  });
  await check('SummaryCards sorts member counts descending, toggles mobile 외 N종 expansion, and keeps rain amount non-breaking',()=>{
    const all=(n,fn)=>!n||typeof n!=='object'?[]:Array.isArray(n)?n.flatMap(x=>all(x,fn)):[...(fn(n)?[n]:[]),...all(n.props?.children,fn)];
    const textOf=n=>n==null||typeof n==='boolean'?'':typeof n==='string'||typeof n==='number'?String(n):Array.isArray(n)?n.map(textOf).join(''):textOf(n.props?.children);
    const logs=[
      {...log,id:'m1',member_type:'기타'},
      {...log,id:'m2',member_type:'슬래브'},
      {...log,id:'m3',member_type:'슬래브'},
      {...log,id:'m4',member_type:'슬래브'},
      {...log,id:'m5',member_type:'벽체'},
      {...log,id:'m6',member_type:'벽체'},
      {...log,id:'m7',member_type:'기초'},
    ];
    const h=uiHarness('components/SummaryCards.tsx','SummaryCards',{
      logs,
      site:{...site,weather_area:{code:'1159063000',label:'서울특별시 동작구 노량진동',nx:59,ny:125}},
      todayWeather:{grid:'59,125',weather:{date:'2026-12-14',temp:6,observedAt:'09:00',min:2,max:10,pop:60,rain:{label:'비',amount:'1mm 미만'},popTomorrow:40,rainTomorrow:{label:'비',amount:'1mm 미만'},condition:'비'},at:1,error:''},
      weatherWarnings:{code:'1159063000',data:{issuedAt:'09:00',warnings:[],previews:[]},error:''},
      onSelectMember(){},
    });
    let tree=h.render();
    assert(textOf(tree).includes('1mm\u00A0미만'));
    const compactBefore=all(tree,n=>n.type==='button'&&String(n.props?.className||'').includes('summary-compact-member')).map(b=>textOf(b));
    same(compactBefore,['슬래브 3','벽체 2']);
    const moreBtn=all(tree,n=>n.type==='button'&&String(n.props?.className||'').includes('summary-compact-more'))[0];
    assert(moreBtn);
    assert.equal(moreBtn.props['aria-expanded'],false);
    assert.equal(textOf(moreBtn),'외 2종 ▾');
    moreBtn.props.onClick();
    tree=h.render();
    const compactAfter=all(tree,n=>n.type==='button'&&String(n.props?.className||'').includes('summary-compact-member')).map(b=>textOf(b));
    same(compactAfter,['슬래브 3','벽체 2','기타 1','기초 1']);
    const collapseBtn=all(tree,n=>n.type==='button'&&String(n.props?.className||'').includes('summary-compact-more'))[0];
    assert.equal(collapseBtn.props['aria-expanded'],true);
    assert.equal(textOf(collapseBtn),'접기 ▴');
  });
  await check('site-photos-queue enforces 7-day TTL, 30-item cap, fallback without IDB, and SitePhotos renders persistent retry queue with reconnect badge',async()=>{
    const q=load('lib/site-photos-queue.ts');
    const now=1_700_000_000_000;
    const pruned=q.pruneExpiredQueueItems([{id:'old',failedAt:now-q.PHOTO_RETRY_TTL_MS-1},{id:'fresh',failedAt:now-1000}],now);
    same(pruned.active.map(x=>x.id),['fresh']);
    same(pruned.expired.map(x=>x.id),['old']);
    const many=Array.from({length:35},(_,i)=>({id:`q${i}`,failedAt:now+i}));
    const capped=q.capQueueItems(many);
    assert.equal(capped.kept.length,30);
    assert.equal(capped.dropped.length,5);
    assert.equal(capped.kept[0].id,'q5');
    same(await q.loadQueuedUploads('site-x'),[]);
    assert.equal(await q.saveQueuedUploads('site-x',[]),true);

    // SitePhotos integration: restore queued items, show reconnect badge, remove one, clear all.
    const all=(n,fn)=>!n||typeof n!=='object'?[]:Array.isArray(n)?n.flatMap(x=>all(x,fn)):[...(fn(n)?[n]:[]),...all(n.props?.children,fn)];
    const textOf=n=>n==null||typeof n==='boolean'?'':typeof n==='string'||typeof n==='number'?String(n):Array.isArray(n)?n.map(textOf).join(''):textOf(n.props?.children);
    const removedIds=[];let clearedSite='';
    const listeners=new Map();
    const queuedItems=[
      {id:'q-1',siteId:site.id,file:{name:'IMG_101.jpg',size:204800,type:'image/jpeg',lastModified:now},error:'네트워크 오류 (Failed to fetch)',meta:{iso:'2026-12-14',building:'101동',floor:'5F',detailValue:'',vault:'alform'},failedAt:now-2000},
      {id:'q-2',siteId:site.id,file:{name:'IMG_102.jpg',size:512000,type:'image/jpeg',lastModified:now},error:'503 일시 오류',meta:{iso:'2026-12-14',building:'101동',floor:'6F',detailValue:'',vault:'alform'},failedAt:now-1000},
    ];
    let cursor=0,refCursor=0;const states=[],refs=[];const bucket={effects:[]};
    const react={useState(initial){const i=cursor++;if(!(i in states))states[i]=typeof initial==='function'?initial():initial;return [states[i],v=>{states[i]=typeof v==='function'?v(states[i]):v;}];},useEffect(fn){bucket.effects.push(fn);},useMemo(fn){return fn();},useRef(v){return refs[refCursor++] ||= {current:v};}};
    const jsx=(type,props)=>({type,props});
    const api=load('components/SitePhotos.tsx',{
      react,'@/lib/event-log':eventLogStub,'react/jsx-runtime':{jsx,jsxs:jsx},
      '@/lib/date-only':load('lib/date-only.ts'),'@/lib/floor':load('lib/floor.ts'),'@/lib/photo-zip':load('lib/photo-zip.ts'),
      '@/lib/photo-vaults':load('lib/photo-vaults.ts'),'@/lib/cloud-storage':{cloudStorageEnabled:()=>true},
      './ConfirmDialog':{askConfirm:async()=>true},'./PhotoDuplicateModal':{PhotoDuplicateModal:'PhotoDuplicateModal'},
      '@/lib/photo-duplicate':load('lib/photo-duplicate.ts'),'@/lib/clipboard-images':load('lib/clipboard-images.ts'),
      '@/lib/site-photos-cloud':{listPhotos:async()=>[],photoStorageUsage:async()=>null,photoArchive:()=>undefined,pendingArchive:async()=>null,archiveDelay:()=>null,latestDeletedBatch:()=>[]},
      '@/lib/site-photos-queue':{...q,loadQueuedUploads:async()=>queuedItems,removeQueuedUpload:async id=>{removedIds.push(id);return true;},clearQueuedUploads:async sid=>{clearedSite=sid;return true;}},
    },{window:{location:{search:''},addEventListener:(t,fn)=>listeners.set(t,fn),removeEventListener:t=>listeners.delete(t)},navigator:{onLine:true},URLSearchParams});
    const render=()=>{cursor=0;refCursor=0;bucket.effects=[];return api.SitePhotos({site,onWorkPending(){}});};
    render();
    bucket.effects[0]();
    bucket.effects[7]();
    await new Promise(r=>setTimeout(r,0));
    let tree=render();
    const bar=all(tree,n=>n.type==='div'&&String(n.props?.className||'').includes('photo-retry-bar'))[0];
    assert(bar,'restored queue renders retry bar');
    assert(textOf(bar).includes('미전송 2장 대기'));
    assert(textOf(bar).includes('네트워크 오류 (Failed to fetch)'));
    // Simulate offline -> online recovery.
    listeners.get('offline')();
    tree=render();
    assert(textOf(tree).includes('오프라인'));
    assert.equal(all(tree,n=>n.type==='button'&&String(n.props?.className||'').includes('photo-retry-run'))[0].props.disabled,true);
    listeners.get('online')();
    tree=render();
    assert(textOf(tree).includes('온라인 연결 복구됨'));
    assert.equal(all(tree,n=>n.type==='button'&&String(n.props?.className||'').includes('photo-retry-run'))[0].props.disabled,false);
    // Remove single item.
    const removeBtns=all(tree,n=>n.type==='button'&&String(n.props?.className||'').includes('photo-retry-remove'));
    assert.equal(removeBtns.length,2);
    removeBtns[0].props.onClick();
    same(removedIds,['q-1']);
    tree=render();
    assert(textOf(tree).includes('미전송 1장 대기'));
    // Clear all remaining.
    all(tree,n=>n.type==='button'&&String(n.props?.className||'').includes('photo-retry-dismiss'))[0].props.onClick();
    assert.equal(clearedSite,site.id);
    tree=render();
    assert.equal(all(tree,n=>n.type==='div'&&String(n.props?.className||'').includes('photo-retry-bar')).length,0);
  });
  await check('SitePhotos viewer loads direct presigned URL without thumbnail preview, recovers on error, and preloads neighbors',async()=>{
    const all=(n,fn)=>!n||typeof n!=='object'?[]:Array.isArray(n)?n.flatMap(x=>all(x,fn)):[...(fn(n)?[n]:[]),...all(n.props?.children,fn)];
    let bucket={states:[],refs:[],effects:[]},cursor=0,refCursor=0;
    const react={
      useState(initial){const i=cursor++;if(!(i in bucket.states))bucket.states[i]=typeof initial==='function'?initial():initial;return [bucket.states[i],v=>{bucket.states[i]=typeof v==='function'?v(bucket.states[i]):v;}];},
      useRef(v){return bucket.refs[refCursor++] ||= {current:v};},
      useEffect(fn){bucket.effects.push(fn);},
    };
    react.default=react;react.Fragment='Fragment';
    const jsx=(type,props)=>({type,props});
    const p1={id:'vp1',siteId:site.id,date:'2026-12-16',building:'101동',floor:'5F',name:'first.jpg',size:100,createdAt:1000};
    const p2={id:'vp2',siteId:site.id,date:'2026-12-16',building:'101동',floor:'5F',name:'second.jpg',size:100,createdAt:2000};
    const prefetchedOriginals=[], preloadedNeighbors=[], cachedViewerCalls=[];
    let origUrlCalls=0;
    const api=load('components/SitePhotos.tsx',{
      react,'@/lib/event-log':eventLogStub,'react/jsx-runtime':{jsx,jsxs:jsx,Fragment:'Fragment'},
      '@/lib/date-only':load('lib/date-only.ts'),'@/lib/floor':load('lib/floor.ts'),'@/lib/photo-zip':load('lib/photo-zip.ts'),
      '@/lib/photo-duplicate':load('lib/photo-duplicate.ts'),'@/lib/clipboard-images':load('lib/clipboard-images.ts'),
      '@/lib/photo-vaults':load('lib/photo-vaults.ts'),'@/lib/cloud-storage':{cloudStorageEnabled:()=>true},
      './ConfirmDialog':{askConfirm:async()=>true},'./PhotoDuplicateModal':{PhotoDuplicateModal:'PhotoDuplicateModal'},
      '@/lib/site-photos-cloud':{
        listPhotos:async()=>[p1,p2],
        photoBlob:async()=>({size:10}),
        photoOriginalUrl:async(_p,opts)=>{origUrlCalls++;return {url:opts?.refreshRow?'https://s3.test/reduced-2048.jpg':'https://s3.test/original.jpg',revoke:false};},
        cachePhotoViewerFromUrl:async(p,u)=>{cachedViewerCalls.push([p.id,u]);},
        prefetchPhotoThumbnails:async()=>{},
        prefetchPhotoViewerUrls:async list=>{prefetchedOriginals.push(list.map(p=>p.id));},
        preloadPhotoOriginals:async list=>{preloadedNeighbors.push(list.map(p=>p.id));},
        photoStorageUsage:async()=>null,photoArchive:()=>undefined,pendingArchive:async()=>null,archiveDelay:()=>null,latestDeletedBatch:()=>[],
      },
    },{URL:{createObjectURL:()=>'blob:thumb-fast',revokeObjectURL(){}},window:{location:{href:'https://app.test/photos',search:''},history:{replaceState(){}},addEventListener(){},removeEventListener(){}},setTimeout,clearTimeout});

    // 1) Group expand triggers prefetchPhotoViewerUrls, and viewer open triggers preloadPhotoOriginals for next photo.
    const renderSite=()=>{cursor=0;refCursor=0;bucket.effects=[];return api.SitePhotos({site,onWorkPending(){}});};
    renderSite();
    bucket.effects[0]();
    await new Promise(r=>setImmediate(r));
    let tree=renderSite();
    all(tree,n=>n.type==='button'&&n.props?.children==='보기')[0].props.onClick();
    same(prefetchedOriginals,[['vp1','vp2']]);
    tree=renderSite();
    all(tree,n=>n.type===api.PhotoImage&&n.props?.photo?.id==='vp1')[0].props.onOpen();
    renderSite();
    bucket.effects[bucket.effects.length-2]();
    same(preloadedNeighbors,[['vp2']]);

    // 2) Thumbnail hover debounces preload (150ms), cancels on quick leave, and touchStart preloads immediately.
    preloadedNeighbors.length=0;
    bucket={states:[],refs:[],effects:[]};
    const renderThumbBtn=()=>{cursor=0;refCursor=0;bucket.effects=[];return api.PhotoImage({photo:p1,onOpen(){}});};
    let thumbTree=renderThumbBtn();
    const thumbBtn=all(thumbTree,n=>n.type==='button'&&n.props?.className==='photo-thumb')[0];
    thumbBtn.props.onPointerEnter({pointerType:'mouse'});
    thumbBtn.props.onPointerLeave();
    await new Promise(r=>setTimeout(r,170));
    assert.equal(preloadedNeighbors.length,0,'quick hover leave cancels preload');
    thumbBtn.props.onPointerEnter({pointerType:'mouse'});
    await new Promise(r=>setTimeout(r,170));
    same(preloadedNeighbors,[['vp1']]);
    thumbBtn.props.onTouchStart();
    same(preloadedNeighbors,[['vp1'],['vp1']]);

    // 3) PhotoImage viewer delays spinner by 150ms, recovers once onError, fades in original onLoad, and caches viewer disk copy.
    bucket={states:[],refs:[],effects:[]};
    const renderViewerImg=()=>{cursor=0;refCursor=0;bucket.effects=[];return api.PhotoImage({photo:p1,original:true,onToggleZoom(){}});};
    renderViewerImg();
    bucket.effects[0]();
    await new Promise(r=>setImmediate(r));
    let imgTree=renderViewerImg();
    let imgs=all(imgTree,n=>n.type==='img');
    assert.equal(imgs.length,1,'does not render blurred thumbnail preview');
    assert.equal(all(imgTree,n=>n.type==='span'&&n.props?.className==='photo-well-spinner').length,0,'spinner stays hidden under 150ms');
    await new Promise(r=>setTimeout(r,170));
    imgTree=renderViewerImg();
    imgs=all(imgTree,n=>n.type==='img');
    assert.equal(all(imgTree,n=>n.type==='span'&&n.props?.className==='photo-well-spinner'&&n.props?.role==='status').length,1,'spinner appears after 150ms');
    assert.equal(imgs[0].props.src,'https://s3.test/original.jpg');
    assert.equal(imgs[0].props.crossOrigin,'anonymous');
    assert.equal(imgs[0].props.className,'photo-well-preload');
    // Error triggers 1 automatic refreshRow recovery.
    imgs[0].props.onError();
    await new Promise(r=>setImmediate(r));
    imgTree=renderViewerImg();
    imgs=all(imgTree,n=>n.type==='img');
    assert.equal(origUrlCalls,2);
    assert.equal(imgs[0].props.src,'https://s3.test/reduced-2048.jpg');
    // onLoad hides spinner, exposes high-res original with fade-in class, and persists viewer disk cache.
    imgs[0].props.onLoad();
    same(cachedViewerCalls,[['vp1','https://s3.test/reduced-2048.jpg']]);
    imgTree=renderViewerImg();
    imgs=all(imgTree,n=>n.type==='img');
    assert.equal(imgs.length,1);
    assert.equal(all(imgTree,n=>n.type==='span').length,0);
    assert.equal(imgs[0].props.src,'https://s3.test/reduced-2048.jpg');
    assert(String(imgs[0].props.className||'').includes('is-zoom-in'));
    assert(String(imgs[0].props.className||'').includes('photo-well-ready'));
  });
  await check('SitePhotos viewer wheel zoom blocks background page scroll on photo, header/footer, and backdrop',async()=>{
    const all=(n,fn)=>!n||typeof n!=='object'?[]:Array.isArray(n)?n.flatMap(x=>all(x,fn)):[...(fn(n)?[n]:[]),...all(n.props?.children,fn)];
    const css=fs.readFileSync(path.join(root,'app/photos.css'),'utf8');
    assert.match(css,/\.photo-viewer:modal\{[^}]*overscroll-behavior:\s*contain/);
    assert.match(css,/\.photo-viewer::backdrop\{[^}]*overflow:\s*hidden[^}]*overscroll-behavior:\s*contain/);
    let bucket={states:[],refs:[],effects:[]},cursor=0,refCursor=0;
    const react={
      useState(initial){const i=cursor++;if(!(i in bucket.states))bucket.states[i]=typeof initial==='function'?initial():initial;return [bucket.states[i],v=>{bucket.states[i]=typeof v==='function'?v(bucket.states[i]):v;}];},
      useRef(v){return bucket.refs[refCursor++] ||= {current:v};},
      useEffect(fn){bucket.effects.push(fn);},
    };
    react.default=react;react.Fragment='Fragment';
    const jsx=(type,props)=>({type,props});
    const listeners=new Map();
    let wheelOpts=null;
    const p1={id:'w1',siteId:site.id,date:'2026-12-16',building:'101동',floor:'5F',name:'wheel.jpg',size:100,createdAt:1000};
    const api=load('components/SitePhotos.tsx',{
      react,'@/lib/event-log':eventLogStub,'react/jsx-runtime':{jsx,jsxs:jsx,Fragment:'Fragment'},
      '@/lib/date-only':load('lib/date-only.ts'),'@/lib/floor':load('lib/floor.ts'),'@/lib/photo-zip':load('lib/photo-zip.ts'),
      '@/lib/photo-duplicate':load('lib/photo-duplicate.ts'),'@/lib/clipboard-images':load('lib/clipboard-images.ts'),
      '@/lib/photo-vaults':load('lib/photo-vaults.ts'),'@/lib/cloud-storage':{cloudStorageEnabled:()=>false},
      './ConfirmDialog':{askConfirm:async()=>true},'./PhotoDuplicateModal':{PhotoDuplicateModal:'PhotoDuplicateModal'},
      '@/lib/site-photos-cloud':{
        listPhotos:async()=>[p1],photoBlob:async()=>({size:10}),
        photoStorageUsage:async()=>null,photoArchive:()=>undefined,pendingArchive:async()=>null,archiveDelay:()=>null,latestDeletedBatch:()=>[],
      },
    },{window:{
      location:{href:'https://app.test/photos',search:''},
      history:{replaceState(){}},
      addEventListener(type,fn,opts){listeners.set(type,fn);if(type==='wheel')wheelOpts=opts;},
      removeEventListener(type,fn){if(listeners.get(type)===fn)listeners.delete(type);},
    }});
    bucket.states=[ [p1], true ];
    const renderSite=()=>{cursor=0;refCursor=0;bucket.effects=[];return api.SitePhotos({site,onWorkPending(){}});};
    let tree=renderSite();
    all(tree,n=>n.type==='button'&&n.props?.children==='보기')[0].props.onClick();
    tree=renderSite();
    all(tree,n=>n.type===api.PhotoImage&&n.props?.photo?.id==='w1')[0].props.onOpen();
    tree=renderSite();
    const viewerDlg=all(tree,n=>n.type==='dialog'&&n.props?.className==='photo-viewer')[0];
    const wellEl=all(viewerDlg,n=>n.type==='div'&&String(n.props?.className||'').startsWith('photo-well'))[0];
    const stageChild={id:'stage-child'};
    const fakeWell={
      getBoundingClientRect:()=>({left:0,top:0,width:800,height:600}),
      contains:node=>node===fakeWell||node===stageChild,
    };
    const fakeDlg={
      scrollTop:0,scrollHeight:600,clientHeight:600,
      getBoundingClientRect:()=>({left:50,top:50,width:900,height:700,right:950,bottom:750}),
    };
    viewerDlg.props.ref.current=fakeDlg;
    wellEl.props.ref.current=fakeWell;
    const cleanup=bucket.effects[8]();
    assert.equal(wheelOpts?.passive,false,'viewer wheel listener must be non-passive');
    const onWheel=listeners.get('wheel');
    assert(typeof onWheel==='function','window wheel listener attached while viewer is open');
    const fireWheel=(overrides)=>{
      let prevented=false;
      onWheel({deltaY:0,clientX:400,clientY:300,ctrlKey:false,target:fakeWell,preventDefault(){prevented=true;},...overrides});
      return prevented;
    };
    // 1) Wheel over photo zooms and prevents page scroll
    assert.equal(fireWheel({deltaY:-100,target:stageChild}),true);
    tree=renderSite();
    const pct=()=>all(tree,n=>n.type==='button'&&n.props?.['aria-label']==='배율 100% 맞춤')[0].props.children;
    assert.equal(JSON.stringify(pct()),JSON.stringify([135,'%']));
    // 2) Horizontal wheel (deltaY=0) prevents page scroll without shrinking zoom
    assert.equal(fireWheel({deltaY:0,target:fakeWell}),true);
    tree=renderSite();
    assert.equal(JSON.stringify(pct()),JSON.stringify([135,'%']));
    // 3) Wheel over backdrop or header/footer prevents page scroll without changing zoom
    assert.equal(fireWheel({deltaY:120,target:fakeDlg,clientX:10,clientY:10}),true);
    tree=renderSite();
    assert.equal(JSON.stringify(pct()),JSON.stringify([135,'%']));
    // 4) Overflowing dialog allows internal scroll inside bounds, blocks at boundary and on backdrop
    fakeDlg.scrollHeight=900;fakeDlg.scrollTop=0;
    assert.equal(fireWheel({deltaY:100,target:fakeDlg,clientX:200,clientY:100}),false,'allow scrolling dialog down when room remains');
    assert.equal(fireWheel({deltaY:-100,target:fakeDlg,clientX:200,clientY:100}),true,'block upward scroll at top boundary');
    assert.equal(fireWheel({deltaY:100,target:fakeDlg,clientX:10,clientY:10}),true,'block scroll on backdrop outside dialog');
    cleanup();
    assert.equal(listeners.has('wheel'),false,'wheel listener removed on cleanup');

    // 5) ZIP download dialog blocks background scroll while allowing internal scrollable list/body
    assert.match(css,/\.photo-zip-dialog:modal\{[^}]*overscroll-behavior:\s*contain/);
    assert.match(css,/\.photo-zip-dialog::backdrop\{[^}]*overflow:\s*hidden[^}]*overscroll-behavior:\s*contain/);
    assert.match(css,/\.photo-zip-tree-list\{[^}]*overscroll-behavior:\s*contain/);
    viewerDlg.props.onClose();
    tree=renderSite();
    const zipOpenBtn=all(tree,n=>n.type==='button'&&String(n.props?.className||'').includes('photo-zip-open-btn'))[0];
    zipOpenBtn.props.onClick();
    tree=renderSite();
    const zipDlgNode=all(tree,n=>n.type==='dialog'&&n.props?.className==='photo-zip-dialog')[0];
    const fakeZipDlg={
      scrollTop:0,scrollHeight:500,clientHeight:500,scrollLeft:0,scrollWidth:500,clientWidth:500,
      parentElement:null,
      getBoundingClientRect:()=>({left:100,top:100,width:580,height:500,right:680,bottom:600}),
    };
    const fakeTreeList={
      scrollTop:0,scrollHeight:480,clientHeight:240,scrollLeft:0,scrollWidth:400,clientWidth:400,
      parentElement:fakeZipDlg,
    };
    const fakeTreeItem={parentElement:fakeTreeList};
    zipDlgNode.props.ref.current=fakeZipDlg;
    const zipCleanup=bucket.effects[8]();
    const onZipWheel=listeners.get('wheel');
    assert(typeof onZipWheel==='function','window wheel listener attached while ZIP dialog is open');
    const fireZipWheel=(overrides)=>{
      let prevented=false;
      onZipWheel({deltaY:0,deltaX:0,clientX:300,clientY:300,ctrlKey:false,target:fakeZipDlg,preventDefault(){prevented=true;},...overrides});
      return prevented;
    };
    assert.equal(fireZipWheel({deltaY:100,target:fakeTreeItem}),false,'allow scrolling ZIP tree list down when room remains');
    assert.equal(fireZipWheel({deltaY:-100,target:fakeTreeItem}),true,'block upward scroll at top of ZIP tree list');
    fakeTreeList.scrollTop=240;
    assert.equal(fireZipWheel({deltaY:100,target:fakeTreeItem}),true,'block downward scroll at bottom of ZIP tree list');
    assert.equal(fireZipWheel({deltaY:-100,target:fakeTreeItem}),false,'allow scrolling ZIP tree list up when scrolled down');
    assert.equal(fireZipWheel({deltaY:100,target:fakeZipDlg,clientX:20,clientY:20}),true,'block scroll on ZIP dialog backdrop');
    assert.equal(fireZipWheel({deltaY:100,target:fakeZipDlg,clientX:200,clientY:120}),true,'block scroll on non-scrollable ZIP header');
    zipCleanup();
    assert.equal(listeners.has('wheel'),false,'ZIP wheel listener removed on cleanup');
  });
  await check('SitePhotos floor filter sorts floors naturally, narrows list by building/floor, and viewer renders PhotoFilmstrip only for 2+ photos',async()=>{
    const viewerUtil=load('lib/photo-viewer.ts',{
      './photo-vaults':load('lib/photo-vaults.ts'),
      './site-photos-queue':load('lib/site-photos-queue.ts'),
    });
    same(
      ['15F','2F','B1F','B2F','1F','옥상','PH1'].sort(viewerUtil.comparePhotoFloors),
      ['B2F','B1F','1F','2F','15F','옥상','PH1'],
    );
    const all=(n,fn)=>!n||typeof n!=='object'?[]:Array.isArray(n)?n.flatMap(x=>all(x,fn)):[...(fn(n)?[n]:[]),...all(n.props?.children,fn)];
    let bucket={states:[],refs:[],effects:[]},cursor=0,refCursor=0;
    const react={
      useState(initial){const i=cursor++;if(!(i in bucket.states))bucket.states[i]=typeof initial==='function'?initial():initial;return [bucket.states[i],v=>{bucket.states[i]=typeof v==='function'?v(bucket.states[i]):v;}];},
      useRef(v){return bucket.refs[refCursor++] ||= {current:v};},
      useEffect(fn){bucket.effects.push(fn);},
    };
    react.default=react;react.Fragment='Fragment';
    const jsx=(type,props)=>({type,props});
    const list=[
      {id:'f1',siteId:site.id,date:'2026-12-16',building:'101동',floor:'15F',name:'a.jpg',size:100,createdAt:1000},
      {id:'f1b',siteId:site.id,date:'2026-12-16',building:'101동',floor:'15F',name:'a2.jpg',size:100,createdAt:1500},
      {id:'f2',siteId:site.id,date:'2026-12-16',building:'101동',floor:'2F',name:'b.jpg',size:100,createdAt:2000},
      {id:'f3',siteId:site.id,date:'2026-12-16',building:'102동',floor:'B1F',name:'c.jpg',size:100,createdAt:3000},
    ];
    const api=load('components/SitePhotos.tsx',{
      react,'@/lib/event-log':eventLogStub,'react/jsx-runtime':{jsx,jsxs:jsx,Fragment:'Fragment'},
      '@/lib/date-only':load('lib/date-only.ts'),'@/lib/floor':load('lib/floor.ts'),'@/lib/photo-zip':load('lib/photo-zip.ts'),
      '@/lib/photo-duplicate':load('lib/photo-duplicate.ts'),'@/lib/clipboard-images':load('lib/clipboard-images.ts'),
      '@/lib/photo-vaults':load('lib/photo-vaults.ts'),'@/lib/cloud-storage':{cloudStorageEnabled:()=>false},
      './ConfirmDialog':{askConfirm:async()=>true},'./PhotoDuplicateModal':{PhotoDuplicateModal:'PhotoDuplicateModal'},
      '@/lib/site-photos-cloud':{
        listPhotos:async()=>list,photoBlob:async()=>({size:10}),readCachedPhotoThumbnailBlob:()=>({size:5}),
        photoStorageUsage:async()=>null,photoArchive:()=>undefined,pendingArchive:async()=>null,archiveDelay:()=>null,latestDeletedBatch:()=>[],
      },
    },{URL:{createObjectURL:()=>'blob:film',revokeObjectURL(){}},window:{location:{href:'https://app.test/photos',search:''},history:{replaceState(){}},addEventListener(){},removeEventListener(){}}});
    const render=()=>{cursor=0;refCursor=0;bucket.effects=[];return api.SitePhotos({site,onWorkPending(){}});};
    render();
    bucket.effects[0]();
    await new Promise(r=>setImmediate(r));
    let tree=render();
    const floorSelect=()=>all(tree,n=>n.type==='select'&&n.props?.['aria-label']==='층 필터')[0];
    const floorOpts=()=>all(floorSelect(),n=>n.type==='option').map(o=>o.props.value);
    same(floorOpts(),['','B1F','2F','15F']);
    // Selecting 101동 narrows floor options to 2F, 15F.
    const buildingSelect=()=>all(tree,n=>n.type==='select')[1];
    buildingSelect().props.onChange({target:{value:'101동'}});
    tree=render();
    same(floorOpts(),['','2F','15F']);
    // Open 101동 group -> opening f1(15F) limits viewer to same date+building+floor (f1, f1b only; excludes f2 2F).
    all(tree,n=>n.type==='button'&&n.props?.children==='보기')[0].props.onClick();
    tree=render();
    all(tree,n=>n.type===api.PhotoImage&&n.props?.photo?.id==='f1')[0].props.onOpen();
    tree=render();
    const isFilmstrip=n=>typeof n.type==='function'&&n.type.name==='PhotoFilmstrip';
    const stripNode=all(tree,isFilmstrip)[0];
    assert(stripNode,'viewer renders PhotoFilmstrip when 2+ same-floor photos');
    same(stripNode.props.photos.map(p=>p.id),['f1','f1b']);
    assert.equal(stripNode.props.activeId,'f1');
    // On-screen left/right floating buttons step between f1 and f1b.
    const nextWellBtn=()=>all(tree,n=>n.type==='button'&&n.props?.['aria-label']==='다음 사진')[0];
    const prevWellBtn=()=>all(tree,n=>n.type==='button'&&n.props?.['aria-label']==='이전 사진')[0];
    assert(nextWellBtn()&&prevWellBtn(),'viewer renders on-screen prev/next buttons');
    assert.equal(prevWellBtn().props.disabled,true);
    assert.equal(nextWellBtn().props.disabled,false);
    nextWellBtn().props.onClick();
    tree=render();
    assert.equal(all(tree,isFilmstrip)[0].props.activeId,'f1b');
    assert.equal(prevWellBtn().props.disabled,false);
    assert.equal(nextWellBtn().props.disabled,true);
    prevWellBtn().props.onClick();
    tree=render();
    assert.equal(all(tree,isFilmstrip)[0].props.activeId,'f1');
    // Direct PhotoFilmstrip render exposes active/inactive thumb items and invokes onSelect.
    let picked='';
    bucket={states:[],refs:[],effects:[]};cursor=0;refCursor=0;
    const stripTree=api.PhotoFilmstrip({photos:list.slice(0,2),activeId:'f1',onSelect:id=>{picked=id;}});
    const thumbItems=all(stripTree,n=>typeof n.type==='function'&&n.type.name==='PhotoFilmThumb');
    assert.equal(thumbItems.length,2);
    assert.equal(thumbItems[0].props.active,true);
    assert.equal(thumbItems[1].props.active,false);
    thumbItems[1].props.onSelect('f1b');
    assert.equal(picked,'f1b');
    // Narrow to 2F (1 photo) -> hides both PhotoFilmstrip and on-screen prev/next buttons.
    bucket={states:[],refs:[],effects:[]};
    render();
    bucket.effects[0]();
    await new Promise(r=>setImmediate(r));
    tree=render();
    floorSelect().props.onChange({target:{value:'2F'}});
    tree=render();
    assert.equal(all(tree,n=>n.type==='div'&&n.props?.className==='photo-date-row').length,1);
    all(tree,n=>n.type==='button'&&n.props?.children==='보기')[0].props.onClick();
    tree=render();
    all(tree,n=>n.type===api.PhotoImage&&n.props?.photo?.id==='f2')[0].props.onOpen();
    tree=render();
    assert.equal(all(tree,isFilmstrip).length,0,'viewer hides PhotoFilmstrip for single photo');
    assert.equal(all(tree,n=>n.type==='button'&&String(n.props?.className||'').includes('photo-well-nav')).length,0,'viewer hides well nav buttons for single photo');
    // Reset filters restores all 3 floors.
    all(tree,n=>n.type==='button'&&n.props?.children==='필터 초기화')[0].props.onClick();
    tree=render();
    same(floorOpts(),['','B1F','2F','15F']);
  });
  await check('SitePhotos viewer drag and ProgressBuildingNav chip drag guard setPointerCapture NotFoundError',()=>{
    const all=(n,fn)=>!n||typeof n!=='object'?[]:Array.isArray(n)?n.flatMap(x=>all(x,fn)):[...(fn(n)?[n]:[]),...all(n.props?.children,fn)];
    const notFound=Object.assign(new Error("Failed to execute 'setPointerCapture' on 'Element': No active pointer with the given id is found."),{name:'NotFoundError'});

    // 1) SitePhotos viewer drag pan does not throw when setPointerCapture throws NotFoundError.
    let bucket={states:[],refs:[],effects:[]},cursor=0,refCursor=0;
    const react={
      useState(initial){const i=cursor++;if(!(i in bucket.states))bucket.states[i]=typeof initial==='function'?initial():initial;return [bucket.states[i],v=>{bucket.states[i]=typeof v==='function'?v(bucket.states[i]):v;}];},
      useRef(v){return bucket.refs[refCursor++] ||= {current:v};},
      useEffect(fn){bucket.effects.push(fn);},
    };
    react.default=react;react.Fragment='Fragment';
    const jsx=(type,props)=>({type,props});
    const photos=[{id:'p1',siteId:site.id,date:'2026-12-16',building:'101동',floor:'5F',name:'a.jpg',size:100,createdAt:1000}];
    const photoApi=load('components/SitePhotos.tsx',{
      react,'@/lib/event-log':eventLogStub,'react/jsx-runtime':{jsx,jsxs:jsx,Fragment:'Fragment'},
      '@/lib/date-only':load('lib/date-only.ts'),'@/lib/floor':load('lib/floor.ts'),'@/lib/photo-zip':load('lib/photo-zip.ts'),
      '@/lib/photo-duplicate':load('lib/photo-duplicate.ts'),'@/lib/clipboard-images':load('lib/clipboard-images.ts'),
      '@/lib/photo-vaults':load('lib/photo-vaults.ts'),'@/lib/cloud-storage':{cloudStorageEnabled:()=>false},
      './ConfirmDialog':{askConfirm:async()=>true},'./PhotoDuplicateModal':{PhotoDuplicateModal:'PhotoDuplicateModal'},
      '@/lib/site-photos-cloud':{photoArchive:()=>undefined,pendingArchive:async()=>null,archiveDelay:()=>null,latestDeletedBatch:()=>[],photoBlob:async()=>({size:10})},
    },{});
    bucket={states:[photos,true],refs:[],effects:[]};
    const renderPhoto=()=>{cursor=0;refCursor=0;return photoApi.SitePhotos({site,onWorkPending(){}});};
    let tree=renderPhoto();
    all(tree,n=>n.type==='button'&&n.props?.children==='보기')[0].props.onClick();
    tree=renderPhoto();
    all(tree,n=>n.type===photoApi.PhotoImage&&typeof n.props?.onOpen==='function')[0].props.onOpen();
    tree=renderPhoto();
    all(tree,n=>n.type==='button'&&n.props?.['aria-label']==='확대')[0].props.onClick();
    tree=renderPhoto();
    const well=all(tree,n=>n.type==='div'&&String(n.props?.className||'').includes('photo-well'))[0];
    assert.doesNotThrow(()=>{
      well.props.onPointerDown({pointerType:'mouse',button:0,pointerId:9,clientX:100,clientY:100,preventDefault(){},currentTarget:{setPointerCapture(){throw notFound;}}});
    });

    // 2) ProgressBuildingNav chip pointerDown does not throw when setPointerCapture throws NotFoundError.
    bucket={states:[],refs:[],effects:[]};
    const navApi=load('components/ProgressBuildingNav.tsx',{react,'react/jsx-runtime':{jsx,jsxs:jsx,Fragment:'Fragment'}},{});
    const renderNav=()=>{cursor=0;refCursor=0;return navApi.ProgressBuildingNav({
      buildings:[{id:'b1',label:'101동'},{id:'b2',label:'102동'}],
      wrapRef:{current:null},
      canReorder:true,
      onReorder(){},
    });};
    const navTree=renderNav();
    const chipsDiv=all(navTree,n=>n.type==='div'&&n.props?.className==='progress-building-chips')[0];
    chipsDiv.props.ref.current={scrollLeft:0,clientWidth:300,scrollWidth:300};
    const firstChip=all(navTree,n=>n.type==='button'&&n.props?.['data-building-id']==='b1')[0];
    assert.doesNotThrow(()=>{
      firstChip.props.onPointerDown({pointerType:'mouse',button:0,pointerId:7,clientX:50,target:{closest:()=>null},currentTarget:{setPointerCapture(){throw notFound;}}});
    });
  });
  await check('temperature range inversion highlights inputs and warns immediately in PC quick-add, PC inline-edit, and MobileLogSheet',()=>{
    const all=(node,pred)=>!node||typeof node!=='object'?[]:Array.isArray(node)?node.flatMap(n=>all(n,pred)):[...(pred(node)?[node]:[]),...all(node.props?.children,pred)];
    // 1) Shared helper edge cases
    assert.equal(data.isTempRangeInverted(-5,-10),true);
    assert.equal(data.isTempRangeInverted(-10,-5),false);
    assert.equal(data.isTempRangeInverted(0,0),false);
    assert.equal(data.isTempRangeInverted(-0,0),false);
    assert.equal(data.isTempRangeInverted(10.1,10.0),true);
    assert.equal(data.isTempRangeInverted(15,null),false);
    assert.equal(data.isTempRangeInverted(null,-3),false);
    assert.equal(data.isTempRangeInverted(Number.NaN,5),false);
    assert.equal(data.isTempRangeInverted(5,Number.NaN),false);

    // 2) PC quick-add row
    const h=uiHarness('components/RecordTable.tsx','RecordTable',{
      logs:[{...log,id:'row-1',min_temp:5,max_temp:15}],
      site,
      filters:data.emptyLogFilters(),
      sort:data.defaultLogSort,
    });
    const byLabel=(tree,label)=>all(tree,n=>n.type==='input'&&n.props?.['aria-label']===label)[0];
    const tempAlert=(tree)=>all(tree,n=>n.type==='p'&&String(n.props?.className||'').includes('log-temp-range-error'));
    let tree=h.render();
    assert.equal(tempAlert(tree).length,0);
    byLabel(tree,'새 일지 최저온도').props.onChange({target:{value:'10'}});
    byLabel(tree,'새 일지 최고온도').props.onChange({target:{value:'5'}});
    tree=h.render();
    assert.equal(byLabel(tree,'새 일지 최저온도').props['aria-invalid'],true);
    assert.equal(byLabel(tree,'새 일지 최고온도').props['aria-invalid'],true);
    assert(String(byLabel(tree,'새 일지 최저온도').props.className).includes('is-quick-invalid'));
    assert(String(byLabel(tree,'새 일지 최고온도').props.className).includes('is-quick-invalid'));
    assert.equal(tempAlert(tree).length,1);
    assert.equal(tempAlert(tree)[0].props.role,'alert');
    // Partial '-' draft clears warning; negative inversion (-5 > -10) warns; fixing clears.
    byLabel(tree,'새 일지 최저온도').props.onChange({target:{value:'-'}});
    byLabel(tree,'새 일지 최고온도').props.onChange({target:{value:'-5'}});
    tree=h.render();
    assert.equal(byLabel(tree,'새 일지 최저온도').props['aria-invalid'],undefined);
    assert.equal(tempAlert(tree).length,0);
    byLabel(tree,'새 일지 최저온도').props.onChange({target:{value:'-5'}});
    byLabel(tree,'새 일지 최고온도').props.onChange({target:{value:'-10'}});
    tree=h.render();
    assert.equal(byLabel(tree,'새 일지 최저온도').props['aria-invalid'],true);
    assert.equal(tempAlert(tree).length,1);
    byLabel(tree,'새 일지 최고온도').props.onChange({target:{value:'15'}});
    tree=h.render();
    assert.equal(byLabel(tree,'새 일지 최저온도').props['aria-invalid'],undefined);
    assert.equal(tempAlert(tree).length,0);

    // 3) PC inline-edit row
    const editBtn=all(tree,n=>n.type==='button'&&n.props?.['data-log-edit']==='row-1')[0];
    editBtn.props.onClick();
    tree=h.render();
    byLabel(tree,'수정 일지 최저온도').props.onChange({target:{value:'20'}});
    byLabel(tree,'수정 일지 최고온도').props.onChange({target:{value:'10'}});
    tree=h.render();
    assert.equal(byLabel(tree,'수정 일지 최저온도').props['aria-invalid'],true);
    assert.equal(byLabel(tree,'수정 일지 최고온도').props['aria-invalid'],true);
    assert(String(byLabel(tree,'수정 일지 최저온도').props.className).includes('is-temp-invalid'));
    assert(String(byLabel(tree,'수정 일지 최고온도').props.className).includes('is-temp-invalid'));
    assert.equal(tempAlert(tree).length,1);
    all(tree,n=>n.type==='button'&&n.props?.['aria-label']==='취소')[0].props.onClick();
    tree=h.render();
    assert.equal(tempAlert(tree).length,0);

    // 4) MobileLogSheet
    const mob=uiHarness('components/MobileLogSheet.tsx','MobileLogSheet',{
      log:null,
      logs:[],
      site,
      onAdd:async()=>{},
      onUpdate:async()=>{},
      onDelete:async()=>{},
      onClose(){},
    });
    const byId=(t,id)=>all(t,n=>n.props?.id===id)[0];
    let mTree=mob.render();
    assert.equal(byId(mTree,'mobile-log-temp-error'),undefined);
    byId(mTree,'mobile-log-min').props.onChange({target:{value:'12'}});
    byId(mTree,'mobile-log-max').props.onChange({target:{value:'8'}});
    mTree=mob.render();
    assert.equal(byId(mTree,'mobile-log-min').props['aria-invalid'],true);
    assert.equal(byId(mTree,'mobile-log-max').props['aria-invalid'],true);
    assert.equal(byId(mTree,'mobile-log-min').props['aria-describedby'],'mobile-log-temp-error');
    assert.equal(byId(mTree,'mobile-log-max').props['aria-describedby'],'mobile-log-temp-error');
    assert.equal(byId(mTree,'mobile-log-temp-error').props.children,data.TEMP_RANGE_ERROR_MESSAGE);
    byId(mTree,'mobile-log-min').props.onChange({target:{value:'-'}});
    mTree=mob.render();
    assert.equal(byId(mTree,'mobile-log-temp-error'),undefined);
    byId(mTree,'mobile-log-min').props.onChange({target:{value:'8'}});
    mTree=mob.render();
    assert.equal(byId(mTree,'mobile-log-temp-error'),undefined);
    assert.equal(byId(mTree,'mobile-log-min').props['aria-invalid'],undefined);
  });
  await check('MobileLogSheet clears required field errors immediately on non-blank input and copy-latest',async()=>{
    const all=(node,pred)=>!node||typeof node!=='object'?[]:Array.isArray(node)?node.flatMap(n=>all(n,pred)):[...(pred(node)?[node]:[]),...all(node.props?.children,pred)];
    const mob=uiHarness('components/MobileLogSheet.tsx','MobileLogSheet',{
      log:null,
      logs:[{...log,id:'prev-1',building:'102동',floor:'5F'}],
      site,
      onAdd:async()=>{},
      onUpdate:async()=>{},
      onDelete:async()=>{},
      onClose(){},
    });
    const byId=(t,id)=>all(t,n=>n.props?.id===id)[0];
    let tree=mob.render();
    await all(tree,n=>n.type==='form')[0].props.onSubmit({preventDefault(){}});
    tree=mob.render();
    assert.equal(byId(tree,'mobile-log-building').props['aria-invalid'],true);
    assert.equal(byId(tree,'mobile-log-floor').props['aria-invalid'],true);
    assert(byId(tree,'mobile-log-building-error'));
    assert(byId(tree,'mobile-log-floor-error'));
    // Whitespace-only keeps the error.
    byId(tree,'mobile-log-building').props.onChange({target:{value:'   '}});
    tree=mob.render();
    assert.equal(byId(tree,'mobile-log-building').props['aria-invalid'],true);
    assert(byId(tree,'mobile-log-building-error'));
    // Typing a real value clears only building, keeping floor invalid.
    byId(tree,'mobile-log-building').props.onChange({target:{value:'101동'}});
    tree=mob.render();
    assert.equal(byId(tree,'mobile-log-building').props['aria-invalid'],undefined);
    assert.equal(byId(tree,'mobile-log-building-error'),undefined);
    assert.equal(byId(tree,'mobile-log-floor').props['aria-invalid'],true);
    // Copy-latest fills floor and clears the remaining error.
    all(tree,n=>n.type==='button'&&String(n.props?.className||'').includes('mobile-log-copy-btn'))[0].props.onClick();
    tree=mob.render();
    assert.equal(byId(tree,'mobile-log-floor').props['aria-invalid'],undefined);
    assert.equal(byId(tree,'mobile-log-floor-error'),undefined);
  });
  console.log(`${count} upgrade checks passed; no network or real browser storage writes.`);
})().catch(error=>{console.error(error);process.exitCode=1;});


