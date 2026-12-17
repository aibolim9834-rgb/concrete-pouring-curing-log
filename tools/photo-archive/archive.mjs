// 알폼핀 원본 보관 — runs on the office PC only (Windows Task Scheduler: every day 19:00 and at sign-in).
//  1. Finds photos whose original is still on the server (site_photos.archived_at is null, not marked deleted).
//  2. Finds the archive SSD by its volume serial (any drive letter) and saves each original to
//     <SSD>\<folder>\<현장명>\<YYYY-MM-DD>\<동 층>_<파일 이름>, then checks the saved file against the server hash.
//  3. Uploads a copy at most 2048px on the long side (JPEG 85) via presigned Neon Object Storage URL and asks
//     /api/archive-site-photo to point the photo at that copy and remove the original.
// Settings and the secret live in %LOCALAPPDATA%\concrete-pouring-curing-log-photo-archive\config.json (never in the repository);
// the log is archive.log in the same folder.
// Each run first saves the 현장 자료 백업 (site-backup.mjs) next to the photo folder: <SSD>\이도형\concrete-pouring-curing-log 보관\concrete-pouring-curing-log 현장 자료 백업.
// Options: --dry-run lists what would be archived without changing anything (no backup either); --limit N handles at most
// N photos; --backup-only saves the 현장 자료 백업 and stops.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import sharp from 'sharp';
import { archiveParts, numbered } from './naming.mjs';
import { findVolume, serialLabel } from './drive.mjs';
import { BACKUP_FOLDER, buildSiteBackups, readTablesFromApi, writeSiteBackups } from './site-backup.mjs';

const HOME = path.join(process.env.LOCALAPPDATA ?? '', 'concrete-pouring-curing-log-photo-archive');
const LOG = path.join(HOME, 'archive.log'), LOCK = path.join(HOME, 'archive.lock');
const args = process.argv.slice(2), dryRun = args.includes('--dry-run'), backupOnly = args.includes('--backup-only');
const limitAt = args.indexOf('--limit'), limit = limitAt >= 0 ? Number(args[limitAt + 1]) : Infinity;
const sha = buf => crypto.createHash('sha256').update(buf).digest('hex');
const md5 = buf => crypto.createHash('md5').update(buf).digest('hex');
const mb = n => (n / 1048576).toFixed(2);

function log(line) {
  const entry = `${new Date().toLocaleString('sv-SE')} ${line}`;
  console.log(entry);
  try {
    if (fs.existsSync(LOG) && fs.statSync(LOG).size > 2 * 1048576) fs.renameSync(LOG, `${LOG}.1`);
    fs.appendFileSync(LOG, entry + '\n');
  } catch { /* the console line is still there */ }
}

// The 19:00 run and a sign-in run can overlap; the second one skips. A lock older than 3 hours is a crashed run.
function takeLock() {
  try { fs.writeFileSync(LOCK, String(process.pid), { flag: 'wx' }); return true; }
  catch {
    if (Date.now() - fs.statSync(LOCK).mtimeMs > 3 * 3600_000) { fs.rmSync(LOCK, { force: true }); return takeLock(); }
    return false;
  }
}

async function downloadFromNeonStorage(appUrl, objectPath) {
  const qs = new URLSearchParams({ path: objectPath });
  const preRes = await fetch(`${appUrl}/api/storage/presign-download?${qs.toString()}`);
  const preBody = await preRes.json().catch(() => null);
  if (!preRes.ok || !preBody?.url) throw Error('다운로드 주소를 받지 못했습니다 ' + (preBody?.error?.message ?? preRes.status));
  const res = await fetch(preBody.url);
  if (!res.ok) throw Error(`원본을 내려받지 못했습니다 (${res.status})`);
  return Buffer.from(await res.arrayBuffer());
}

async function uploadToNeonStorage(appUrl, objectPath, buf, contentType) {
  const preRes = await fetch(`${appUrl}/api/storage/presign-upload`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path: objectPath, contentType, size: buf.length }),
  });
  const preBody = await preRes.json().catch(() => null);
  if (!preRes.ok || !preBody) throw Error('업로드 주소를 받지 못했습니다 ' + (preBody?.error?.message ?? preRes.status));
  const expectedMd5 = md5(buf);
  if (preBody.exists) {
    if (preBody.etag && preBody.etag !== expectedMd5) throw Error('이미 존재하는 2048px 사진의 해시가 다릅니다');
    return;
  }
  if (!preBody.url) throw Error('업로드 주소가 비어 있습니다');
  const putRes = await fetch(preBody.url, { method: 'PUT', headers: { 'Content-Type': contentType }, body: buf });
  if (!putRes.ok) throw Error(`2048px 사진을 올리지 못했습니다 (${putRes.status})`);
  const etag = (putRes.headers.get('etag') ?? '').replace(/^"|"$/g, '').toLowerCase();
  if (etag && etag !== expectedMd5) throw Error('올린 2048px 사진의 ETag가 일치하지 않습니다');
}

async function main() {
  const c = JSON.parse(fs.readFileSync(path.join(HOME, 'config.json'), 'utf8'));
  // The SSD is found by its volume serial, so a changed drive letter does not matter; config.root is the older fixed path.
  if (c.volumeSerial) {
    const drive = findVolume(c.volumeSerial, p => fs.statSync(p));
    if (!drive) { log(`보관 SSD(볼륨 ${serialLabel(c.volumeSerial)})가 연결되어 있지 않습니다. 다음 실행 때 다시 시도합니다.`); return 0; }
    c.root = path.join(drive, c.folder);
    if (drive !== 'D:\\') log(`보관 SSD가 ${drive.slice(0, 2)} 드라이브로 연결되어 있어 그곳에 저장합니다.`);
  }
  // The folder itself is never created here, so a wrong drive cannot quietly receive the originals.
  if (!fs.existsSync(c.root) || !fs.statSync(c.root).isDirectory()) {
    log(`보관 폴더가 없습니다(${c.root}). 외장 SSD 연결을 확인하세요. 다음 실행 때 다시 시도합니다.`);
    return 0;
  }
  const appUrl = (c.appUrl || 'https://concrete-pouring-curing-log.vercel.app').replace(/\/$/, '');

  // 현장 자료 백업 first: it is small, and a photo failure later must not cost the day's backup (nor the reverse).
  let backupFailed = false;
  if (!dryRun) {
    const backupRoot = path.join(path.dirname(c.root), BACKUP_FOLDER);
    try {
      const at = new Date();
      const results = writeSiteBackups(backupRoot, buildSiteBackups(await readTablesFromApi(appUrl, c.archiveSecret), at.toISOString(), new URL(appUrl).host), at, fs);
      const saved = results.filter(r => r.saved);
      log(`현장 자료 백업: 현장 ${results.length}곳 확인, 바뀐 현장 ${saved.length}곳 저장${saved.length ? ` (${saved.map(r => `${r.site} 일지 ${r.counts.logs}건·현황 ${r.counts.progress}·사진 ${r.counts.photos}장`).join(', ')})` : ''} → ${backupRoot}`);
    } catch (e) { backupFailed = true; log(`현장 자료 백업 실패: ${e?.message ?? e}. 다음 실행 때 다시 시도합니다.`); }
  }
  if (backupOnly) return backupFailed ? 1 : 0;
  const callArchive = async body => {
    const res = await fetch(`${appUrl}/api/archive-site-photo`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-archive-secret': c.archiveSecret },
      body: JSON.stringify(body),
    });
    const raw = await res.text();
    let data; try { data = JSON.parse(raw); } catch { data = { error: raw }; }
    return { status: res.status, ...data };
  };

  if (!dryRun) {
    const retry = await callArchive({ action: 'retry_removals' });
    if (retry.status !== 200) throw Error(`보관 함수 호출 실패 ${retry.status}: ${retry.error}`);
    if (retry.pending) log(`지난번에 지우지 못한 서버 원본 ${retry.pending}개 중 ${retry.removed}개를 지웠습니다.`);
  }

  const sitesRes = await fetch(`${appUrl}/api/db/sites`);
  const sitesBody = await sitesRes.json().catch(() => null);
  if (!sitesRes.ok || !Array.isArray(sitesBody?.data)) throw Error('현장 목록을 불러오지 못했습니다: ' + (sitesBody?.error?.message ?? sitesRes.status));
  const siteName = new Map(sitesBody.data.map(s => [s.id, s.name]));
  const photosRes = await fetch(`${appUrl}/api/db/photos?mode=unarchived`);
  const photosBody = await photosRes.json().catch(() => null);
  if (!photosRes.ok || !Array.isArray(photosBody?.data)) throw Error('사진 목록을 불러오지 못했습니다: ' + (photosBody?.error?.message ?? photosRes.status));
  const rows = photosBody.data;
  // Photos marked deleted are left alone; the daily purge removes them, and a restored one is picked up next time.
  const todo = rows.filter(r => typeof r.metadata?.deletedAt !== 'number').slice(0, limit);
  log(`${dryRun ? '[미리보기] ' : ''}보관할 원본 ${todo.length}장 (서버에 원본이 있는 사진 ${rows.length}장 중 삭제 표시 제외)`);

  let done = 0, failed = 0, saved = 0;
  for (const row of todo) {
    const parts = archiveParts(siteName.get(row.site_id) ?? row.site_id, row.metadata);
    const dir = path.join(c.root, ...parts.dir);
    if (dryRun) { log(`[미리보기] ${path.join(dir, parts.file)}`); continue; }
    try {
      const original = await downloadFromNeonStorage(appUrl, row.original_path);
      if (sha(original) !== row.original_hash) throw Error('서버 원본이 올릴 때 기록과 다릅니다');

      // A file already under that name is reused only when it is this very original (a run that stopped half way).
      fs.mkdirSync(dir, { recursive: true });
      let target;
      for (let n = 1; ; n++) {
        target = path.join(dir, n === 1 ? parts.file : numbered(parts.file, n));
        if (!fs.existsSync(target) || sha(fs.readFileSync(target)) === row.original_hash) break;
      }
      if (!fs.existsSync(target)) { fs.writeFileSync(`${target}.part`, original); fs.renameSync(`${target}.part`, target); }
      if (sha(fs.readFileSync(target)) !== row.original_hash) throw Error('보관 폴더에 저장한 파일이 원본과 다릅니다');

      // 업로드 시 브라우저가 이미 2048px 표시용 사본을 함께 올렸다면 서버 검증 후 그대로 승계합니다.
      let result = null;
      let reusedViewerCopy = false;
      if (typeof row.reduced_hash === 'string' && /^[0-9a-f]{64}$/i.test(row.reduced_hash)) {
        const prebuiltPath = `${row.site_id}/${row.id}/reduced-2048-${row.reduced_hash}`;
        const reuseRes = await callArchive({
          action: 'archive',
          id: row.id,
          original_path: row.original_path,
          original_hash: row.original_hash,
          reduced_path: prebuiltPath,
          reduced_hash: row.reduced_hash,
          archive_name: target,
        });
        if (reuseRes.status === 200) {
          result = reuseRes;
          reusedViewerCopy = true;
        } else if (reuseRes.status !== 400) {
          throw Error(`서버에서 바꾸지 못했습니다 ${reuseRes.status} ${reuseRes.error}`);
        }
      }

      if (!result) {
        const reduced = await sharp(original).autoOrient()
          .resize(c.maxLongSide, c.maxLongSide, { fit: 'inside', withoutEnlargement: true })
          .jpeg({ quality: c.jpegQuality }).toBuffer();
        const reducedHash = sha(reduced), reducedPath = `${row.site_id}/${row.id}/reduced-2048-${reducedHash}`;
        await uploadToNeonStorage(appUrl, reducedPath, reduced, 'image/jpeg');

        result = await callArchive({ action: 'archive', id: row.id, original_path: row.original_path, original_hash: row.original_hash, reduced_path: reducedPath, reduced_hash: reducedHash, archive_name: target });
        if (result.status !== 200) throw Error(`서버에서 바꾸지 못했습니다 ${result.status} ${result.error}`);
        saved += original.length - reduced.length;
        log(`보관 ${target} (원본 ${mb(original.length)}MB → 서버 ${mb(reduced.length)}MB${result.removed ? '' : ' · 서버 원본은 다음 실행 때 지웁니다'})`);
      } else if (reusedViewerCopy) {
        saved += original.length;
        log(`보관 ${target} (원본 ${mb(original.length)}MB 제거 · 기존 2048px 사본 유지${result.removed ? '' : ' · 서버 원본은 다음 실행 때 지웁니다'})`);
      }
      done++;
    } catch (e) {
      failed++;
      log(`실패 ${path.join(dir, parts.file)} (${row.id}): ${e?.message ?? e}. 서버 원본은 그대로 두었습니다.`);
    }
  }
  if (!dryRun) log(`끝: 보관 ${done}장, 실패 ${failed}장, 서버 사용량 약 ${(saved / 1048576).toFixed(1)}MB 줄어듦`);
  return failed || backupFailed ? 1 : 0;
}

fs.mkdirSync(HOME, { recursive: true });
if (!takeLock()) { log('다른 보관 작업이 실행 중이라 이번 실행은 건너뜁니다.'); process.exit(0); }
try { process.exitCode = await main(); }
catch (e) { log('중단: ' + (e?.message ?? e)); process.exitCode = 2; }
finally { fs.rmSync(LOCK, { force: true }); }
