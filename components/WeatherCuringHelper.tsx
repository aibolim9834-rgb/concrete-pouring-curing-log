'use client';

import React from 'react';
import type { Site } from '@/lib/types';
import type { SiteWarnings } from '@/lib/kma-warning';
import type { TodayWeather } from '@/lib/kma-weather';
import {
  canFillTodayWeather,
  CuringGuide,
  CuringSuggestion,
  evaluateCuringGuide,
  hasProtectionItem,
  todayWeatherSummary,
  weatherSummaryText,
} from '@/lib/curing-guide';
import { dayOffsetFrom, DayWeather } from '@/lib/kma-asos';
import { shortDate } from '@/lib/date-only';
import { localToday } from '@/lib/log-data';
import { validDate } from '@/lib/pouring-progress';

interface LogWeatherHelperBarProps {
  site: Site | undefined;
  date: string;
  minTemp: number | null;
  maxTemp: number | null;
  weather: string;
  watering: string;
  protection: string;
  todayWeather: TodayWeather | null;
  weatherError: string;
  warnings: SiteWarnings | null;
  dayWeather?: DayWeather | null;
  dayWeatherLoading?: boolean;
  dayWeatherError?: string;
  fillLoading?: boolean;
  fillNotice?: string;
  fillError?: string;
  onFillWeather: () => void;
  onApplyChip: (chip: CuringSuggestion) => void;
}

function chipApplied(chip: CuringSuggestion, watering: string, protection: string): boolean {
  return chip.field === 'watering'
    ? watering === chip.value
    : hasProtectionItem(protection, chip.value);
}

function buildFillMeta(
  site: Site | undefined,
  date: string,
  minTemp: number | null,
  maxTemp: number | null,
  weather: string,
  todayWeather: TodayWeather | null,
  weatherError: string,
  dayWeather: DayWeather | null,
  dayWeatherLoading: boolean,
  dayWeatherError: string,
  fillLoading: boolean,
  fillNotice: string,
  fillError: string,
): { enabled: boolean; buttonLabel: string; hint: string; activeError: string } {
  if (!site?.weather_area) {
    return { enabled: false, buttonLabel: '날씨 채우기', hint: '현장 관리에서 기상 위치를 등록하면 날짜별 날씨를 채울 수 있습니다.', activeError: '' };
  }
  if (!validDate(date)) {
    return { enabled: false, buttonLabel: '날씨 채우기', hint: '일자를 올바르게 입력하면 해당 날짜 날씨를 채울 수 있습니다.', activeError: '' };
  }
  const today = todayWeather?.date ?? localToday();
  const offset = dayOffsetFrom(date, today);
  const dateLabel = shortDate(date, '.');
  if (offset !== null && offset > 2) {
    return { enabled: false, buttonLabel: `${dateLabel} 날씨 채우기`, hint: '미래 날짜는 모레까지만 예보를 불러올 수 있습니다.', activeError: '' };
  }
  if (offset === 0) {
    const summary = todayWeather ? todayWeatherSummary(todayWeather) : '';
    const ready = canFillTodayWeather(date, todayWeather);
    const matches = Boolean(todayWeather && ready && (todayWeather.min === null || minTemp === todayWeather.min) && (todayWeather.max === null || maxTemp === todayWeather.max) && (!todayWeather.condition || weather === todayWeather.condition));
    return {
      enabled: ready && !fillLoading,
      buttonLabel: fillLoading ? '오늘 날씨 조회 중...' : summary ? `오늘 날씨 채우기 (${summary})` : '오늘 날씨 채우기',
      hint: fillNotice || (!todayWeather ? (weatherError || '오늘 날씨를 불러오는 중입니다.') : matches ? '오늘 기상청 예보값이 새 일지에 반영되었습니다. 필요 시 직접 수정할 수 있습니다.' : `오늘(${dateLabel}) 새 일지에 최저·최고온도와 기상을 채웁니다.`),
      activeError: fillError,
    };
  }
  const busy = fillLoading || dayWeatherLoading;
  const matchedDay = dayWeather && dayWeather.date === date ? dayWeather : null;
  const daySummary = matchedDay ? weatherSummaryText(matchedDay) : '';
  const combinedError = fillError || dayWeatherError;
  const matchesDay = Boolean(matchedDay && (matchedDay.min === null || minTemp === matchedDay.min) && (matchedDay.max === null || maxTemp === matchedDay.max) && (!matchedDay.condition || weather === matchedDay.condition) && (minTemp !== null || maxTemp !== null || weather !== ''));
  const srcLabel = matchedDay?.source === 'asos' && matchedDay.station ? `${matchedDay.station} 관측소 실측값` : '기상청 단기예보';
  return {
    enabled: !busy && !dayWeatherError,
    buttonLabel: busy ? `${dateLabel} 날씨 불러오는 중...` : daySummary ? `${dateLabel} 날씨 채우기 (${daySummary})` : `${dateLabel} 날씨 채우기`,
    hint: fillNotice || (busy ? `${dateLabel} 기상청 자료를 불러오는 중입니다.` : matchedDay ? (matchesDay ? `${dateLabel} ${srcLabel}이 새 일지에 반영되었습니다. 필요 시 직접 수정할 수 있습니다.` : `${dateLabel} ${srcLabel} — 버튼을 누르면 새 일지에 채웁니다.`) : `${dateLabel} 기상청 자료를 불러옵니다.`),
    activeError: combinedError,
  };
}

// PC 타설일지 표 바로 위에 표시되는 날짜별 날씨 채우기 + 한중/서중/우천 양생 도우미 바
export const LogWeatherHelperBar: React.FC<LogWeatherHelperBarProps> = ({
  site,
  date,
  minTemp,
  maxTemp,
  weather,
  watering,
  protection,
  todayWeather,
  weatherError,
  warnings,
  dayWeather = null,
  dayWeatherLoading = false,
  dayWeatherError = '',
  fillLoading = false,
  fillNotice = '',
  fillError = '',
  onFillWeather,
  onApplyChip,
}) => {
  const { enabled, buttonLabel, hint, activeError } = buildFillMeta(
    site, date, minTemp, maxTemp, weather, todayWeather, weatherError,
    dayWeather, dayWeatherLoading, dayWeatherError, fillLoading, fillNotice, fillError,
  );
  const guide: CuringGuide | null = evaluateCuringGuide({ date, minTemp, maxTemp, weather, todayWeather, warnings, dayWeather });

  return (
    <div className={`log-weather-helper${guide ? ` is-${guide.kind}` : ''}`} role="region" aria-label="날씨 자동 채우기 및 양생 안내">
      <button
        type="button"
        className="ui-button ui-primary log-weather-fill-btn"
        disabled={!enabled}
        title={activeError || hint}
        onClick={onFillWeather}
      >
        {buttonLabel}
      </button>
      {activeError && <span className="log-weather-helper-error" role="alert">{activeError}</span>}
      {guide ? (
        <>
          <div className="log-curing-guide-text" role="status">
            <span className={`log-curing-badge is-${guide.kind}`}>{guide.badge}</span>
            <span>{guide.message}</span>
            <span className="log-curing-ref">(KCS 참고)</span>
          </div>
          <div className="log-curing-chips" aria-label="권장 양생 빠른 입력">
            <span className="log-curing-chips-label">빠른 입력:</span>
            {guide.chips.map(chip => {
              const applied = chipApplied(chip, watering, protection);
              return (
                <button
                  key={`${chip.field}-${chip.label}`}
                  type="button"
                  className={`log-curing-chip${applied ? ' is-applied' : ''}`}
                  aria-pressed={applied}
                  onClick={() => onApplyChip(chip)}
                >
                  {applied ? `✓ ${chip.label}` : `+ ${chip.label}`}
                </button>
              );
            })}
          </div>
        </>
      ) : (
        !activeError && <span className="log-weather-helper-hint">{hint}</span>
      )}
    </div>
  );
};

interface MobileCuringNoticeProps {
  guide: CuringGuide | null;
  watering: string;
  protection: string;
  onApplyChip: (chip: CuringSuggestion) => void;
}

// 모바일 입력 시트(양생 그룹) 내부에 표시되는 조건부 양생 주의 안내와 빠른 입력 칩
export const MobileCuringNotice: React.FC<MobileCuringNoticeProps> = ({
  guide,
  watering,
  protection,
  onApplyChip,
}) => {
  if (!guide) return null;
  return (
    <div className={`mobile-curing-box is-${guide.kind}`} role="status">
      <div className="mobile-curing-head">
        <span className={`log-curing-badge is-${guide.kind}`}>{guide.badge}</span>
        <p>{guide.message}</p>
      </div>
      <div className="mobile-curing-chips" aria-label="권장 양생 빠른 입력">
        {guide.chips.map(chip => {
          const applied = chipApplied(chip, watering, protection);
          return (
            <button
              key={`${chip.field}-${chip.label}`}
              type="button"
              className={`log-curing-chip${applied ? ' is-applied' : ''}`}
              aria-pressed={applied}
              onClick={() => onApplyChip(chip)}
            >
              {applied ? `✓ ${chip.label}` : `+ ${chip.label}`}
            </button>
          );
        })}
      </div>
    </div>
  );
};
