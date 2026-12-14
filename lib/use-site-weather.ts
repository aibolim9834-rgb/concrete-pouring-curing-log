'use client';

import { useEffect, useState } from 'react';
import type { SiteWarnings } from './kma-warning';
import type { TodayWeather } from './kma-weather';
import { dayOffsetFrom, DayWeather } from './kma-asos';

export interface TodayWeatherState {
  grid: string;
  weather: TodayWeather | null;
  at: number;
  error: string;
}

export interface WeatherWarningsState {
  code: string;
  data: SiteWarnings | null;
  error: string;
}

const WEATHER_REFRESH_MS = 30 * 60 * 1000;
const WEATHER_FRESH_MS = 15 * 60 * 1000;
const WEATHER_MAX_AGE_MS = 60 * 60 * 1000;
const WARNING_REFRESH_MS = 10 * 60 * 1000;
const WARNING_MAX_AGE_MS = 20 * 60 * 1000;
const PAST_DAY_WEATHER_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const FORECAST_DAY_WEATHER_MAX_AGE_MS = 60 * 60 * 1000;
const WEATHER_STORAGE_KEY = 'cp_weather_cache_v1';
const WARNING_STORAGE_KEY = 'cp_warning_cache_v1';
const DAY_WEATHER_STORAGE_KEY = 'cp_day_weather_cache_v1';
const MAX_CACHE_ENTRIES = 20;
const MAX_DAY_CACHE_ENTRIES = 60;

interface CachedEntry<T> {
  value: T;
  at: number;
}

const weatherMemCache = new Map<string, CachedEntry<TodayWeather>>();
const warningMemCache = new Map<string, CachedEntry<SiteWarnings>>();
// localStorage 원문 문자열이 바뀔 때만 JSON.parse를 수행해 렌더마다 반복 파싱을 없앤다.
const storageRawCache = new Map<string, { raw: string; map: Record<string, CachedEntry<unknown>> }>();

function todayLocalYmd(now = Date.now()): string {
  const d = new Date(now);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function readStorageMap<T>(storageKey: string): Record<string, CachedEntry<T>> {
  if (typeof window === 'undefined' || !window.localStorage) return {};
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) {
      storageRawCache.delete(storageKey);
      return {};
    }
    const cached = storageRawCache.get(storageKey);
    if (cached && cached.raw === raw) {
      return cached.map as Record<string, CachedEntry<T>>;
    }
    const parsed = JSON.parse(raw) as unknown;
    const map = parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, CachedEntry<unknown>>)
      : {};
    storageRawCache.set(storageKey, { raw, map });
    return map as Record<string, CachedEntry<T>>;
  } catch {
    return {};
  }
}

function writeStorageEntry<T>(
  storageKey: string,
  key: string,
  entry: CachedEntry<T>,
  maxEntries = MAX_CACHE_ENTRIES,
): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    const nextMap: Record<string, CachedEntry<T>> = { ...readStorageMap<T>(storageKey), [key]: entry };
    const trimmed = Object.entries(nextMap)
      .sort((a, b) => (b[1]?.at ?? 0) - (a[1]?.at ?? 0))
      .slice(0, maxEntries);
    const trimmedMap = Object.fromEntries(trimmed);
    const raw = JSON.stringify(trimmedMap);
    window.localStorage.setItem(storageKey, raw);
    storageRawCache.set(storageKey, { raw, map: trimmedMap as Record<string, CachedEntry<unknown>> });
  } catch {
    // 브라우저 저장 공간 제한·시크릿 모드에서는 메모리 캐시만 사용한다.
  }
}

export function readCachedWeather(grid: string, now = Date.now()): CachedEntry<TodayWeather> | null {
  if (!grid) return null;
  const today = todayLocalYmd(now);
  const fromMem = weatherMemCache.get(grid);
  if (fromMem && fromMem.value.date === today && now - fromMem.at <= WEATHER_MAX_AGE_MS) return fromMem;
  const fromStore = readStorageMap<TodayWeather>(WEATHER_STORAGE_KEY)[grid];
  if (fromStore && fromStore.value && fromStore.value.date === today && typeof fromStore.at === 'number' && now - fromStore.at <= WEATHER_MAX_AGE_MS) {
    weatherMemCache.set(grid, fromStore);
    return fromStore;
  }
  return null;
}

export function writeCachedWeather(grid: string, weather: TodayWeather, at = Date.now()): void {
  if (!grid) return;
  const entry: CachedEntry<TodayWeather> = { value: weather, at };
  weatherMemCache.set(grid, entry);
  writeStorageEntry(WEATHER_STORAGE_KEY, grid, entry);
}

export function readCachedWarnings(code: string, now = Date.now()): CachedEntry<SiteWarnings> | null {
  if (!code) return null;
  const fromMem = warningMemCache.get(code);
  if (fromMem && now - fromMem.at <= WARNING_MAX_AGE_MS) return fromMem;
  const fromStore = readStorageMap<SiteWarnings>(WARNING_STORAGE_KEY)[code];
  if (fromStore && fromStore.value && typeof fromStore.at === 'number' && now - fromStore.at <= WARNING_MAX_AGE_MS) {
    warningMemCache.set(code, fromStore);
    return fromStore;
  }
  return null;
}

export function writeCachedWarnings(code: string, data: SiteWarnings, at = Date.now()): void {
  if (!code) return;
  const entry: CachedEntry<SiteWarnings> = { value: data, at };
  warningMemCache.set(code, entry);
  writeStorageEntry(WARNING_STORAGE_KEY, code, entry);
}

// 현장 기상 위치의 오늘 날씨를 30분 주기로 조회한다. 캐시가 있으면 즉시 표시하고 필요 시 뒤에서 갱신한다.
export function useTodayWeather(nx?: number, ny?: number): TodayWeatherState {
  const grid = nx && ny ? `${nx},${ny}` : '';
  const cached = grid ? readCachedWeather(grid) : null;
  const [state, setState] = useState<TodayWeatherState>(() => (
    cached ? { grid, weather: cached.value, at: cached.at, error: '' } : { grid: '', weather: null, at: 0, error: '' }
  ));

  useEffect(() => {
    if (!grid) return;
    let alive = true;
    const initial = readCachedWeather(grid);
    let last = initial?.at ?? 0;
    if (initial) {
      setState({ grid, weather: initial.value, at: initial.at, error: '' });
    }
    const load = async (): Promise<void> => {
      last = Date.now();
      try {
        const response = await fetch(`/api/weather?nx=${nx}&ny=${ny}`);
        const body = await response.json().catch(() => ({ error: '오늘 날씨를 불러오지 못했습니다.' }));
        if (!response.ok) throw new Error(body.error || '오늘 날씨를 불러오지 못했습니다.');
        const fetchedAt = Date.now();
        writeCachedWeather(grid, body as TodayWeather, fetchedAt);
        if (alive) setState({ grid, weather: body as TodayWeather, at: fetchedAt, error: '' });
      } catch (e) {
        const error = e instanceof Error && e.message !== 'Failed to fetch' ? e.message : '오늘 날씨를 불러오지 못했습니다. 연결을 확인해주세요.';
        if (alive) setState(prev => (prev.grid === grid ? { ...prev, error } : { grid, weather: null, at: 0, error }));
      }
    };
    // 15분 이내 신선한 캐시가 있으면 즉시 표시하고 불필요한 재요청은 생략한다.
    if (!initial || Date.now() - initial.at >= WEATHER_FRESH_MS) {
      void load();
    }
    const timer = setInterval(() => void load(), WEATHER_REFRESH_MS);
    const onVisible = (): void => {
      if (document.visibilityState === 'visible' && Date.now() - last >= WEATHER_REFRESH_MS) void load();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      alive = false;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [grid, nx, ny]);

  if (state.grid === grid) return state;
  if (cached) return { grid, weather: cached.value, at: cached.at, error: '' };
  return { grid, weather: null, at: 0, error: '' };
}

// 현장 특보구역의 기상특보를 10분 주기로 조회한다. 캐시가 있으면 즉시 표시하고 실패 시 이전 특보를 유지한다.
export function useWeatherWarnings(code?: string): WeatherWarningsState {
  const cached = code ? readCachedWarnings(code) : null;
  const [state, setState] = useState<WeatherWarningsState>(() => (
    cached && code ? { code, data: cached.value, error: '' } : { code: '', data: null, error: '' }
  ));

  useEffect(() => {
    if (!code) return;
    let alive = true;
    const initial = readCachedWarnings(code);
    let last = initial?.at ?? 0;
    if (initial) {
      setState({ code, data: initial.value, error: '' });
    }
    const load = async (): Promise<void> => {
      last = Date.now();
      try {
        const response = await fetch(`/api/weather-warning?code=${code}`);
        const body = await response.json().catch(() => ({ error: '기상특보를 불러오지 못했습니다.' }));
        if (!response.ok) throw new Error(body.error || '기상특보를 불러오지 못했습니다.');
        writeCachedWarnings(code, body as SiteWarnings, Date.now());
        if (alive) setState({ code, data: body as SiteWarnings, error: '' });
      } catch (e) {
        const error = e instanceof Error && e.message !== 'Failed to fetch' ? e.message : '기상특보를 불러오지 못했습니다.';
        if (alive) setState(prev => (prev.code === code ? { ...prev, error } : { code, data: null, error }));
      }
    };
    if (!initial || Date.now() - initial.at >= WARNING_REFRESH_MS) {
      void load();
    }
    const timer = setInterval(() => void load(), WARNING_REFRESH_MS);
    const onVisible = (): void => {
      if (document.visibilityState === 'visible' && Date.now() - last >= WARNING_REFRESH_MS) void load();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      alive = false;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [code]);

  if (state.code === code) return state;
  if (cached && code) return { code, data: cached.value, error: '' };
  return { code: code ?? '', data: null, error: '' };
}

const dayWeatherCache = new Map<string, CachedEntry<DayWeather>>();
const dayWeatherInFlight = new Map<string, Promise<DayWeather>>();

function isFreshDayWeather(entry: CachedEntry<DayWeather> | undefined, now: number): entry is CachedEntry<DayWeather> {
  if (!entry || !entry.value || typeof entry.at !== 'number') return false;
  const maxAge = entry.value.source === 'asos' ? PAST_DAY_WEATHER_MAX_AGE_MS : FORECAST_DAY_WEATHER_MAX_AGE_MS;
  return now - entry.at <= maxAge;
}

export function readCachedDayWeather(cacheKey: string, now = Date.now()): DayWeather | null {
  if (!cacheKey) return null;
  const fromMem = dayWeatherCache.get(cacheKey);
  if (isFreshDayWeather(fromMem, now)) return fromMem.value;
  const fromStore = readStorageMap<DayWeather>(DAY_WEATHER_STORAGE_KEY)[cacheKey];
  if (isFreshDayWeather(fromStore, now)) {
    dayWeatherCache.set(cacheKey, fromStore);
    return fromStore.value;
  }
  return null;
}

export function writeCachedDayWeather(cacheKey: string, data: DayWeather, at = Date.now()): void {
  if (!cacheKey) return;
  const entry: CachedEntry<DayWeather> = { value: data, at };
  dayWeatherCache.set(cacheKey, entry);
  writeStorageEntry(DAY_WEATHER_STORAGE_KEY, cacheKey, entry, MAX_DAY_CACHE_ENTRIES);
}

// 선택한 날짜의 날씨(과거 ASOS 실측 또는 오늘~모레 단기예보)를 조회하고 브라우저에 캐시한다.
export async function fetchSiteDayWeather(
  nx: number,
  ny: number,
  date: string,
  todayWeather: TodayWeather | null,
): Promise<DayWeather> {
  if (todayWeather && date === todayWeather.date && (todayWeather.min !== null || todayWeather.max !== null || todayWeather.condition !== null)) {
    return { date, min: todayWeather.min, max: todayWeather.max, condition: todayWeather.condition, source: 'forecast', station: '' };
  }
  const cacheKey = `${nx},${ny}:${date}`;
  const cached = readCachedDayWeather(cacheKey);
  if (cached) return cached;
  const inflight = dayWeatherInFlight.get(cacheKey);
  if (inflight) return inflight;
  const request = (async (): Promise<DayWeather> => {
    try {
      const response = await fetch(`/api/weather-day?nx=${nx}&ny=${ny}&date=${encodeURIComponent(date)}`);
      const body = await response.json().catch(() => ({ error: '해당 날짜 날씨를 불러오지 못했습니다.' }));
      if (!response.ok) throw new Error(body.error || '해당 날짜 날씨를 불러오지 못했습니다.');
      const result = body as DayWeather;
      writeCachedDayWeather(cacheKey, result);
      return result;
    } catch (e) {
      throw new Error(e instanceof Error && e.message !== 'Failed to fetch' ? e.message : '해당 날짜 날씨를 불러오지 못했습니다. 연결을 확인해주세요.');
    }
  })();
  dayWeatherInFlight.set(cacheKey, request);
  return request.finally(() => {
    if (dayWeatherInFlight.get(cacheKey) === request) dayWeatherInFlight.delete(cacheKey);
  });
}

export interface SelectedDateWeatherState {
  key: string;
  data: DayWeather | null;
  loading: boolean;
  error: string;
}

// 입력 행의 일자(과거 또는 내일·모레)가 바뀔 때 해당 날짜 기상 정보를 자동으로 미리 불러온다.
export function useSelectedDateWeather(
  nx: number | undefined,
  ny: number | undefined,
  date: string,
  todayRef: string,
  todayWeather: TodayWeather | null,
): SelectedDateWeatherState {
  const offset = nx && ny ? dayOffsetFrom(date, todayRef) : null;
  const shouldFetch = Boolean(nx && ny && offset !== null && offset !== 0 && offset <= 2);
  const targetKey = shouldFetch ? `${nx},${ny}:${date}` : '';
  const initialCached = targetKey ? readCachedDayWeather(targetKey) : null;
  const [state, setState] = useState<SelectedDateWeatherState>(() => (
    initialCached ? { key: targetKey, data: initialCached, loading: false, error: '' } : { key: '', data: null, loading: false, error: '' }
  ));

  useEffect(() => {
    if (!shouldFetch || !nx || !ny) return;
    const cached = readCachedDayWeather(targetKey);
    if (cached) {
      setState({ key: targetKey, data: cached, loading: false, error: '' });
      return;
    }
    let alive = true;
    setState({ key: targetKey, data: null, loading: true, error: '' });
    const timer = setTimeout(() => {
      void fetchSiteDayWeather(nx, ny, date, todayWeather).then(
        result => { if (alive) setState({ key: targetKey, data: result, loading: false, error: '' }); },
        err => { if (alive) setState({ key: targetKey, data: null, loading: false, error: err instanceof Error ? err.message : '해당 날짜 날씨를 불러오지 못했습니다.' }); },
      );
    }, 180);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [shouldFetch, targetKey, nx, ny, date, todayWeather]);

  if (!shouldFetch) return { key: '', data: null, loading: false, error: '' };
  const cached = readCachedDayWeather(targetKey);
  if (cached) return { key: targetKey, data: cached, loading: false, error: '' };
  return state.key === targetKey ? state : { key: targetKey, data: null, loading: true, error: '' };
}
