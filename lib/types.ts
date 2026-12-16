import type { WeatherArea } from './kma-area';

export type ReportItem =
  | 'title'
  | 'date'
  | 'building'
  | 'floor'
  | 'member'
  | 'temp'
  | 'weather'
  | 'remicon'
  | 'strength'
  | 'volume'
  | 'trucks'
  | 'watering'
  | 'protection'
  | 'remarks';

export type ReportFormat = 'A' | 'B'; // A 간단 (한 줄씩), B 항목형 (■ 항목)

// What sites.report_options holds. Items missing from a stored value (added to the app later) use their default.
export interface ReportOptions {
  format: ReportFormat;
  items: Partial<Record<ReportItem, boolean>>;
}

export interface Site {
  id: string;
  name: string;
  code?: string;
  address?: string;
  weather_area?: WeatherArea | null; // 현장 주소로 찾은 기상청 단기예보 위치 (오늘 날씨 카드)
  created_at?: string;
  // 진행 (active, the default) or 종료 (closed). A closed site keeps all its records and is shown read-only.
  status?: 'active' | 'closed';
  closed_at?: string | null; // 종료일 (YYYY-MM-DD), set only while closed
  report_options?: ReportOptions | null; // 일일 보고 문구 창에서 이 현장에 마지막으로 고른 형식·항목
}

export interface PouringLog {
  id: string;
  site_id: string;
  category: string; // 구분 (e.g. 1, 2, 3...)
  date: string; // 일자 (YYYY-MM-DD)
  building: string; // 동(구역)
  floor: string; // 층
  member_type: string; // 벽/슬라브 (구조부위)
  min_temp: number | null; // 최저온도 (°C)
  max_temp: number | null; // 최고온도 (°C)
  weather: '맑음' | '흐림' | '비' | '눈' | string; // 기상 (눈/비/맑음)
  remicon_company: string; // 레미콘사
  strength?: string; // 타설강도 (e.g. 24MPa, 25-24-150 등)
  volume?: number | string | null; // 타설물량 (m³)
  curing_watering: string; // 양생방법 - 살수
  curing_protection: string; // 양생방법 - 보양
  remarks?: string; // 비고
  created_at?: string;
}

export type PouringLogInput = Omit<PouringLog, 'id' | 'created_at'>;
