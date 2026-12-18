import type { MetadataRoute } from 'next';

// 홈 화면 앱 실행 시 항상 '/'로 시작해 기기별 마지막 조회 현장(cp_selected_site)이 자동으로 열리게 한다.
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: '골조 타설 · 현장 관리',
    short_name: '타설관리',
    description: '골조 타설일지, 동별 타설현황, 알폼핀 체결 사진 통합 관리 시스템',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    background_color: '#F8F7F4',
    theme_color: '#F8F7F4',
    lang: 'ko',
    icons: [
      {
        src: '/icon.png',
        sizes: '192x192',
        type: 'image/png',
        purpose: 'any',
      },
      {
        src: '/icon-512.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'any',
      },
      {
        src: '/icon-512.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'maskable',
      },
    ],
  };
}
