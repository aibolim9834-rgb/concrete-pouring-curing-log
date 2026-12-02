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
const WARNING_REFRESH_MS = 10 * 60 * 1000;

// 현장 기상 위치의 오늘 날씨를 30분 주기로 조회한다. 실패 시 이전 값을 유지하고 오류 문구를 남긴다.
export function useTodayWeather(nx?: number, ny?: number): TodayWeatherState {
  const [state, setState] = useState<TodayWeatherState>({ grid: '', weather: null, at: 0, error: '' });
  const grid = nx && ny ? `${nx},${ny}` : '';

  useEffect(() => {
    if (!grid) return;
    let alive = true;
    let last = 0;
    const load = async (): Promise<void> => {
      last = Date.now();
      try {
        const response = await fetch(`/api/weather?nx=${nx}&ny=${ny}`);
        const body = await response.json().catch(() => ({ error: '오늘 날씨를 불러오지 못했습니다.' }));
        if (!response.ok) throw new Error(body.error || '오늘 날씨를 불러오지 못했습니다.');
        if (alive) setState({ grid, weather: body as TodayWeather, at: Date.now(), error: '' });
      } catch (e) {
        const error = e instanceof Error && e.message !== 'Failed to fetch' ? e.message : '오늘 날씨를 불러오지 못했습니다. 연결을 확인해주세요.';
        if (alive) setState(prev => (prev.grid === grid ? { ...prev, error } : { grid, weather: null, at: 0, error }));
      }
    };
    void load();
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

  return state.grid === grid ? state : { grid, weather: null, at: 0, error: '' };
}

// 현장 특보구역의 기상특보를 10분 주기로 조회한다. 실패 시 이전 특보를 유지한다.
export function useWeatherWarnings(code?: string): WeatherWarningsState {
  const [state, setState] = useState<WeatherWarningsState>({ code: '', data: null, error: '' });

  useEffect(() => {
    if (!code) return;
    let alive = true;
    let last = 0;
    const load = async (): Promise<void> => {
      last = Date.now();
      try {
        const response = await fetch(`/api/weather-warning?code=${code}`);
        const body = await response.json().catch(() => ({ error: '기상특보를 불러오지 못했습니다.' }));
        if (!response.ok) throw new Error(body.error || '기상특보를 불러오지 못했습니다.');
        if (alive) setState({ code, data: body as SiteWarnings, error: '' });
      } catch (e) {
        const error = e instanceof Error && e.message !== 'Failed to fetch' ? e.message : '기상특보를 불러오지 못했습니다.';
        if (alive) setState(prev => (prev.code === code ? { ...prev, error } : { code, data: null, error }));
      }
    };
    void load();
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

  return state.code === code ? state : { code: code ?? '', data: null, error: '' };
}

const dayWeatherCache = new Map<string, DayWeather>();

// 선택한 날짜의 날씨(과거 ASOS 실측 또는 오늘~모레 단기예보)를 조회하고 브라우저 세션 동안 캐시한다.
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
  const cached = dayWeatherCache.get(cacheKey);
  if (cached) return cached;
  try {
    const response = await fetch(`/api/weather-day?nx=${nx}&ny=${ny}&date=${encodeURIComponent(date)}`);
    const body = await response.json().catch(() => ({ error: '해당 날짜 날씨를 불러오지 못했습니다.' }));
    if (!response.ok) throw new Error(body.error || '해당 날짜 날씨를 불러오지 못했습니다.');
    const result = body as DayWeather;
    dayWeatherCache.set(cacheKey, result);
    return result;
  } catch (e) {
    throw new Error(e instanceof Error && e.message !== 'Failed to fetch' ? e.message : '해당 날짜 날씨를 불러오지 못했습니다. 연결을 확인해주세요.');
  }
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
  const [state, setState] = useState<SelectedDateWeatherState>({ key: '', data: null, loading: false, error: '' });

  useEffect(() => {
    if (!shouldFetch || !nx || !ny) return;
    const cached = dayWeatherCache.get(targetKey);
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
  const cached = dayWeatherCache.get(targetKey);
  if (cached) return { key: targetKey, data: cached, loading: false, error: '' };
  return state.key === targetKey ? state : { key: targetKey, data: null, loading: true, error: '' };
}
