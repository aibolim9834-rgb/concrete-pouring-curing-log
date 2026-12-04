// PC·안드로이드·아이폰·카카오톡 인앱 환경별 앱 설치 버튼 노출 여부와 동작 모드를 판별한다.
export type PwaInstallMode = 'hidden' | 'prompt' | 'ios' | 'kakao';

export interface BeforeInstallPromptEvent extends Event {
  readonly platforms?: string[];
  prompt(): Promise<void>;
  readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export interface InstallEnvInput {
  standalone: boolean;
  hasPrompt: boolean;
  userAgent: string;
  maxTouchPoints?: number;
}

export function isStandaloneDisplay(win?: {
  matchMedia?: (query: string) => { matches: boolean };
  navigator?: { standalone?: boolean };
}): boolean {
  if (!win) return false;
  try {
    if (win.navigator?.standalone === true) return true;
    return Boolean(win.matchMedia?.('(display-mode: standalone)').matches);
  } catch {
    return false;
  }
}

export function isKakaoInApp(userAgent: string): boolean {
  return /KAKAOTALK/i.test(userAgent);
}

export function isIosSafari(userAgent: string, maxTouchPoints = 0): boolean {
  if (!userAgent || isKakaoInApp(userAgent)) return false;
  const isIosDevice = /iPhone|iPad|iPod/i.test(userAgent) || (/Macintosh/i.test(userAgent) && maxTouchPoints > 1);
  if (!isIosDevice) return false;
  const isSafariEngine = /Safari/i.test(userAgent) && !/CriOS|FxiOS|EdgiOS|OPiOS|NAVER|SamsungBrowser/i.test(userAgent);
  return isSafariEngine;
}

export function resolveInstallMode(input: InstallEnvInput): PwaInstallMode {
  if (input.standalone) return 'hidden';
  if (isKakaoInApp(input.userAgent)) return 'kakao';
  if (input.hasPrompt) return 'prompt';
  if (isIosSafari(input.userAgent, input.maxTouchPoints)) return 'ios';
  return 'hidden';
}

export function installButtonLabel(mode: PwaInstallMode): string {
  return mode === 'ios' ? '홈 화면 추가' : '앱 설치';
}
