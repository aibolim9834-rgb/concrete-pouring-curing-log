'use client';

import React, { useEffect, useRef, useState } from 'react';
import { PouringLog, PouringLogInput, Site } from '@/lib/types';
import { isTempRangeInverted, localToday, logFieldSuggestions, newLog, TEMP_RANGE_ERROR_MESSAGE } from '@/lib/log-data';
import { normalizeStrength } from '@/lib/strength';
import { volumeTruckPreview } from '@/lib/remicon';
import { nextFloorLabel } from '@/lib/floor';
import { WateringSelect } from './WateringSelect';
import { askConfirm } from './ConfirmDialog';
import { logEvent } from '@/lib/event-log';
import type { TodayWeather } from '@/lib/kma-weather';
import type { SiteWarnings } from '@/lib/kma-warning';
import { canFillTodayWeather, CuringSuggestion, evaluateCuringGuide, todayWeatherSummary, toggleProtectionText, toggleWateringValue, weatherSummaryText } from '@/lib/curing-guide';
import { dayOffsetFrom } from '@/lib/kma-asos';
import { fetchSiteDayWeather, useSelectedDateWeather } from '@/lib/use-site-weather';
import { shortDate } from '@/lib/date-only';
import { validDate } from '@/lib/pouring-progress';
import { MobileCuringNotice } from './WeatherCuringHelper';

const memberOptions = ['슬라브', '벽체', '기둥/보', '기초(MAT)', '계단/기타'];
const weatherOptions = ['', '맑음', '흐림', '비', '눈'];
const required = [['date', '일자'], ['building', '동(구역)'], ['floor', '층'], ['member_type', '부위']] as const;

function draftFrom(log: PouringLog): PouringLogInput {
  return { site_id: log.site_id, category: log.category, date: log.date, building: log.building, floor: log.floor, member_type: log.member_type, min_temp: log.min_temp, max_temp: log.max_temp, weather: log.weather, remicon_company: log.remicon_company, strength: log.strength || '', volume: log.volume ?? '', curing_watering: log.curing_watering, curing_protection: log.curing_protection, remarks: log.remarks || '' };
}
const temperature = (value: string) => value.trim() === '' ? null : Number(value);

interface MobileLogSheetProps {
  log: PouringLog | null; // null opens an empty new log
  logs: PouringLog[];
  site: Site | undefined;
  todayWeather?: TodayWeather | null;
  weatherError?: string;
  weatherWarnings?: SiteWarnings | null;
  onAdd: (data: PouringLogInput) => Promise<void>;
  onUpdate: (id: string, data: PouringLogInput) => Promise<void>;
  onDelete: (id: string) => void | Promise<boolean | void>;
  onClose: () => void;
}

// Phone-sized entry form for one log. The desktop table keeps its inline row editing.
export function MobileLogSheet({ log, logs, site, todayWeather = null, weatherError = '', weatherWarnings = null, onAdd, onUpdate, onDelete, onClose }: MobileLogSheetProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const lock = useRef(false);
  // The baseline is what closing without saving would lose nothing against.
  const [baseline, setBaseline] = useState<PouringLogInput>(() => log ? draftFrom(log) : newLog(site?.id, String(logs.length + 1)));
  const [draft, setDraft] = useState<PouringLogInput>(baseline);
  const [missing, setMissing] = useState<string[]>([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [saving, setSaving] = useState(false);
  const [minText, setMinText] = useState(baseline.min_temp === null ? '' : String(baseline.min_temp));
  const [maxText, setMaxText] = useState(baseline.max_temp === null ? '' : String(baseline.max_temp));
  const [weatherFill, setWeatherFill] = useState<{ date: string; loading: boolean; note: string; error: string }>({ date: '', loading: false, note: '', error: '' });
  const selectedDayWeather = useSelectedDateWeather(site?.weather_area?.nx, site?.weather_area?.ny, draft.date, todayWeather?.date ?? localToday(), todayWeather);
  const autoFilledRef = useRef<{ min: string; max: string; weather: string } | null>(null);
  const draftDateRef = useRef(draft.date);
  draftDateRef.current = draft.date;
  const activeWeatherFill = weatherFill.date === draft.date ? weatherFill : { date: draft.date, loading: false, note: '', error: '' };
  const dirty = JSON.stringify({ ...draft, min_temp: temperature(minText), max_temp: temperature(maxText) }) !== JSON.stringify(baseline);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);
  // A confirmed delete removes the log from the list; the sheet then has nothing left to show.
  // The native close event can arrive late (or not at all in a background tab), so closes we start also tell the parent directly.
  const finish = () => { dialogRef.current?.close(); onClose(); };
  useEffect(() => {
    if (log && !logs.some(item => item.id === log.id)) finish();
  });

  const set = (patch: Partial<PouringLogInput>): void => {
    setDraft(current => ({ ...current, ...patch }));
    setNotice('');
    const filled = Object.entries(patch)
      .filter(([, value]) => typeof value === 'string' && value.trim() !== '')
      .map(([key]) => key);
    if (filled.length) {
      setMissing(prev => (prev.length && filled.some(key => prev.includes(key)) ? prev.filter(key => !filled.includes(key)) : prev));
    }
  };
  const confirmDiscard = () => askConfirm({ title: '작성 중인 내용 버리기', message: '작성 중인 내용을 버릴까요?', confirmLabel: '버리기', cancelLabel: '계속 작성', danger: true });
  async function requestClose() {
    if (saving) return;
    if (dirty && !await confirmDiscard()) return;
    finish();
  }

  async function save(keepGoing: boolean) {
    if (lock.current) return;
    // Saving an opened log without changes only closes the sheet; the same log is not written again.
    if (log && !dirty) { finish(); return; }
    const min = temperature(minText), max = temperature(maxText);
    const empty = required.filter(([key]) => !String(draft[key] ?? '').trim()).map(([key]) => key);
    setMissing(empty); setError(''); setNotice('');
    const blocked = (message: string) => logEvent({ page: '일지', action: log ? '일지 수정' : '일지 추가', outcome: 'warn', siteId: site?.id, target: `${log?.id ?? '새 일지'} · 휴대폰 입력`, message });
    if (empty.length) { blocked(`필수 칸 비어 있음: ${empty.join(', ')}`); dialogRef.current?.querySelector<HTMLElement>(`#mobile-log-${empty[0]}`)?.focus(); return; }
    if ((min !== null && !Number.isFinite(min)) || (max !== null && !Number.isFinite(max))) { blocked('온도는 숫자로 입력해주세요.'); setError('온도는 숫자로 입력해주세요.'); return; }
    const volumeText = String(draft.volume ?? '').trim(), volume = volumeText === '' ? '' : Number(volumeText);
    if (volume !== '' && !Number.isFinite(volume)) { blocked('타설물량은 숫자로 입력해주세요.'); setError('타설물량은 숫자로 입력해주세요.'); return; }
    const input = { ...draft, site_id: site?.id || '', min_temp: min, max_temp: max, volume, strength: normalizeStrength(draft.strength) };
    lock.current = true; setSaving(true);
    try {
      if (log) await onUpdate(log.id, input); else await onAdd(input);
      if (!keepGoing) { finish(); return; }
      // Same-day pours usually share place, structure, weather and supplier.
      const next = { ...newLog(site?.id, String(logs.length + 2)), date: input.date, building: input.building, floor: input.floor, member_type: input.member_type, weather: input.weather, min_temp: min, max_temp: max, remicon_company: input.remicon_company };
      setDraft(next); setBaseline(next);
      setNotice(`${input.date.slice(5)} ${input.building} ${input.floor} 일지를 저장했습니다. 날짜·위치·날씨·레미콘사는 남겨 두었습니다.`);
    } catch (e) { setError(e instanceof Error ? e.message : '저장에 실패했습니다. 입력은 유지됩니다.'); }
    finally { lock.current = false; setSaving(false); }
  }

  async function handleDelete(): Promise<void> {
    if (!log || lock.current) return;
    lock.current = true; setSaving(true); setError(''); setNotice('');
    try {
      await onDelete(log.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : '삭제에 실패했습니다.');
    } finally {
      lock.current = false; setSaving(false);
    }
  }

  const fieldListIds: Partial<Record<'building' | 'floor' | 'remicon_company' | 'curing_protection', string>> = {
    building: 'mobile-log-suggest-building',
    remicon_company: 'mobile-log-suggest-remicon',
    curing_protection: 'mobile-log-suggest-protection',
  };
  const suggestions = logFieldSuggestions(logs);
  const field = (key: 'building' | 'floor' | 'remicon_company' | 'curing_protection', label: string, placeholder = '') => {
    const need = required.some(([name]) => name === key), bad = missing.includes(key);
    return <label htmlFor={`mobile-log-${key}`}><span>{label}{need && <span className="mobile-log-need" aria-hidden="true"> *</span>}</span>
      <input id={`mobile-log-${key}`} type="text" list={fieldListIds[key]} value={draft[key]} placeholder={placeholder} required={need} aria-invalid={bad || undefined} aria-describedby={bad ? `mobile-log-${key}-error` : undefined}
        onChange={e => set({ [key]: e.target.value })} />
      {bad && <span id={`mobile-log-${key}-error`} className="mobile-log-error">{`${label}을 입력해주세요.`}</span>}
    </label>;
  };
  const members = memberOptions.includes(draft.member_type) || !draft.member_type ? memberOptions : [...memberOptions, draft.member_type];
  const todayRef = todayWeather?.date ?? localToday();
  const dateOffset = validDate(draft.date) ? dayOffsetFrom(draft.date, todayRef) : null;
  const isTodayDate = dateOffset === 0;
  const matchedMobileDay = !isTodayDate && selectedDayWeather.data?.date === draft.date ? selectedDayWeather.data : null;
  const mobileBusy = activeWeatherFill.loading || (!isTodayDate && selectedDayWeather.loading);
  const mobileDayErr = activeWeatherFill.error || (!isTodayDate ? selectedDayWeather.error : '');
  const fillable = Boolean(
    site?.weather_area && validDate(draft.date) && dateOffset !== null && dateOffset <= 2 && !mobileBusy && !mobileDayErr
    && (!isTodayDate || canFillTodayWeather(draft.date, todayWeather))
  );
  const weatherSummary = isTodayDate && todayWeather
    ? todayWeatherSummary(todayWeather)
    : matchedMobileDay
      ? weatherSummaryText(matchedMobileDay)
      : '';
  const mobileDateLabel = validDate(draft.date) ? shortDate(draft.date, '.') : '';
  const mobileWeatherBtnLabel = mobileBusy
    ? `${isTodayDate ? '오늘' : mobileDateLabel} 날씨 불러오는 중...`
    : isTodayDate
      ? (weatherSummary ? `오늘 날씨 채우기 (${weatherSummary})` : '오늘 날씨 채우기')
      : mobileDateLabel
        ? (weatherSummary ? `${mobileDateLabel} 날씨 채우기 (${weatherSummary})` : `${mobileDateLabel} 날씨 채우기`)
        : '날씨 채우기';
  const tempInverted = isTempRangeInverted(temperature(minText), temperature(maxText));
  const curingGuide = evaluateCuringGuide({
    date: draft.date,
    minTemp: temperature(minText),
    maxTemp: temperature(maxText),
    weather: draft.weather,
    todayWeather,
    warnings: weatherWarnings,
    dayWeather: matchedMobileDay,
  });

  const fillMobileWeather = (): void => {
    const targetDate = draft.date;
    if (!fillable || !site?.weather_area) return;
    if (isTodayDate && todayWeather) {
      const nextMin = todayWeather.min !== null ? String(todayWeather.min) : minText;
      const nextMax = todayWeather.max !== null ? String(todayWeather.max) : maxText;
      const nextCond = todayWeather.condition ?? draft.weather;
      autoFilledRef.current = { min: nextMin, max: nextMax, weather: nextCond };
      setMinText(nextMin);
      setMaxText(nextMax);
      set({ weather: nextCond });
      setWeatherFill({ date: targetDate, loading: false, note: '오늘 기상청 예보를 채웠습니다.', error: '' });
      return;
    }
    if (matchedMobileDay) {
      const nextMin = matchedMobileDay.min !== null ? String(matchedMobileDay.min) : minText;
      const nextMax = matchedMobileDay.max !== null ? String(matchedMobileDay.max) : maxText;
      const nextCond = matchedMobileDay.condition ?? draft.weather;
      autoFilledRef.current = { min: nextMin, max: nextMax, weather: nextCond };
      setMinText(nextMin);
      setMaxText(nextMax);
      set({ weather: nextCond });
      const src = matchedMobileDay.source === 'asos' && matchedMobileDay.station ? `${matchedMobileDay.station} 관측소 실측값` : '기상청 예보';
      setWeatherFill({ date: targetDate, loading: false, note: `${shortDate(targetDate, '.')} ${src}을 채웠습니다.`, error: '' });
      return;
    }
    const { nx, ny } = site.weather_area;
    setWeatherFill({ date: targetDate, loading: true, note: '', error: '' });
    void (async () => {
      try {
        const result = await fetchSiteDayWeather(nx, ny, targetDate, todayWeather);
        if (draftDateRef.current !== targetDate) return;
        let appliedMin = '';
        let appliedMax = '';
        setMinText(prev => {
          appliedMin = result.min !== null ? String(result.min) : prev;
          return appliedMin;
        });
        setMaxText(prev => {
          appliedMax = result.max !== null ? String(result.max) : prev;
          return appliedMax;
        });
        setDraft(current => {
          if (current.date !== targetDate) return current;
          const nextCond = result.condition ?? current.weather;
          autoFilledRef.current = { min: appliedMin, max: appliedMax, weather: nextCond };
          return { ...current, weather: nextCond };
        });
        setNotice('');
        const src = result.source === 'asos' && result.station ? `${result.station} 관측소 실측값` : '기상청 예보';
        setWeatherFill({ date: targetDate, loading: false, note: `${shortDate(targetDate, '.')} ${src}을 채웠습니다.`, error: '' });
      } catch (e) {
        if (draftDateRef.current !== targetDate) return;
        setWeatherFill({ date: targetDate, loading: false, note: '', error: e instanceof Error ? e.message : '해당 날짜 날씨를 불러오지 못했습니다.' });
      }
    })();
  };

  const applyMobileChip = (chip: CuringSuggestion): void => {
    if (chip.field === 'watering') set({ curing_watering: toggleWateringValue(draft.curing_watering, chip.value) });
    else set({ curing_protection: toggleProtectionText(draft.curing_protection, chip.value) });
  };
  const latestLog = !log && logs.length
    ? [...logs].sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id))[0]
    : null;
  const latestNextFloor = latestLog ? nextFloorLabel(latestLog.floor) : null;
  const copyLatestToDraft = (): void => {
    if (!latestLog || !latestNextFloor) return;
    set({
      building: latestLog.building,
      floor: latestNextFloor.value,
      member_type: latestLog.member_type,
      remicon_company: latestLog.remicon_company,
      strength: latestLog.strength || '',
      volume: '',
      curing_watering: latestLog.curing_watering,
      curing_protection: latestLog.curing_protection,
      remarks: '',
    });
    setNotice(
      latestNextFloor.incremented
        ? `${latestLog.building} ${latestLog.floor} → ${latestNextFloor.value} 내용을 채웠습니다. 물량을 입력해주세요.`
        : `${latestLog.building} ${latestLog.floor} 내용을 채웠습니다. 층과 물량을 확인해주세요.`,
    );
    requestAnimationFrame(() => {
      dialogRef.current?.querySelector<HTMLInputElement>(latestNextFloor.incremented ? '#mobile-log-volume' : '#mobile-log-floor')?.focus();
    });
  };

  return (
    <dialog ref={dialogRef} className="mobile-log-sheet" aria-labelledby="mobile-log-title"
      onCancel={e => { if (saving || dirty) { e.preventDefault(); if (!saving) void requestClose(); } }}
      onClose={onClose}>
      <form className="mobile-log-form" onSubmit={e => { e.preventDefault(); void save(false); }} noValidate>
        <header className="mobile-log-head">
          <h2 id="mobile-log-title">{log ? '일지 수정' : '새 일지'}<small>{site?.name}</small></h2>
          <button type="button" className="mobile-log-close" aria-label="닫기" onClick={requestClose}>×</button>
        </header>
        <fieldset className="mobile-log-body" disabled={saving}>
          {error && <p className="mobile-log-alert" role="alert">{error}</p>}
          {latestLog && latestNextFloor && (
            <div className="mobile-log-copy-bar">
              <div className="mobile-log-copy-text">
                <strong>{latestNextFloor.incremented ? '직전 타설 불러오기 (+1층)' : '직전 타설 불러오기'}</strong>
                <span>
                  {latestNextFloor.incremented
                    ? `${latestLog.building} ${latestLog.floor} → ${latestNextFloor.value}`
                    : `${latestLog.building} ${latestLog.floor} (층 직접 수정)`}
                  {latestLog.remicon_company ? ` · ${latestLog.remicon_company}` : ''}
                  {latestLog.strength ? ` · ${latestLog.strength}` : ''}
                </span>
              </div>
              <button type="button" className="ui-button ui-primary mobile-log-copy-btn" onClick={copyLatestToDraft}>
                {latestNextFloor.incremented ? '+1층 채우기' : '직전 채우기'}
              </button>
            </div>
          )}

          <fieldset className="mobile-log-group"><legend>날짜·위치</legend>
            <label htmlFor="mobile-log-date"><span>일자<span className="mobile-log-need" aria-hidden="true"> *</span></span>
              <input id="mobile-log-date" type="date" value={draft.date} required aria-invalid={missing.includes('date') || undefined} onChange={e => {
                const nextDate = e.target.value;
                const auto = autoFilledRef.current;
                if (nextDate !== draft.date && auto && minText === auto.min && maxText === auto.max && draft.weather === auto.weather) {
                  autoFilledRef.current = null;
                  setMinText('');
                  setMaxText('');
                  set({ date: nextDate, weather: '' });
                } else {
                  set({ date: nextDate });
                }
              }} />
              {missing.includes('date') && <span className="mobile-log-error">일자를 입력해주세요.</span>}
            </label>
            <div className="mobile-log-pair">{field('building', '동(구역)', '예: 101동')}{field('floor', '층', '예: 15F')}</div>
          </fieldset>

          <fieldset className="mobile-log-group" id="mobile-log-member_type" tabIndex={-1} aria-invalid={missing.includes('member_type') || undefined}><legend>부위<span className="mobile-log-need" aria-hidden="true"> *</span></legend>
            <div className="mobile-log-chips">{members.map(option => <label key={option} className="mobile-log-chip">
              <input type="radio" name="mobile-log-member" value={option} checked={draft.member_type === option} onChange={() => set({ member_type: option })} />{option}
            </label>)}</div>
            {missing.includes('member_type') && <span className="mobile-log-error">부위를 골라주세요.</span>}
          </fieldset>

          <fieldset className="mobile-log-group"><legend>날씨</legend>
            {site?.weather_area && (
              <div className="mobile-weather-fill">
                <button type="button" className="ui-button ui-primary mobile-weather-fill-btn" disabled={!fillable} onClick={fillMobileWeather}>
                  {mobileWeatherBtnLabel}
                </button>
                {mobileDayErr ? (
                  <p className="log-weather-helper-error mobile-weather-fill-note" role="alert">{mobileDayErr}</p>
                ) : activeWeatherFill.note ? (
                  <p className="ui-note mobile-weather-fill-note" role="status">{activeWeatherFill.note}</p>
                ) : !fillable && !mobileBusy && (
                  <p className="ui-note mobile-weather-fill-note">
                    {dateOffset !== null && dateOffset > 2
                      ? '미래 날짜는 모레까지만 예보를 불러올 수 있습니다.'
                      : isTodayDate && !todayWeather
                        ? (weatherError || '오늘 날씨를 불러오는 중입니다.')
                        : '일자를 입력하면 해당 날짜 날씨를 채울 수 있습니다.'}
                  </p>
                )}
              </div>
            )}
            <div className="mobile-log-chips">{(weatherOptions.includes(draft.weather) ? weatherOptions : [...weatherOptions, draft.weather]).map(option => <label key={option || 'none'} className="mobile-log-chip">
              <input type="radio" name="mobile-log-weather" value={option} checked={draft.weather === option} onChange={() => set({ weather: option })} />{option || '미입력'}
            </label>)}</div>
            {/* type=number keeps the minus key on phone keyboards for sub-zero readings. */}
            <div className="mobile-log-pair">
              <label htmlFor="mobile-log-min">최저온도<span className="mobile-log-unit"><input id="mobile-log-min" type="number" step="0.1" value={minText} aria-invalid={tempInverted || undefined} aria-describedby={tempInverted ? 'mobile-log-temp-error' : undefined} onChange={e => { setMinText(e.target.value); setNotice(''); if (error === TEMP_RANGE_ERROR_MESSAGE) setError(''); }} /><span aria-hidden="true">°C</span></span></label>
              <label htmlFor="mobile-log-max">최고온도<span className="mobile-log-unit"><input id="mobile-log-max" type="number" step="0.1" value={maxText} aria-invalid={tempInverted || undefined} aria-describedby={tempInverted ? 'mobile-log-temp-error' : undefined} onChange={e => { setMaxText(e.target.value); setNotice(''); if (error === TEMP_RANGE_ERROR_MESSAGE) setError(''); }} /><span aria-hidden="true">°C</span></span></label>
            </div>
            {tempInverted && <span id="mobile-log-temp-error" className="mobile-log-error" role="alert">{TEMP_RANGE_ERROR_MESSAGE}</span>}
          </fieldset>

          <fieldset className="mobile-log-group"><legend>콘크리트</legend>
            {field('remicon_company', '레미콘사')}
            <div className="mobile-log-pair">
              <label htmlFor="mobile-log-strength">타설강도<input id="mobile-log-strength" type="text" list="mobile-log-suggest-strength" placeholder="예: 27 또는 40-210" value={draft.strength || ''} onChange={e => set({ strength: e.target.value })} onBlur={e => set({ strength: normalizeStrength(e.target.value) })} /></label>
              <label htmlFor="mobile-log-volume">
                <span className="mobile-log-label-row">
                  타설물량
                  {(() => {
                    const preview = volumeTruckPreview(draft.volume);
                    return preview ? (
                      <span className={`mobile-volume-trucks${preview.high ? ' is-high' : ''}`}>
                        {` · ${preview.label}`}
                      </span>
                    ) : null;
                  })()}
                </span>
                <span className="mobile-log-unit"><input id="mobile-log-volume" type="text" inputMode="decimal" value={draft.volume ?? ''} onChange={e => set({ volume: e.target.value === '' ? '' : e.target.value })} /><span aria-hidden="true">m³</span></span>
              </label>
            </div>
          </fieldset>

          <fieldset className="mobile-log-group"><legend>양생</legend>
            <MobileCuringNotice guide={curingGuide} watering={draft.curing_watering} protection={draft.curing_protection} onApplyChip={applyMobileChip} />
            <label htmlFor="mobile-log-watering">살수<WateringSelect id="mobile-log-watering" value={draft.curing_watering} onChange={e => set({ curing_watering: e.target.value })} /></label>
            {field('curing_protection', '보양', '예: 비닐 보양')}
          </fieldset>

          {log && <button type="button" className="mobile-log-delete ui-button ui-danger" disabled={saving} onClick={() => { void handleDelete(); }}>이 일지 삭제</button>}
        </fieldset>
        {notice && <p className="mobile-log-notice" role="status">{notice}</p>}
        <datalist id="mobile-log-suggest-building">{suggestions.building.map(v => <option key={v} value={v} />)}</datalist>
        <datalist id="mobile-log-suggest-remicon">{suggestions.remicon_company.map(v => <option key={v} value={v} />)}</datalist>
        <datalist id="mobile-log-suggest-strength">{suggestions.strength.map(v => <option key={v} value={v} />)}</datalist>
        <datalist id="mobile-log-suggest-protection">{suggestions.curing_protection.map(v => <option key={v} value={v} />)}</datalist>
        <footer className="mobile-log-foot">
          <button type="submit" className="mobile-log-primary" disabled={saving}>{saving ? '저장 중…' : '저장'}</button>
          {log ? <button type="button" className="mobile-log-secondary" onClick={requestClose} disabled={saving}>취소</button>
            : <button type="button" className="mobile-log-secondary" onClick={() => { void save(true); }} disabled={saving}>이어서 입력</button>}
        </footer>
      </form>
    </dialog>
  );
}
