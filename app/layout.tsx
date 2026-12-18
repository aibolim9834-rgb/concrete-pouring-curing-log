import type { Metadata, Viewport } from "next";
import "pretendard/dist/web/variable/pretendardvariable-dynamic-subset.css";
import "./globals.css";
import "./bolim-theme.css";
import "./photos.css";

export const metadata: Metadata = {
  title: "골조 타설 · 현장 관리",
  description: "골조 타설일지, 동별 타설현황, 알폼핀 체결 사진 통합 관리 시스템",
  robots: {
    index: false,
    follow: false,
  },
  appleWebApp: {
    capable: true,
    title: "타설관리",
    statusBarStyle: "default",
  },
};

export const viewport: Viewport = {
  themeColor: "#F8F7F4",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="ko">
      <body className="antialiased bg-slate-950 text-slate-100 min-h-screen">
        {children}
      </body>
    </html>
  );
}
