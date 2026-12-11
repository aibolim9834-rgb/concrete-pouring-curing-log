'use client';

import React from 'react';
import { Cloud, CloudRain, Snowflake, Sun } from 'lucide-react';
import { formatWind, HourlySlot, kstHour, summarizeHourlySlots, WeatherCondition, windAlertLevel } from '@/lib/kma-weather';

export interface WeatherHourlyPanelProps {
  day: 'today' | 'tomorrow';
  onChangeDay: (day: 'today' | 'tomorrow') => void;
  onClose: () => void;
  hourlyToday: ReadonlyArray<HourlySlot>;
  hourlyTomorrow: ReadonlyArray<HourlySlot>;
}

function WeatherSlotIcon({ condition }: { condition: WeatherCondition | null }): React.ReactNode {
  if (condition === '비') return <CloudRain className="wh-icon is-rain" aria-label="비" />;
  if (condition === '눈') return <Snowflake className="wh-icon is-snow" aria-label="눈" />;
  if (condition === '흐림') return <Cloud className="wh-icon is-cloud" aria-label="흐림" />;
  if (condition === '맑음') return <Sun className="wh-icon is-sun" aria-label="맑음" />;
  return <span className="wh-icon-dash" aria-hidden="true">-</span>;
}

function tempTone(temp: number | null): string {
  if (temp === null) return 'is-normal';
  if (temp <= 0) return 'is-freeze';
  if (temp <= 4) return 'is-cold';
  if (temp >= 30) return 'is-hot';
  return 'is-normal';
}

export function WeatherHourlyPanel({
  day,
  onChangeDay,
  onClose,
  hourlyToday,
  hourlyTomorrow,
}: WeatherHourlyPanelProps): React.ReactNode {
  const hasToday = hourlyToday.length > 0;
  const hasTomorrow = hourlyTomorrow.length > 0;
  const activeDay = day === 'tomorrow' && hasTomorrow ? 'tomorrow' : hasToday ? 'today' : 'tomorrow';
  const slots = activeDay === 'today' ? hourlyToday : hourlyTomorrow;
  const badges = summarizeHourlySlots(slots);
  const hasWind = slots.some(s => s.wind != null);
  const nowHour = kstHour(Date.now());
  const temps = slots.map(s => s.temp).filter((t): t is number => t !== null);
  const minT = temps.length ? Math.min(...temps) : 0;
  const maxT = temps.length ? Math.max(...temps) : 1;
  const span = Math.max(1, maxT - minT);

  return (
    <section className="weather-hourly-panel" aria-label="시간별 기온, 강수 및 풍속 예보">
      <div className="wh-head">
        <div className="wh-head-left">
          <div className="wh-day-seg" role="tablist" aria-label="예보 날짜 선택">
            {hasToday && (
              <button
                type="button"
                role="tab"
                aria-selected={activeDay === 'today'}
                className={activeDay === 'today' ? 'is-active' : undefined}
                onClick={() => onChangeDay('today')}
              >
                오늘 (06~22시)
              </button>
            )}
            {hasTomorrow && (
              <button
                type="button"
                role="tab"
                aria-selected={activeDay === 'tomorrow'}
                className={activeDay === 'tomorrow' ? 'is-active' : undefined}
                onClick={() => onChangeDay('tomorrow')}
              >
                내일 (06~22시)
              </button>
            )}
          </div>
          <div className="wh-badges">
            {badges.map(badge => (
              <span key={badge.text} className={`wh-badge is-${badge.tone}`}>
                {badge.text}
              </span>
            ))}
          </div>
        </div>
        <button type="button" className="wh-close" onClick={onClose}>
          접기 ▴
        </button>
      </div>

      <div className="wh-scroll">
        <div className="wh-grid">
          {slots.map(slot => {
            const isNow = activeDay === 'today' && slot.hour === nowHour;
            const isPast = activeDay === 'today' && slot.hour < nowHour;
            const isWet = slot.condition === '비' || slot.condition === '눈' || (slot.pop !== null && slot.pop >= 60);
            const tTone = tempTone(slot.temp);
            const barHeight = slot.temp === null ? 6 : Math.round(6 + ((slot.temp - minT) / span) * 20);
            const popVal = slot.pop ?? 0;
            const popHeight = popVal > 0 ? Math.max(3, Math.round((popVal / 100) * 22)) : 0;
            return (
              <div
                key={slot.hour}
                className={`wh-col${isPast ? ' is-past' : ''}${isNow ? ' is-now' : ''}${isWet ? ' is-wet' : ''}`}
              >
                <span className="wh-time">{String(slot.hour).padStart(2, '0')}시</span>
                {isNow ? <span className="wh-now-tag">지금</span> : <span className="wh-now-spacer" aria-hidden="true" />}
                <span className="wh-icon-box">
                  <WeatherSlotIcon condition={slot.condition} />
                </span>
                <div className="wh-temp-track">
                  <span className={`wh-temp-val ${tTone}`}>{slot.temp === null ? '-' : `${slot.temp}°`}</span>
                  <span className={`wh-temp-bar ${tTone}`} style={{ height: `${barHeight}px` }} />
                </div>
                <div className="wh-rain-wrap">
                  <div className="wh-pop-track" aria-hidden="true">
                    <div className={`wh-pop-fill${popVal >= 60 ? ' is-high' : ''}`} style={{ height: `${popHeight}px` }} />
                  </div>
                  <span className={`wh-pop-text${popVal >= 60 ? ' is-high' : ''}`}>{slot.pop === null ? '-' : `${slot.pop}%`}</span>
                  <span className="wh-pcp">{slot.pcp}</span>
                </div>
                {hasWind && (() => {
                  const wLevel = windAlertLevel(slot.wind);
                  const wTone = wLevel === 'danger' ? ' is-danger' : wLevel === 'warn' ? ' is-warn' : '';
                  const wNote = wLevel === 'danger' ? ' (경고)' : wLevel === 'warn' ? ' (주의)' : '';
                  return (
                    <div className="wh-wind-wrap">
                      <span
                        className={`wh-wind-val${wTone}`}
                        title={slot.wind != null ? `풍속 ${formatWind(slot.wind)}m/s${wNote}` : undefined}
                      >
                        {slot.wind == null ? '-' : `${formatWind(slot.wind)}m/s`}
                      </span>
                    </div>
                  );
                })()}
              </div>
            );
          })}
        </div>
      </div>

      <div className="wh-foot">
        <span>{`기상청 단기예보 기준 (06~22시${hasWind ? ' · 평균풍속 m/s' : ''})`}</span>
        <span>{`파란 온도: 영하(0℃ 이하) · 진한 파란 막대: 강수확률 60% 이상${hasWind ? ' · 풍속 강조: 10m/s↑ 주의 · 15m/s↑ 경고' : ''}`}</span>
      </div>
    </section>
  );
}
