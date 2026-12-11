'use client';

import React, { useState } from 'react';
import { PouringLog, Site } from '@/lib/types';
import { shortAreaLabel } from '@/lib/kma-area';
import { formatWind, windAlertLevel, WindAlertLevel } from '@/lib/kma-weather';
import type { SiteWarnings } from '@/lib/kma-warning';
import { TodayWeatherState, useTodayWeather, useWeatherWarnings, WeatherWarningsState } from '@/lib/use-site-weather';
import { WeatherHourlyPanel } from './WeatherHourlyPanel';
import {
  ClipboardList,
  ExternalLink,
  Thermometer,
  Building
} from 'lucide-react';

interface SummaryCardsProps {
  logs: PouringLog[];
  memberLogs?: PouringLog[];
  selectedMember?: string;
  onSelectMember?: (member: string) => void;
  site?: Site;
  todayWeather?: TodayWeatherState;
  weatherWarnings?: WeatherWarningsState;
}

const clock = (ms: number): string => new Date(ms).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', hour12: false });
const degrees = (value: number | null): string => value === null ? '-' : `${value}°`;
// 강수확률 60% 이상은 주의(노란색) 표시를 적용한다.
const likelyRain = (pop: number | null | undefined): boolean => pop != null && pop >= 60;
const popClass = (pop: number | null | undefined, plain: string): string => likelyRain(pop) ? 'summary-compact-alert is-advisory' : plain;
const windToneClass = (level: WindAlertLevel): string => level === 'danger' ? 'is-danger' : level === 'warn' ? 'is-warn' : '';
const windBadgeText = (level: WindAlertLevel): string => level === 'danger' ? '경고' : level === 'warn' ? '주의' : '';
const windSpeedText = (speed: number | null | undefined): string => speed == null ? '-' : `${formatWind(speed)}m/s`;
const peakWindSpeed = (wind: number | null | undefined, maxWind: number | null | undefined): number | null => {
  const values = [wind, maxWind].filter((v): v is number => v != null);
  return values.length ? Math.max(...values) : null;
};

// 기상청 날씨누리 레이더·낙뢰 페이지 새 탭 링크
const RADAR_URL = 'https://www.weather.go.kr/w/weather/radar/radar.do';
const RadarLink = ({ className }: { className: string }) => (
  <a className={`weather-radar-link ${className}`} href={RADAR_URL} target="_blank" rel="noopener noreferrer">
    레이더<span className="sr-only"> (기상청 날씨누리, 새 탭)</span><ExternalLink aria-hidden="true" />
  </a>
);

// 오늘 최저·최고 아래에 현재 발효 특보와 예비특보를 표시한다.
function warningLine(data: SiteWarnings | null, error: string): React.ReactNode {
  if (!data) return <p className="ui-note">{error || '기상특보 확인 중'}</p>;
  if (!data.warnings.length && !data.previews.length) return <p className="ui-note">{`기상특보 없음${data.issuedAt ? ` · 기상청 ${data.issuedAt} 발표 기준` : ''}`}</p>;
  return <ul className="weather-alerts" aria-label="기상특보">
    {data.warnings.map(w => <li key={`w-${w.kind}-${w.level}`} className={w.level === '주의보' ? 'is-advisory' : 'is-warning'}>
      <span className="weather-alert-badge">{w.level}</span><b>{`${w.kind}${w.level}`}</b><span>{w.zones.join(', ')}</span>
    </li>)}
    {data.previews.map(p => <li key={`p-${p.kind}-${p.when}`} className="is-preview">
      <span className="weather-alert-badge">예비</span><b>{`${p.kind} 예비특보`}</b><span>{`${p.when} · ${p.zones.join(', ')}`}</span>
    </li>)}
    {data.issuedAt && <li className="weather-alerts-source">{`기상청 ${data.issuedAt} 발표${error ? ' · 새로 불러오지 못해 이전 특보입니다' : ''}`}</li>}
  </ul>;
}

interface CuringBand {
  id: 'freeze' | 'cold' | 'watch' | 'normal';
  range: string;
  line1: string;
  line2: string;
  status: string;
  dotClass: 'is-alert' | 'is-warn' | 'is-ok';
}

// 0°C 미만부터 10°C 이상까지 저온 -> 고온 순서로 정렬된 일평균 기온 보양 구간 (KCS 참고)
const CURING_BANDS: CuringBand[] = [
  { id: 'freeze', range: '0°C 미만', line1: '동결 주의', line2: '밀폐·급열', status: '동결 주의', dotClass: 'is-alert' },
  { id: 'cold', range: '0~4°C', line1: '한중 보양', line2: '열풍기 가동', status: '한중 보양', dotClass: 'is-warn' },
  { id: 'watch', range: '4~10°C', line1: '초기 보온', line2: '시트·보양막', status: '한중 관찰', dotClass: 'is-warn' },
  { id: 'normal', range: '10°C 이상', line1: '일반 양생', line2: '살수·비닐', status: '일반 양생', dotClass: 'is-ok' },
];

function activeCuringBand(min: number | null | undefined, max: number | null | undefined, temp: number | null | undefined): { band: CuringBand | null; mean: number | null } {
  const mean = min != null && max != null ? Math.round(((min + max) / 2) * 10) / 10 : temp ?? null;
  if (mean === null) return { band: null, mean: null };
  if (mean < 0) return { band: CURING_BANDS[0], mean };
  if (mean < 4) return { band: CURING_BANDS[1], mean };
  if (mean < 10) return { band: CURING_BANDS[2], mean };
  return { band: CURING_BANDS[3], mean };
}

export const SummaryCards: React.FC<SummaryCardsProps> = ({
  logs,
  memberLogs,
  selectedMember = '',
  onSelectMember,
  site,
  todayWeather,
  weatherWarnings,
}) => {
  const area = site?.weather_area ?? null;
  // 상위(ConcreteApp)에서 공유 상태를 내려주면 중복 요청하지 않고, 단독 렌더 시에만 내부 훅으로 조회한다.
  const fallbackToday = useTodayWeather(todayWeather ? undefined : area?.nx, todayWeather ? undefined : area?.ny);
  const fallbackAlerts = useWeatherWarnings(weatherWarnings ? undefined : area?.code);
  const today = todayWeather ?? fallbackToday;
  const weather = today.weather;
  const alerts = weatherWarnings ?? fallbackAlerts;
  // 기존 테스트의 state[0]/state[1] 인덱스 호환을 위해 시간별 펼침 상태는 훅 뒤에 둔다.
  const [hourlyOpen, setHourlyOpen] = useState(false);
  const [hourlyDay, setHourlyDay] = useState<'today' | 'tomorrow'>('today');
  const hourlyToday = weather?.hourlyToday ?? [];
  const hourlyTomorrow = weather?.hourlyTomorrow ?? [];
  const hasHourly = hourlyToday.length > 0 || hourlyTomorrow.length > 0;
  const firstAlert = alerts.data?.warnings[0];
  const totalCount = logs.length;
  const totalVolume = logs.reduce((sum, log) => sum + Number(log.volume || 0), 0);
  const { band: curingBand, mean: meanTemp } = activeCuringBand(weather?.min, weather?.max, weather?.temp);

  // Member types breakdown (부위 칩 클릭 시 다른 부위도 계속 전환할 수 있도록 memberLogs 기준 우선)
  const memberSource = memberLogs ?? logs;
  const memberCounts = memberSource.reduce((acc, log) => {
    const member = log.member_type || '기타';
    acc[member] = (acc[member] || 0) + 1;
    return acc;
  }, Object.create(null) as Record<string, number>);
  const memberEntries = Object.entries(memberCounts);
  // 모바일 콤팩트 카드(최대 2개 표시)에서는 현재 선택된 부위가 항상 보이도록 앞에 배치한다.
  const compactMembers = selectedMember && memberEntries.some(([m]) => m === selectedMember)
    ? [
      ...memberEntries.filter(([m]) => m === selectedMember),
      ...memberEntries.filter(([m]) => m !== selectedMember),
    ].slice(0, 2)
    : memberEntries.slice(0, 2);

  return (
    <div className="summary-cards grid grid-cols-1 lg:grid-cols-3 gap-4 mb-4">
      
      {/* 1. Record count, poured volume & clickable member chips */}
      <div className="summary-card-full bg-slate-900 border border-slate-800 rounded-xl p-4 flex flex-col justify-between shadow-sm hover:border-slate-700 transition">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold text-slate-400">타설 기록 · 부위</span>
          <div className="p-2 bg-blue-500/10 text-blue-400 rounded-lg">
            <Building className="w-4 h-4" />
          </div>
        </div>
        <div className="mt-3">
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-xs text-slate-400">조회된 타설/양생 기록</span>
            <span className="text-xl font-extrabold text-slate-100">{totalCount} <span className="text-xs font-normal text-slate-400">건</span></span>
          </div>
          <div className="mt-1 flex items-center justify-between text-xs">
            <span className="text-slate-400">타설물량 합계</span>
            <span className="summary-card-value summary-volume-accent font-bold">{totalVolume.toLocaleString('ko-KR')} m³</span>
          </div>
          <div className="mt-2 pt-2 border-t border-slate-800 text-xs flex flex-wrap gap-1.5" aria-label="타설 부위 현황">
            {memberEntries.length > 0 ? (
              memberEntries.map(([member, count]) => {
                const active = selectedMember === member;
                if (!onSelectMember) {
                  return (
                    <span key={member} className="bg-slate-800 text-slate-300 border border-slate-700 px-2 py-0.5 rounded text-[11px] font-medium">
                      {member}: <strong className="text-slate-100">{count}</strong>
                    </span>
                  );
                }
                return (
                  <button
                    key={member}
                    type="button"
                    aria-pressed={active}
                    title={active ? `${member} 부위 필터 해제` : `${member} 부위만 조회`}
                    onClick={() => onSelectMember(member)}
                    className={`summary-member-chip bg-slate-800 text-slate-300 border border-slate-700 px-2 py-0.5 rounded text-[11px] font-medium${active ? ' is-active' : ''}`}
                  >
                    {member}: <strong className="text-slate-100">{count}</strong>
                  </button>
                );
              })
            ) : (
              <span className="text-slate-500">기록 없음</span>
            )}
          </div>
        </div>
      </div>

      {/* 2. 오늘 날씨 at the site (기상청 초단기실황 + 단기예보). */}
      <div className="summary-card-full today-weather-card bg-slate-900 border border-slate-800 rounded-xl p-4 flex flex-col justify-between shadow-sm hover:border-slate-700 transition">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold text-slate-400">{`오늘 날씨${area ? ` · ${shortAreaLabel(area)}` : ''}`}</span>
          <div className="flex items-center gap-2">
            {hasHourly && (
              <button
                type="button"
                className={`weather-hourly-toggle is-full${hourlyOpen ? ' is-open' : ''}`}
                aria-expanded={hourlyOpen}
                onClick={() => setHourlyOpen(open => !open)}
              >
                {hourlyOpen ? '시간별 ▴' : '시간별 ▾'}
              </button>
            )}
            <RadarLink className="is-full" />
            <div className="p-2 bg-amber-500/10 text-amber-400 rounded-lg"><Thermometer className="w-4 h-4" /></div>
          </div>
        </div>
        <div className="mt-3">
          {!area ? <>
            <div className="flex items-center justify-between text-xs"><span className="text-slate-400">현재 기온</span><span className="font-bold text-slate-100">-</span></div>
            <p className="ui-note mt-2">{site?.address ? '현장 관리에서 ⋯ › 주소 수정으로 기상 위치를 고르면 표시됩니다.' : '현장 관리에서 현장 주소를 넣으면 표시됩니다.'}</p>
          </> : !weather ? <p className="ui-note">{today.error || '오늘 날씨를 불러오는 중입니다.'}</p> : <>
            {/* Temperatures and the 기상특보 line on the left, 강수 on the right when the card is wide enough (stacked otherwise), so the row keeps its height.
                Each line is its own cell numbered by --row, so 현재 기온 and 오늘 강수확률 share a text line, as do 최저/최고 and the next 강수 line. */}
            {(() => {
              const hasWind = weather.wind != null || weather.maxWind != null;
              const nowWindLevel = windAlertLevel(weather.wind);
              const maxWindLevel = windAlertLevel(weather.maxWind);
              const peakLevel = windAlertLevel(peakWindSpeed(weather.wind, weather.maxWind));
              const peakTag = windBadgeText(peakLevel);
              const left = [
                <div key="now" className="flex items-baseline justify-between text-xs"><span className="text-slate-400">{`현재 기온${weather.observedAt ? ` (${weather.observedAt} 관측)` : ''}`}</span><span className="today-weather-now font-extrabold text-slate-100">{degrees(weather.temp)}</span></div>,
                <div key="range" className="flex items-center justify-between text-xs"><span className="text-slate-400">오늘 최저 / 최고 (예보)</span><span className="summary-card-value font-bold"><span className="text-blue-400">{degrees(weather.min)}</span><span className="text-slate-400"> / </span><span className="text-red-400">{degrees(weather.max)}</span></span></div>,
                hasWind && (
                  <div key="wind" className="flex items-center justify-between gap-2 text-xs" title="기상청 10분 평균풍속 (참고: 10m/s 이상 주의, 15m/s 이상 경고)">
                    <span className="text-slate-400">현재 풍속 / 오늘 최대</span>
                    <span className="today-weather-wind-group font-bold">
                      <span className={`today-weather-wind${windToneClass(nowWindLevel) ? ` ${windToneClass(nowWindLevel)}` : ''}`}>{windSpeedText(weather.wind)}</span>
                      <span className="text-slate-400"> / </span>
                      <span className={`today-weather-wind${windToneClass(maxWindLevel) ? ` ${windToneClass(maxWindLevel)}` : ''}`}>{weather.maxWind != null ? `최대 ${formatWind(weather.maxWind)}m/s` : '-'}</span>
                      {peakTag && <span className={`today-weather-wind-badge ${windToneClass(peakLevel)}`}>{peakTag}</span>}
                    </span>
                  </div>
                ),
                <div key="alerts">{warningLine(alerts.data, alerts.error)}</div>,
              ].filter(Boolean);
              // 강수 for the rest of today and for tomorrow, from the newest 단기예보 issue; wet hours get their own warning line.
              const right = [
                weather.pop != null && <div key="pop" className="flex items-center justify-between text-xs" title="지금부터 자정까지 시간별 강수확률 중 가장 높은 값"><span className="text-slate-400">오늘 강수확률</span><span className={`today-weather-pop ${popClass(weather.pop, 'text-slate-100')}`}>{`${weather.pop}%`}</span></div>,
                weather.rain && <p key="rain" className="summary-compact-alert is-advisory text-xs">{`오늘 ${weather.rain.hours} ${weather.rain.kind} 예보${weather.rain.amount ? ` · ${weather.rain.amount}` : ''}`}</p>,
                weather.popTomorrow != null && <div key="pop-next" className="flex items-center justify-between text-xs" title="내일 0시~23시 시간별 강수확률 중 가장 높은 값"><span className="text-slate-400">내일 강수확률</span><span className={`today-weather-pop ${popClass(weather.popTomorrow, 'text-slate-100')}`}>{`${weather.popTomorrow}%`}</span></div>,
                weather.rainTomorrow && <p key="rain-next" className="summary-compact-alert is-advisory text-xs">{`내일 ${weather.rainTomorrow.hours} ${weather.rainTomorrow.kind} 예보${weather.rainTomorrow.amount ? ` · ${weather.rainTomorrow.amount}` : ''}`}</p>,
              ].filter(Boolean);
              const renderWeatherCell = (side: string, el: React.ReactNode, i: number) => (
                <div key={`${side}${i}`} className={`today-weather-cell is-${side}`} style={{ '--row': i + 1 } as React.CSSProperties}>{el}</div>
              );
              return <div className={`today-weather-grid${right.length ? ' has-rain' : ''}`} style={{ '--rows': Math.max(left.length, right.length) } as React.CSSProperties}>
                {left.map((el, i) => renderWeatherCell('left', el, i))}
                {right.length > 0 && <div className="today-weather-divider" aria-hidden="true" />}
                {right.map((el, i) => renderWeatherCell('right', el, i))}
              </div>;
            })()}
            {today.error && <p className="ui-note today-weather-stale mt-2">{`${clock(today.at)} 값 · 새로 불러오지 못해 이전 값을 보여 줍니다. ${today.error}`}</p>}
          </>}
          {area && !weather && <div className="mt-2">{warningLine(alerts.data, alerts.error)}</div>}
        </div>
      </div>

      {/* 3. Daily Mean Temperature Curing 4-Band Card (0°C 미만 -> 10°C 이상) */}
      <div className="summary-card-full bg-slate-900 border border-slate-800 rounded-xl p-4 flex flex-col justify-between shadow-sm hover:border-slate-700 transition">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <ClipboardList className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />
            <span className="text-xs font-semibold text-slate-400 truncate">
              일평균 기온 보양 구간{meanTemp !== null ? ` (${meanTemp}°C)` : ''}
            </span>
          </div>
          <span className="curing-band-status-pill">
            <span className={`curing-band-dot ${curingBand ? curingBand.dotClass : 'is-muted'}`} aria-hidden="true" />
            <span>{curingBand ? curingBand.status : '기상 대기'}</span>
          </span>
        </div>
        <div className="curing-band-grid" role="list" aria-label="일평균 기온 보양 구간">
          {CURING_BANDS.map(item => {
            const isCurrent = curingBand?.id === item.id;
            return (
              <div
                key={item.id}
                role="listitem"
                aria-current={isCurrent ? 'step' : undefined}
                className={`curing-band-cell${isCurrent ? ' is-current' : ''}`}
              >
                <div className="curing-band-top">
                  <span>{item.range}</span>
                  {isCurrent && <span className="curing-band-now">현재</span>}
                </div>
                <div className="curing-band-desc">
                  {item.line1}<br />{item.line2}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Phones show the same three figures as one short row of compact cards. */}
      <div className="summary-card-compact summary-card-compact-record bg-slate-900 border border-slate-800 rounded-xl">
        <span className="text-slate-400">타설 기록</span>
        <div className="summary-compact-record-row">
          <strong className="text-slate-100">{totalCount}건</strong>
          <span className="summary-volume-accent">{totalVolume.toLocaleString('ko-KR')} m³</span>
        </div>
      </div>
      <div className="summary-card-compact summary-card-compact-weather bg-slate-900 border border-slate-800 rounded-xl">
        {/* 모바일 상단 풀폭 날씨 카드: 1줄에 현재 기온·예보·버튼, 2줄에 강수·특보 요약을 배치해 세로 여백을 줄인다. */}
        <div className="summary-compact-weather-top">
          <div className="summary-compact-weather-main">
            <span className="text-slate-400">{weather ? '현재 기온' : '오늘 날씨'}</span>
            <strong className="text-slate-100">{weather ? degrees(weather.temp) : '-'}</strong>
            {weather && <span className="text-slate-400">{`예보 ${weather.min ?? '-'}~${weather.max ?? '-'}°`}</span>}
          </div>
          <div className="weather-compact-actions">
            {hasHourly && (
              <button
                type="button"
                className={`weather-hourly-toggle is-compact${hourlyOpen ? ' is-open' : ''}`}
                aria-expanded={hourlyOpen}
                onClick={() => setHourlyOpen(open => !open)}
              >
                {hourlyOpen ? '시간별 ▴' : '시간별 ▾'}
              </button>
            )}
            <RadarLink className="is-compact" />
          </div>
        </div>
        <div className="summary-compact-weather-meta">
          {weather && (weather.wind != null || weather.maxWind != null) && (() => {
            const level = windAlertLevel(peakWindSpeed(weather.wind, weather.maxWind));
            const tag = windBadgeText(level);
            const tone = windToneClass(level);
            const text = weather.wind != null && weather.maxWind != null
              ? `풍속 ${formatWind(weather.wind)}m/s (최대 ${formatWind(weather.maxWind)}${tag ? ` · ${tag}` : ''})`
              : weather.wind != null
                ? `풍속 ${formatWind(weather.wind)}m/s${tag ? ` · ${tag}` : ''}`
                : `최대 풍속 ${formatWind(weather.maxWind!)}m/s${tag ? ` · ${tag}` : ''}`;
            return <span className={`today-weather-wind${tone ? ` ${tone}` : ''}`}>{text}</span>;
          })()}
          {weather?.pop != null && <span className={popClass(weather.pop, 'text-slate-400')}>{`강수 ${weather.pop}%`}</span>}
          {weather?.rain && <span className="summary-compact-alert is-advisory">{`${weather.rain.kind} ${weather.rain.hours}`}</span>}
          {weather?.rain?.amount && <span className="summary-compact-alert is-advisory">{weather.rain.amount}</span>}
          {weather?.popTomorrow != null && <span className={popClass(weather.popTomorrow, 'text-slate-400')}>{`내일 강수 ${weather.popTomorrow}%`}</span>}
          {firstAlert
            ? <span className={`summary-compact-alert ${firstAlert.level === '주의보' ? 'is-advisory' : 'is-warning'}`}>{`${firstAlert.kind}${firstAlert.level}${alerts.data!.warnings.length > 1 ? ` 외 ${alerts.data!.warnings.length - 1}` : ''}`}</span>
            : (!weather || today.error) && <span className="text-slate-400">{!area ? site?.address ? '위치 선택 필요' : '주소 미등록' : weather ? `${clock(today.at)} 값` : today.error ? '불러오지 못함' : '불러오는 중'}</span>}
        </div>
      </div>
      <div className="summary-card-compact summary-card-compact-members bg-slate-900 border border-slate-800 rounded-xl">
        <div className="summary-compact-head">
          <span className="text-slate-400">부위</span>
          {memberEntries.length > 2 && <span className="text-slate-400">외 {memberEntries.length - 2}종</span>}
        </div>
        <div className="summary-compact-chips">
          {compactMembers.length > 0
            ? compactMembers.map(([member, count]) => {
              const active = selectedMember === member;
              return onSelectMember ? (
                <button
                  key={member}
                  type="button"
                  aria-pressed={active}
                  onClick={() => onSelectMember(member)}
                  className={`summary-compact-member is-clickable text-slate-100${active ? ' is-active' : ''}`}
                >
                  {member} <strong>{count}</strong>
                </button>
              ) : (
                <span key={member} className="summary-compact-member text-slate-100">{member} <strong>{count}</strong></span>
              );
            })
            : <span className="text-slate-500">기록 없음</span>}
        </div>
      </div>

      {hourlyOpen && hasHourly && (
        <WeatherHourlyPanel
          day={hourlyDay}
          onChangeDay={setHourlyDay}
          onClose={() => setHourlyOpen(false)}
          hourlyToday={hourlyToday}
          hourlyTomorrow={hourlyTomorrow}
        />
      )}

    </div>
  );
};
