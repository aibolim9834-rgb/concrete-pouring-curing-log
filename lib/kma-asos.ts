import type { WeatherCondition } from './kma-weather';

export interface AsosStation {
  id: number;
  name: string;
  nx: number;
  ny: number;
}

export interface AsosDailyItem {
  stnId?: string;
  stnNm?: string;
  tm?: string;
  minTa?: string;
  maxTa?: string;
  avgTa?: string;
  sumRn?: string;
  ddMefs?: string;
  ddMes?: string;
  sumDpthFhsc?: string;
  avgTca?: string;
  iscs?: string;
}

export interface DayWeather {
  date: string;
  min: number | null;
  max: number | null;
  condition: WeatherCondition | null;
  source: 'asos' | 'forecast';
  station: string;
}

// 기상청 종관기상관측(ASOS) 운영 91개 지점 (지점번호, 지점명, 단기예보 격자 nx, ny)
const RAW_STATIONS: readonly [number, string, number, number][] = [
  [90, '속초', 87, 141], [93, '북춘천', 73, 135], [95, '철원', 65, 139], [98, '동두천', 61, 134], [99, '파주', 56, 131],
  [100, '대관령', 89, 130], [101, '춘천', 73, 134], [102, '백령도', 21, 135], [104, '북강릉', 92, 133], [105, '강릉', 92, 131],
  [106, '동해', 97, 127], [108, '서울', 60, 127], [112, '인천', 54, 125], [114, '원주', 76, 122], [115, '울릉도', 127, 127],
  [119, '수원', 60, 120], [121, '영월', 86, 119], [127, '충주', 76, 114], [129, '서산', 51, 110], [130, '울진', 102, 115],
  [131, '청주', 67, 106], [133, '대전', 67, 101], [135, '추풍령', 78, 98], [136, '안동', 91, 106], [137, '상주', 81, 102],
  [138, '포항', 102, 94], [140, '군산', 56, 92], [143, '대구', 90, 91], [146, '전주', 63, 89], [152, '울산', 102, 84],
  [155, '창원', 89, 76], [156, '광주', 59, 75], [159, '부산', 97, 74], [165, '목포', 50, 67], [168, '여수', 73, 66],
  [170, '완도', 57, 56], [172, '고창', 52, 80], [174, '순천', 65, 73], [177, '홍성', 55, 106], [184, '제주', 53, 38],
  [188, '성산', 60, 37], [189, '서귀포', 53, 33], [192, '진주', 81, 75], [201, '강화', 51, 130], [202, '양평', 69, 125],
  [203, '이천', 68, 121], [211, '인제', 80, 138], [212, '홍천', 75, 130], [216, '태백', 95, 119], [221, '제천', 81, 118],
  [226, '보은', 73, 103], [232, '천안', 63, 110], [235, '보령', 54, 100], [236, '부여', 59, 99], [238, '금산', 69, 95],
  [239, '세종', 66, 103], [243, '부안', 56, 87], [244, '임실', 66, 84], [245, '정읍', 58, 83], [247, '남원', 68, 80],
  [251, '고창군', 56, 80], [252, '영광군', 52, 77], [253, '김해시', 95, 77], [254, '순창군', 63, 79], [255, '북창원', 90, 77],
  [257, '양산시', 97, 79], [258, '보성군', 62, 66], [259, '강진군', 57, 63], [260, '장흥', 59, 64], [261, '해남', 54, 61],
  [262, '고흥', 66, 62], [263, '의령군', 83, 78], [264, '함양군', 74, 82], [266, '광양시', 73, 70], [268, '진도군', 48, 59],
  [271, '봉화', 90, 113], [272, '영주', 89, 111], [273, '문경', 81, 106], [276, '청송군', 96, 103], [277, '영덕', 102, 103],
  [278, '의성', 90, 101], [279, '구미', 84, 96], [281, '영천', 95, 93], [283, '경주시', 100, 91], [284, '거창', 77, 86],
  [285, '합천', 81, 84], [288, '밀양', 92, 83], [289, '산청', 76, 80], [294, '거제', 90, 69], [295, '남해', 77, 68],
  [296, '북부산', 96, 76],
];

export const ASOS_STATIONS: readonly AsosStation[] = RAW_STATIONS.map(([id, name, nx, ny]) => ({ id, name, nx, ny }));

// 현장 격자(nx, ny)에서 가까운 순으로 ASOS 관측소 후보를 반환한다.
export function nearestAsosStations(nx: number, ny: number, count = 2): AsosStation[] {
  return [...ASOS_STATIONS]
    .sort((a, b) => {
      const da = (a.nx - nx) ** 2 + (a.ny - ny) ** 2;
      const db = (b.nx - nx) ** 2 + (b.ny - ny) ** 2;
      return da - db || a.id - b.id;
    })
    .slice(0, count);
}

function parseNum(value?: string): number | null {
  if (value == null || value.trim() === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

// ASOS 일자료(적설·강수·일기현상·평균운량)로 타설일지 기상(눈/비/흐림/맑음)을 판정한다.
export function asosCondition(item: AsosDailyItem): WeatherCondition | null {
  const snow = [item.ddMefs, item.ddMes, item.sumDpthFhsc].some(v => (parseNum(v) ?? 0) > 0);
  const iscs = item.iscs ?? '';
  if (snow || /\{(눈|소낙눈|진눈깨비|싸락눈|가루눈|날림눈)\}/.test(iscs)) return '눈';
  const rain = (parseNum(item.sumRn) ?? 0) > 0;
  if (rain || /\{(비|소나기|이슬비|빗방울)\}/.test(iscs)) return '비';
  const cloud = parseNum(item.avgTca);
  if (cloud === null) return null;
  return cloud >= 5.5 ? '흐림' : '맑음';
}

export function parseAsosDaily(items: AsosDailyItem[], date: string, fallbackStation = ''): DayWeather | null {
  const item = items.find(entry => entry.tm === date) ?? items[0];
  if (!item) return null;
  const min = parseNum(item.minTa);
  const max = parseNum(item.maxTa);
  const condition = asosCondition(item);
  if (min === null && max === null && condition === null) return null;
  return {
    date,
    min,
    max,
    condition,
    source: 'asos',
    station: item.stnNm?.trim() || fallbackStation,
  };
}

// YYYY-MM-DD 유효성 및 오늘 대비 일수 차이를 계산한다.
export function dayOffsetFrom(date: string, today: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{4}-\d{2}-\d{2}$/.test(today)) return null;
  const target = new Date(`${date}T00:00:00Z`);
  const base = new Date(`${today}T00:00:00Z`);
  if (!Number.isFinite(target.getTime()) || target.toISOString().slice(0, 10) !== date) return null;
  return Math.round((target.getTime() - base.getTime()) / 86_400_000);
}
