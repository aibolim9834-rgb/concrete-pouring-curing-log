import type { MetadataRoute } from 'next';

/** 사내·현장 전용 앱이므로 검색엔진 크롤링과 색인을 차단합니다. */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: '*',
      disallow: '/',
    },
  };
}
