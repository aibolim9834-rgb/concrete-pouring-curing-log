export type PhotoCategory =
  | 'alform'
  | 'rebar'
  | 'curing'
  | 'sleeve'
  | 'shoring'
  | 'stripping'
  | 'extrawork'
  | 'material';

export interface PhotoVaultExtraField {
  label: string;
  options: readonly string[];
}

export interface PhotoVault {
  id: PhotoCategory;
  title: string;
  short: string;
  accent: string;
  desc: string;
  usage: string;
  floorLabel: string;
  floorPlaceholder: string;
  ssdFolder: string;
  extraField: PhotoVaultExtraField | null;
}

// 알폼핀 체결(alform) is the fixed default vault; legacy photos without category belong here.
export const PHOTO_VAULTS: readonly PhotoVault[] = [
  {
    id: 'alform',
    title: '알폼핀 체결',
    short: '기본',
    accent: '#007723',
    desc: '기준층 알폼 핀·웨지핀 체결 상태 확인 사진 (기본 사진함)',
    usage: '기준층 알폼핀 체결 증빙 및 검측 보관',
    floorLabel: '층',
    floorPlaceholder: '예: 5F',
    ssdFolder: '',
    extraField: null,
  },
  {
    id: 'rebar',
    title: '철근 배근',
    short: '배근',
    accent: '#1B6686',
    desc: '슬라브·벽체·기둥·보·기초·옹벽·계단 배근, 이음·정착, 스페이서(피복두께) 확인 사진',
    usage: '아파트 골조 필수 배근 검측·시공 기록',
    floorLabel: '층',
    floorPlaceholder: '예: 5F',
    ssdFolder: '철근 배근',
    extraField: { label: '부위', options: ['슬라브', '벽체', '기둥', '보', '기초', '옹벽', '계단'] },
  },
  {
    id: 'curing',
    title: '보양 · 양생',
    short: '양생',
    accent: '#2D6A4F',
    desc: '동절기 보온천막·열풍기 가동, 비닐·우천 보양, 하절기 살수 증빙 사진',
    usage: '준공 후 동해·균열 하자 분담 협상 근거',
    floorLabel: '층',
    floorPlaceholder: '예: 5F',
    ssdFolder: '보양·양생',
    extraField: { label: '보양 구분', options: ['살수', '비닐·우천', '보온천막', '열풍기·가온'] },
  },
  {
    id: 'sleeve',
    title: '슬리브 · 개구부',
    short: '슬리브',
    accent: '#8C6200',
    desc: '타설 전 설비·전기·통신·소방 슬리브, 매입박스, 개구부 보강근 확인 사진',
    usage: '타설 후 슬리브 누락·위치 변경 책임 공방 차단',
    floorLabel: '층',
    floorPlaceholder: '예: 5F',
    ssdFolder: '슬리브·개구부',
    extraField: { label: '공종', options: ['설비', '전기·통신', '소방', '개구부 보강'] },
  },
  {
    id: 'shoring',
    title: '동바리 · 형틀',
    short: '동바리',
    accent: '#4F5D75',
    desc: '시스템 동바리·서포트 간격, 수직·수평 가새, 갱폼·유로폼 설치 점검 사진',
    usage: '안전 점검 증빙 및 거푸집 배부름·변형 예방',
    floorLabel: '층',
    floorPlaceholder: '예: 5F',
    ssdFolder: '동바리·형틀',
    extraField: null,
  },
  {
    id: 'stripping',
    title: '탈형 · 견출·보수',
    short: '보수',
    accent: '#A7262F',
    desc: '거푸집 탈형 직후 면 상태, 곰보·단차 견출 및 보수 전/중/후 기록 사진',
    usage: '현장 내부 보수 완료 확인 및 후속 공종 인계 증빙',
    floorLabel: '층',
    floorPlaceholder: '예: 5F',
    ssdFolder: '탈형·견출·보수',
    extraField: { label: '단계', options: ['탈형 직후', '보수 전', '보수 중', '보수 후'] },
  },
  {
    id: 'extrawork',
    title: '추가공사 · 변경',
    short: '추가',
    accent: '#6D3B9E',
    desc: '원청 지시로 시공한 추가 배근, 할석, 재시공, 돌관 작업 전/중/후 사진',
    usage: '월말·준공 시 미청구 추가공사비(설계변경) 정산 근거',
    floorLabel: '층',
    floorPlaceholder: '예: 5F',
    ssdFolder: '추가공사·변경',
    extraField: { label: '단계', options: ['시공 전', '시공 중', '시공 후'] },
  },
  {
    id: 'material',
    title: '자재 반출입',
    short: '자재',
    accent: '#7A5438',
    desc: '알폼·유로폼·서포트 상하차·반납 수량 및 파손·망실 상태 증빙 사진',
    usage: '임대 자재 수량 차이·망실 변상금 분쟁 방어',
    floorLabel: '층·위치',
    floorPlaceholder: '예: 야적장',
    ssdFolder: '자재 반출입',
    extraField: { label: '구분', options: ['반입', '반출(반납)', '파손·망실'] },
  },
];

const VAULT_MAP = new Map<PhotoCategory, PhotoVault>(PHOTO_VAULTS.map(v => [v.id, v]));

export function isPhotoCategory(value: unknown): value is PhotoCategory {
  return typeof value === 'string' && VAULT_MAP.has(value as PhotoCategory);
}

export function photoCategoryOf(photo: { category?: string } | null | undefined): PhotoCategory {
  return isPhotoCategory(photo?.category) ? photo.category : 'alform';
}

export function photoVaultOf(category: PhotoCategory): PhotoVault {
  return VAULT_MAP.get(category) ?? PHOTO_VAULTS[0];
}

export function detailTone(detail: string | undefined): 'before' | 'mid' | 'after' | 'neutral' {
  if (!detail) return 'neutral';
  if (detail === '보수 전' || detail === '시공 전' || detail === '손망실' || detail === '파손·망실') return 'before';
  if (detail === '보수 중' || detail === '시공 중') return 'mid';
  if (detail === '보수 후' || detail === '시공 후') return 'after';
  return 'neutral';
}
