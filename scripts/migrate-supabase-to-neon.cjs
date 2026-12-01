// Supabase 스냅샷 JSON -> Neon PostgreSQL 고속 배치 이전 및 100% 체크섬 검증 스크립트
// 사용법: node scripts/migrate-supabase-to-neon.cjs --snapshot <path.json> --branch <neon-branch-name> [--allow-replace]
const fs = require('node:fs');
const crypto = require('node:crypto');
const path = require('node:path');
const { Pool } = require('@neondatabase/serverless');

const args = process.argv.slice(2);
const argVal = flag => {
  const idx = args.indexOf(flag);
  return idx >= 0 ? args[idx + 1] : null;
};
const snapshotPath = argVal('--snapshot');
const branchName = argVal('--branch');
const allowReplace = args.includes('--allow-replace');
const projectId = argVal('--project') || 'misty-firefly-92750903';

if (!snapshotPath || !branchName) {
  console.error('사용법: node scripts/migrate-supabase-to-neon.cjs --snapshot <file.json> --branch <branch-name> [--allow-replace]');
  process.exit(1);
}

const env = Object.fromEntries(
  fs.readFileSync(path.join(__dirname, '../.env.local'), 'utf8')
    .split(/\r?\n/)
    .map(l => l.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*)\s*$/))
    .filter(Boolean)
    .map(m => [m[1], m[2].replace(/^['"]|['"]$/g, '').trim()]),
);

const canonical = value => {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (value && typeof value === 'object') {
    return '{' + Object.keys(value).sort().map(k => JSON.stringify(k) + ':' + canonical(value[k])).join(',') + '}';
  }
  return JSON.stringify(value);
};
const sha = text => crypto.createHash('sha256').update(text).digest('hex');
const tsMs = v => (v == null ? null : Date.parse(v instanceof Date ? v.toISOString() : String(v)));
const dateStr = v => (v == null ? null : (v instanceof Date ? v.toISOString() : String(v)).slice(0, 10));
const numOrNull = v => (v == null || v === '' ? null : Number(v));

function normalizeTable(name, rows) {
  const mapped = rows.map(r => {
    if (name === 'sites') {
      return {
        id: String(r.id), name: String(r.name), code: r.code ?? null, address: r.address ?? null,
        created_at: tsMs(r.created_at), status: String(r.status), closed_at: dateStr(r.closed_at),
        report_options: r.report_options ?? null, weather_area: r.weather_area ?? null,
      };
    }
    if (name === 'pouring_logs') {
      return {
        id: String(r.id), site_id: String(r.site_id), category: r.category ?? null, date: dateStr(r.date),
        building: String(r.building), floor: String(r.floor), member_type: String(r.member_type),
        min_temp: numOrNull(r.min_temp), max_temp: numOrNull(r.max_temp), weather: r.weather ?? null,
        remicon_company: r.remicon_company ?? null, strength: r.strength ?? null, volume: numOrNull(r.volume),
        curing_watering: r.curing_watering ?? null, curing_protection: r.curing_protection ?? null,
        remarks: r.remarks ?? null, created_at: tsMs(r.created_at),
      };
    }
    if (name === 'pouring_progress') {
      return { site_id: String(r.site_id), document: r.document, revision: Number(r.revision) };
    }
    if (name === 'site_photos') {
      return {
        id: String(r.id), site_id: String(r.site_id), metadata: r.metadata,
        original_path: String(r.original_path), thumbnail_path: String(r.thumbnail_path),
        original_hash: String(r.original_hash), archived_at: tsMs(r.archived_at),
        archive_name: r.archive_name ?? null, reduced_hash: r.reduced_hash ?? null,
        original_removal_pending: r.original_removal_pending ?? null,
      };
    }
    return {
      id: Number(r.id), at: tsMs(r.at), happened_at: tsMs(r.happened_at), device: String(r.device),
      site_id: r.site_id ?? null, page: String(r.page), action: String(r.action), outcome: String(r.outcome),
      target: r.target ?? null, message: r.message ?? null, code: r.code ?? null, detail: r.detail ?? null,
      duration_ms: numOrNull(r.duration_ms), online: r.online ?? null, app_version: r.app_version ?? null,
      client: r.client ?? null, trail: r.trail ?? null,
    };
  });
  const key = name === 'pouring_progress' ? 'site_id' : 'id';
  return mapped.sort((a, b) => String(a[key]).localeCompare(String(b[key])));
}

async function batchInsert(client, tableSql, columns, casts, rows, mapRow, extraClause = '', chunkSize = 100) {
  for (let i = 0; i < rows.length; i += chunkSize) {
    const chunk = rows.slice(i, i + chunkSize);
    const params = [];
    const tuples = chunk.map(row => {
      const vals = mapRow(row);
      const placeholders = vals.map((v, idx) => {
        params.push(v);
        return `$${params.length}${casts[idx] || ''}`;
      });
      return `(${placeholders.join(',')})`;
    });
    await client.query(`INSERT INTO ${tableSql} (${columns.join(',')}) ${extraClause} VALUES ${tuples.join(',')}`, params);
  }
}

async function getBranchUri() {
  const h = { Authorization: 'Bearer ' + env.NEON_API_KEY, Accept: 'application/json' };
  const brRes = await fetch(`https://console.neon.tech/api/v2/projects/${projectId}/branches`, { headers: h });
  const brJson = await brRes.json();
  const branch = brJson.branches?.find(b => b.name === branchName);
  if (!branch) throw new Error(`Neon 브랜치를 찾지 못했습니다: ${branchName}`);
  const uriRes = await fetch(
    `https://console.neon.tech/api/v2/projects/${projectId}/connection_uri?branch_id=${branch.id}&database_name=neondb&role_name=neondb_owner`,
    { headers: h },
  );
  const uriJson = await uriRes.json();
  if (!uriJson.uri) throw new Error('Neon connection_uri 조회 실패');
  return uriJson.uri;
}

(async () => {
  const started = Date.now();
  const snapshot = JSON.parse(fs.readFileSync(snapshotPath, 'utf8'));
  const uri = await getBranchUri();
  const pool = new Pool({ connectionString: uri });
  const client = await pool.connect();
  try {
    const schema = fs.readFileSync(path.join(__dirname, '../neon/schema.sql'), 'utf8');
    await client.query(schema);

    await client.query('BEGIN');
    const existingSites = Number((await client.query('SELECT count(*) FROM public.sites')).rows[0].count);
    if (existingSites > 0 && !allowReplace) {
      throw new Error(`대상 Neon 브랜치(${branchName})에 이미 ${existingSites}개 현장이 있습니다. 덮어쓰려면 --allow-replace를 지정하세요.`);
    }
    if (allowReplace) {
      await client.query('TRUNCATE public.client_events, public.site_photos, public.pouring_progress, public.pouring_logs, public.sites RESTART IDENTITY CASCADE');
    }

    await batchInsert(
      client, 'public.sites',
      ['id', 'name', 'code', 'address', 'created_at', 'status', 'closed_at', 'report_options', 'weather_area'],
      ['', '', '', '', '', '', '', '::jsonb', '::jsonb'],
      snapshot.sites,
      r => [r.id, r.name, r.code ?? null, r.address ?? null, r.created_at ?? null, r.status ?? 'active', r.closed_at ?? null, r.report_options == null ? null : JSON.stringify(r.report_options), r.weather_area == null ? null : JSON.stringify(r.weather_area)],
    );
    await batchInsert(
      client, 'public.pouring_logs',
      ['id', 'site_id', 'category', 'date', 'building', 'floor', 'member_type', 'min_temp', 'max_temp', 'weather', 'remicon_company', 'strength', 'volume', 'curing_watering', 'curing_protection', 'remarks', 'created_at'],
      [],
      snapshot.pouring_logs,
      r => [r.id, r.site_id, r.category ?? '1', r.date, r.building, r.floor, r.member_type, r.min_temp ?? null, r.max_temp ?? null, r.weather ?? null, r.remicon_company ?? null, r.strength ?? null, r.volume ?? null, r.curing_watering ?? null, r.curing_protection ?? null, r.remarks ?? null, r.created_at ?? null],
    );
    await batchInsert(
      client, 'public.pouring_progress',
      ['site_id', 'document', 'revision'],
      ['', '::jsonb', ''],
      snapshot.pouring_progress,
      r => [r.site_id, JSON.stringify(r.document), r.revision],
      '', 20,
    );
    await batchInsert(
      client, 'public.site_photos',
      ['id', 'site_id', 'metadata', 'original_path', 'thumbnail_path', 'original_hash', 'archived_at', 'archive_name', 'reduced_hash', 'original_removal_pending'],
      ['', '', '::jsonb', '', '', '', '', '', '', ''],
      snapshot.site_photos,
      r => [r.id, r.site_id, JSON.stringify(r.metadata), r.original_path, r.thumbnail_path, r.original_hash, r.archived_at ?? null, r.archive_name ?? null, r.reduced_hash ?? null, r.original_removal_pending ?? null],
    );
    await batchInsert(
      client, 'public.client_events',
      ['id', 'at', 'happened_at', 'device', 'site_id', 'page', 'action', 'outcome', 'target', 'message', 'code', 'detail', 'duration_ms', 'online', 'app_version', 'client', 'trail'],
      ['', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '::jsonb'],
      snapshot.client_events,
      r => [r.id, r.at, r.happened_at ?? null, r.device, r.site_id ?? null, r.page, r.action, r.outcome, r.target ?? null, r.message ?? null, r.code ?? null, r.detail ?? null, r.duration_ms ?? null, r.online ?? null, r.app_version ?? null, r.client ?? null, r.trail == null ? null : JSON.stringify(r.trail)],
      'OVERRIDING SYSTEM VALUE',
    );
    await client.query(
      `SELECT setval(pg_get_serial_sequence('public.client_events', 'id'), COALESCE((SELECT MAX(id) FROM public.client_events), 1), (SELECT COUNT(*) > 0 FROM public.client_events))`,
    );
    await client.query('COMMIT');

    const queries = {
      sites: 'SELECT id, name, code, address, created_at, status, closed_at::text AS closed_at, report_options, weather_area FROM public.sites',
      pouring_logs: 'SELECT id, site_id, category, date::text AS date, building, floor, member_type, min_temp, max_temp, weather, remicon_company, strength, volume, curing_watering, curing_protection, remarks, created_at FROM public.pouring_logs',
      pouring_progress: 'SELECT site_id, document, revision FROM public.pouring_progress',
      site_photos: 'SELECT id, site_id, metadata, original_path, thumbnail_path, original_hash, archived_at, archive_name, reduced_hash, original_removal_pending FROM public.site_photos',
      client_events: 'SELECT id, at, happened_at, device, site_id, page, action, outcome, target, message, code, detail, duration_ms, online, app_version, client, trail FROM public.client_events',
    };
    const report = {};
    for (const [name, q] of Object.entries(queries)) {
      const dst = normalizeTable(name, (await client.query(q)).rows);
      const src = normalizeTable(name, snapshot[name]);
      const srcHash = sha(canonical(src));
      const dstHash = sha(canonical(dst));
      if (src.length !== dst.length || srcHash !== dstHash) {
        const diffIdx = src.findIndex((row, i) => canonical(row) !== canonical(dst[i]));
        throw new Error(`무결성 검증 실패 (${name}): 원본 ${src.length}건(${srcHash.slice(0, 12)}) vs 대상 ${dst.length}건(${dstHash.slice(0, 12)}), 첫 불일치 인덱스=${diffIdx}`);
      }
      report[name] = { count: dst.length, sha256: dstHash.slice(0, 16) };
    }
    console.log('MIGRATION_VERIFIED_OK:', JSON.stringify({ branch: branchName, elapsedMs: Date.now() - started, tables: report }));
  } catch (e) {
    try { await client.query('ROLLBACK'); } catch { /* ignore */ }
    throw e;
  } finally {
    client.release();
    await pool.end();
  }
})().catch(e => { console.error(e.message || e); process.exit(1); });
