// Read-only inspector for public.client_events (Neon PostgreSQL): never inserts, updates, or deletes data.
// Usage:
//   npm run check:events                            -> 최근 7일 오류·막힘 요약 (app_version·원인별)
//   npm run check:events -- --hours 24              -> 최근 24시간 요약
//   npm run check:events -- --days 14 --limit 30    -> 최근 14일, 상세 행 최대 30건
//   npm run check:events -- --version 47988e9       -> 특정 app_version 접두어 필터
//   npm run check:events -- --outcome warn          -> 막힘(warn)만 상세 조회
//   npm run check:events -- --include-local         -> local 개발 기록 포함 조회
//   npm run check:events -- --json                  -> JSON 출력
const fs = require('node:fs');
const path = require('node:path');

const MAX_PROBLEM_ROWS = 2000;

/** CLI 인자를 파싱하고 허용 범위로 정규화한다. */
function parseArgs(argv) {
  let days = 7;
  let hours = null;
  let version = '';
  let outcome = 'error';
  let limit = 15;
  let json = false;
  let includeLocal = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const next = argv[i + 1];
    if (arg === '--json') {
      json = true;
    } else if (arg === '--include-local') {
      includeLocal = true;
    } else if (arg === '--days' && next !== undefined) {
      const n = Number(next);
      if (Number.isFinite(n) && n >= 1) days = Math.min(90, Math.round(n));
      i++;
    } else if (arg === '--hours' && next !== undefined) {
      const n = Number(next);
      if (Number.isFinite(n) && n >= 1) hours = Math.min(90 * 24, Math.round(n));
      i++;
    } else if (arg === '--version' && next !== undefined) {
      version = String(next).trim();
      i++;
    } else if (arg === '--outcome' && next !== undefined) {
      if (['error', 'warn', 'all'].includes(next)) outcome = next;
      i++;
    } else if (arg === '--limit' && next !== undefined) {
      const n = Number(next);
      if (Number.isFinite(n) && n >= 1) limit = Math.min(100, Math.round(n));
      i++;
    }
  }

  const windowHours = hours !== null ? hours : days * 24;
  const windowLabel = hours !== null ? `최근 ${hours}시간` : `최근 ${days}일`;
  return { days, hours, windowHours, windowLabel, version, outcome, limit, json, includeLocal };
}

/** .env.local 또는 프로세스 환경변수에서 DATABASE_URL을 읽는다. */
function readDatabaseUrl(envPath = path.join(__dirname, '../.env.local')) {
  if (process.env.DATABASE_URL && process.env.DATABASE_URL.trim()) {
    return process.env.DATABASE_URL.trim();
  }
  if (!fs.existsSync(envPath)) return '';
  const entries = fs.readFileSync(envPath, 'utf8')
    .split(/\r?\n/)
    .map(line => line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*)\s*$/))
    .filter(Boolean)
    .map(m => [m[1], m[2].replace(/^['"]|['"]$/g, '').trim()]);
  const map = Object.fromEntries(entries);
  return map.DATABASE_URL || '';
}

/** AGENTS.md 진단 기준에 따라 단일 이벤트의 원인 분류 문자열을 생성한다. */
function classifyCause(row) {
  const code = (row.code || '').trim();
  const message = String(row.message || '');
  const detail = String(row.detail || '');
  if (row.outcome === 'warn') {
    return code ? `막힘 (${code})` : '정상 막힘 (충돌·입력확인)';
  }
  if (code === 'TIMEOUT') return '시간 초과 (TIMEOUT)';
  if (code === 'NO_ROW') return '대상 행 없음 (NO_ROW)';
  const isNetworkText = /Failed to fetch|Load failed|NetworkError|fetch failed|연결을 확인/i.test(`${message} ${detail}`);
  if (!code || (code === 'TypeError' && isNetworkText)) {
    return isNetworkText || row.online === false ? '연결 실패 (네트워크)' : '미분류 오류 (코드 없음)';
  }
  if (code.startsWith('HTTP_') || /^[0-9A-Z]{5}$/.test(code) || code.startsWith('PGRST')) {
    return `서버 거부 (${code})`;
  }
  return `클라이언트 오류 (${code})`;
}

/** ISO 타임스탬프를 KST 문자열(MM.DD HH:mm:ss)로 변환한다. */
function formatKst(iso) {
  const ms = Date.parse(String(iso || ''));
  if (!Number.isFinite(ms)) return '-';
  const d = new Date(ms + 9 * 3600_000);
  const p = n => String(n).padStart(2, '0');
  return `${p(d.getUTCMonth() + 1)}.${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())}`;
}

const isLocalVersion = ver => ((ver || '').trim() || 'unknown') === 'local';

/** app_version별 성공·막힘·오류 건수와 기기 수를 집계한다. */
function buildVersionSummary(problemRows, versionOutcomeRows, versionPrefix, includeLocal) {
  const byVersionMap = new Map();
  const totals = { ok: 0, warn: 0, error: 0 };
  const excludedLocal = { ok: 0, warn: 0, error: 0, total: 0, devices: 0 };
  const ensure = ver => {
    const key = (ver || '').trim() || 'unknown';
    if (!byVersionMap.has(key)) {
      byVersionMap.set(key, { version: key, ok: 0, warn: 0, error: 0, total: 0, devices: 0, latestAt: '' });
    }
    return byVersionMap.get(key);
  };
  const applyCount = (bucket, outcome, count, addToTotals = true) => {
    if (outcome === 'ok') { bucket.ok += count; if (addToTotals) totals.ok += count; }
    else if (outcome === 'warn') { bucket.warn += count; if (addToTotals) totals.warn += count; }
    else if (outcome === 'error') { bucket.error += count; if (addToTotals) totals.error += count; }
    bucket.total += count;
  };
  if (versionOutcomeRows.length > 0) {
    for (const row of versionOutcomeRows) {
      const ver = (row.app_version || '').trim() || 'unknown';
      if (versionPrefix && !ver.startsWith(versionPrefix)) continue;
      if (!includeLocal && isLocalVersion(ver)) {
        applyCount(excludedLocal, row.outcome, Number(row.cnt || 0), false);
        excludedLocal.devices = Math.max(excludedLocal.devices, Number(row.devices || 0));
        continue;
      }
      const bucket = ensure(ver);
      applyCount(bucket, row.outcome, Number(row.cnt || 0));
      bucket.devices = Math.max(bucket.devices, Number(row.devices || 0));
      const latest = String(row.latest_at || '');
      if (latest > bucket.latestAt) bucket.latestAt = latest;
    }
  } else {
    const devSets = new Map();
    const localDevSet = new Set();
    for (const row of problemRows) {
      const ver = (row.app_version || '').trim() || 'unknown';
      if (versionPrefix && !ver.startsWith(versionPrefix)) continue;
      if (!includeLocal && isLocalVersion(ver)) {
        applyCount(excludedLocal, row.outcome, 1, false);
        if (row.device) localDevSet.add(row.device);
        excludedLocal.devices = localDevSet.size;
        continue;
      }
      const bucket = ensure(ver);
      applyCount(bucket, row.outcome, 1);
      if (!devSets.has(ver)) devSets.set(ver, new Set());
      if (row.device) devSets.get(ver).add(row.device);
      bucket.devices = devSets.get(ver).size;
      const ts = String(row.at || row.happened_at || '');
      if (ts > bucket.latestAt) bucket.latestAt = ts;
    }
  }
  const byVersion = Array.from(byVersionMap.values())
    .sort((a, b) => b.latestAt.localeCompare(a.latestAt) || b.error - a.error || a.version.localeCompare(b.version));
  return { byVersion, totals: { ...totals, total: totals.ok + totals.warn + totals.error }, excludedLocal };
}

/** 문제 행을 app_version·화면·작업·원인 조합으로 그룹화한다. */
function buildCauseSummary(filteredProblems) {
  const byCauseMap = new Map();
  for (const row of filteredProblems) {
    const ver = (row.app_version || '').trim() || 'unknown';
    const cause = classifyCause(row);
    const page = row.page || '앱';
    const action = row.action || '작업';
    const key = `${ver}\u0000${row.outcome}\u0000${page}\u0000${action}\u0000${cause}`;
    let entry = byCauseMap.get(key);
    if (!entry) {
      entry = { version: ver, outcome: row.outcome, page, action, cause, count: 0, devices: new Set(), latestAt: '', sampleMessage: '', sampleDetail: '' };
      byCauseMap.set(key, entry);
    }
    entry.count++;
    if (row.device) entry.devices.add(row.device);
    const ts = String(row.at || row.happened_at || '');
    if (ts >= entry.latestAt) {
      entry.latestAt = ts;
      if (row.message) entry.sampleMessage = String(row.message).slice(0, 120);
      if (row.detail) entry.sampleDetail = String(row.detail).slice(0, 140);
    }
  }
  return Array.from(byCauseMap.values())
    .map(entry => ({ ...entry, devices: entry.devices.size }))
    .sort((a, b) => b.count - a.count || b.latestAt.localeCompare(a.latestAt));
}

/** DB 집계 결과와 문제 이벤트 행을 app_version·원인별로 요약한다. */
function summarizeEvents(problemRows, versionOutcomeRows = [], options = {}) {
  const outcomeFilter = options.outcome || 'error';
  const versionPrefix = (options.version || '').trim();
  const includeLocal = Boolean(options.includeLocal) || (Boolean(versionPrefix) && 'local'.startsWith(versionPrefix));
  const limit = options.limit || 15;
  const { byVersion, totals, excludedLocal } = buildVersionSummary(problemRows, versionOutcomeRows, versionPrefix, includeLocal);
  const filteredProblems = problemRows.filter(row => {
    const ver = (row.app_version || '').trim() || 'unknown';
    if (versionPrefix && !ver.startsWith(versionPrefix)) return false;
    if (!includeLocal && isLocalVersion(ver)) return false;
    if (outcomeFilter === 'error') return row.outcome === 'error';
    if (outcomeFilter === 'warn') return row.outcome === 'warn';
    return row.outcome === 'error' || row.outcome === 'warn';
  });
  const recent = [...filteredProblems]
    .sort((a, b) => String(b.at || b.happened_at || '').localeCompare(String(a.at || a.happened_at || '')))
    .slice(0, limit)
    .map(row => ({
      at: String(row.at || row.happened_at || ''),
      kst: formatKst(row.at || row.happened_at),
      version: (row.app_version || '').trim() || 'unknown',
      outcome: row.outcome,
      page: row.page || '앱',
      action: row.action || '작업',
      cause: classifyCause(row),
      code: row.code || null,
      message: row.message ? String(row.message).slice(0, 120) : '',
      detail: row.detail ? String(row.detail).slice(0, 160) : '',
      siteId: row.site_id || null,
      target: row.target || null,
      device: row.device || '',
      online: row.online ?? null,
    }));
  return {
    windowLabel: options.windowLabel || '조회 구간',
    outcomeFilter,
    versionFilter: versionPrefix || null,
    includeLocal,
    excludedLocal,
    totals,
    matchedProblems: filteredProblems.length,
    truncated: problemRows.length >= MAX_PROBLEM_ROWS,
    byVersion,
    byCause: buildCauseSummary(filteredProblems),
    recent,
  };
}

/** 요약 결과를 터미널 가독성 좋은 한국어 리포트로 포맷한다. */
function formatReport(summary) {
  const lines = [];
  const scope = [summary.windowLabel, `대상=${summary.outcomeFilter}`, summary.versionFilter ? `버전=${summary.versionFilter}*` : ''].filter(Boolean).join(' · ');
  lines.push(`=== client_events 점검 요약 (${scope}) ===`);
  lines.push(`전체 ${summary.totals.total}건 (성공 ${summary.totals.ok} · 막힘 ${summary.totals.warn} · 오류 ${summary.totals.error})`);
  if (summary.excludedLocal && summary.excludedLocal.total > 0) {
    const ex = summary.excludedLocal;
    lines.push(`제외된 local 개발 기록 ${ex.total}건 (오류 ${ex.error} · 막힘 ${ex.warn} · 성공 ${ex.ok} · 포함하려면 --include-local)`);
  }
  if (summary.truncated) {
    lines.push(`주의: 문제 행이 ${MAX_PROBLEM_ROWS}건 상한에 도달해 최신 ${MAX_PROBLEM_ROWS}건 기준으로 집계했습니다.`);
  }

  lines.push('');
  lines.push('[app_version별 현황]');
  if (!summary.byVersion.length) {
    lines.push('  (기록 없음)');
  } else {
    for (const v of summary.byVersion) {
      lines.push(`  - ${v.version.padEnd(9)} | 오류 ${String(v.error).padStart(3)} · 막힘 ${String(v.warn).padStart(3)} · 성공 ${String(v.ok).padStart(4)} | 기기 ${v.devices}대 | 최근 ${formatKst(v.latestAt)}`);
    }
  }

  lines.push('');
  lines.push(`[원인별 집계 (${summary.matchedProblems}건)]`);
  if (!summary.byCause.length) {
    lines.push('  (해당 조건의 오류/막힘 없음)');
  } else {
    for (const c of summary.byCause) {
      lines.push(`  - [${c.version}] ${c.page}/${c.action} | ${c.cause} | ${c.count}건 (${c.devices}대) | 최근 ${formatKst(c.latestAt)}`);
      if (c.sampleMessage) lines.push(`      메시지: ${c.sampleMessage}`);
      if (c.sampleDetail) lines.push(`      상세:   ${c.sampleDetail}`);
    }
  }

  if (summary.recent.length > 0) {
    lines.push('');
    lines.push(`[최근 상세 (${summary.recent.length}건)]`);
    for (const r of summary.recent) {
      const net = r.online === false ? ' [오프라인]' : '';
      lines.push(`  - ${r.kst} | ${r.version} | ${r.outcome} | ${r.page}/${r.action} | ${r.cause}${net}`);
      if (r.message) lines.push(`      ${r.message}${r.target ? ` (${r.target})` : ''}`);
      if (r.detail) lines.push(`      detail: ${r.detail}`);
    }
  }

  return lines.join('\n');
}

async function runCli() {
  const opts = parseArgs(process.argv.slice(2));
  const dbUrl = readDatabaseUrl();
  if (!dbUrl) {
    throw new Error('DATABASE_URL을 찾을 수 없습니다. .env.local 또는 환경변수를 확인해주세요.');
  }
  const { neon } = require('@neondatabase/serverless');
  const sql = neon(dbUrl);

  const includeLocal = opts.includeLocal || (Boolean(opts.version) && 'local'.startsWith(opts.version));
  const localClause = includeLocal ? '' : `\n          AND COALESCE(NULLIF(BTRIM(app_version), ''), 'unknown') <> 'local'`;
  const [versionOutcomeRows, problemRows] = await Promise.all([
    sql.query(
      `SELECT COALESCE(NULLIF(BTRIM(app_version), ''), 'unknown') AS app_version,
              outcome,
              COUNT(*)::int AS cnt,
              COUNT(DISTINCT device)::int AS devices,
              MAX(at)::text AS latest_at
         FROM public.client_events
        WHERE at >= NOW() - make_interval(hours => $1)
        GROUP BY 1, 2`,
      [opts.windowHours],
    ),
    sql.query(
      `SELECT at::text AS at, happened_at::text AS happened_at, device, site_id, page, action,
              outcome, target, message, code, detail, duration_ms, online, app_version
         FROM public.client_events
        WHERE at >= NOW() - make_interval(hours => $1)
          AND outcome IN ('error', 'warn')${localClause}
        ORDER BY at DESC
        LIMIT $2`,
      [opts.windowHours, MAX_PROBLEM_ROWS],
    ),
  ]);

  const summary = summarizeEvents(problemRows, versionOutcomeRows, opts);
  if (opts.json) {
    console.log(JSON.stringify(summary, null, 2));
  } else {
    console.log(formatReport(summary));
  }
}

module.exports = { parseArgs, classifyCause, formatKst, summarizeEvents, formatReport };

if (require.main === module) {
  runCli().catch(error => {
    console.error(`점검 실행 실패: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  });
}
