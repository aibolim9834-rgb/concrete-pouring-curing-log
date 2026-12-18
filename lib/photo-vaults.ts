export type PhotoCategory = 'alform';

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

// 알폼핀 체결(alform) 단일 사진함: 기존/구 카테고리 사진도 모두 여기로 귀속된다.
export const PHOTO_VAULTS: readonly PhotoVault[] = [
  {
    id: 'alform',
    title: '알폼핀 체결',
    short: '기본',
    accent: '#007723',
    desc: '기준층 알폼 핀·웨지핀·타이 체결 상태 확인 사진',
    usage: '기준층 알폼핀 체결 증빙 및 검측 보관',
    floorLabel: '층',
    floorPlaceholder: '예: 5F',
    ssdFolder: '',
    extraField: null,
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
