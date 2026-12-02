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
} from '@/lib/curing-guide';
import { shortDate } from '@/lib/date-only';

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
  onFillWeather: () => void;
  onApplyChip: (chip: CuringSuggestion) => void;
}

function chipApplied(chip: CuringSuggestion, watering: string, protection: string): boolean {
  return chip.field === 'watering'
    ? watering === chip.value
    : hasProtectionItem(protection, chip.value);
}

function buildFillHint(
  site: Site | undefined,
  date: string,
  minTemp: number | null,
  maxTemp: number | null,
  weather: string,
  todayWeather: TodayWeather | null,
  weatherError: string,
): string {
  if (!site?.weather_area) return '현장 관리에서 기상 위치를 등록하면 오늘 날씨를 채울 수 있습니다.';
  if (!todayWeather) return weatherError || '오늘 날씨를 불러오는 중입니다.';
  if (date !== todayWeather.date) return `오늘(${shortDate(todayWeather.date, '.')}) 일지를 입력할 때만 사용할 수 있습니다.`;
  const matchesMin = todayWeather.min === null || minTemp === todayWeather.min;
  const matchesMax = todayWeather.max === null || maxTemp === todayWeather.max;
  const matchesCond = !todayWeather.condition || weather === todayWeather.condition;
  if (matchesMin && matchesMax && matchesCond) return '오늘 기상청 예보값이 새 일지에 반영되었습니다. 필요 시 직접 수정할 수 있습니다.';
  return `오늘(${shortDate(todayWeather.date, '.')}) 새 일지에 최저·최고온도와 기상을 채웁니다.`;
}

// PC 타설일지 표 바로 위에 표시되는 오늘 날씨 채우기 + 한중/서중/우천 양생 도우미 바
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
  onFillWeather,
  onApplyChip,
}) => {
  const fillable = canFillTodayWeather(date, todayWeather);
  const summary = todayWeather ? todayWeatherSummary(todayWeather) : '';
  const guide: CuringGuide | null = evaluateCuringGuide({ date, minTemp, maxTemp, weather, todayWeather, warnings });
  const hint = buildFillHint(site, date, minTemp, maxTemp, weather, todayWeather, weatherError);

  return (
    <div className={`log-weather-helper${guide ? ` is-${guide.kind}` : ''}`} role="region" aria-label="날씨 자동 채우기 및 양생 안내">
      <div className="log-weather-helper-row">
        <button
          type="button"
          className="ui-button ui-primary log-weather-fill-btn"
          disabled={!fillable}
          onClick={onFillWeather}
        >
          {summary ? `오늘 날씨 채우기 (${summary})` : '오늘 날씨 채우기'}
        </button>
        <span className="log-weather-helper-hint">{hint}</span>
      </div>
      {guide && (
        <div className="log-curing-guide-row" role="status">
          <div className="log-curing-guide-text">
            <span className={`log-curing-badge is-${guide.kind}`}>{guide.badge}</span>
            <span>{guide.message}</span>
            <span className="log-curing-ref">(KCS 참고 기준)</span>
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
        </div>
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
