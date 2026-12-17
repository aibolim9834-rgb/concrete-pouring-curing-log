import { expect, Page } from '@playwright/test';

export interface QaGuardHandle {
  assertClean: () => void;
}

/**
 * QA 테스트 중 운영 DB·스토리지 API 호출을 원천 차단하고,
 * 외부 기상·주소 API를 안전한 빈 응답으로 스텁 처리하며 미처리 런타임 오류를 수집한다.
 */
export async function attachQaGuards(page: Page): Promise<QaGuardHandle> {
  const blockedUrls: string[] = [];
  const pageErrors: string[] = [];

  page.on('pageerror', (error: Error): void => {
    pageErrors.push(error.message);
  });

  await page.route('**/api/db/**', async (route): Promise<void> => {
    blockedUrls.push(route.request().url());
    await route.abort('blockedbyclient');
  });

  await page.route('**/api/storage/**', async (route): Promise<void> => {
    blockedUrls.push(route.request().url());
    await route.abort('blockedbyclient');
  });

  await page.route('**/api/weather**', async (route): Promise<void> => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({}),
    });
  });

  await page.route('**/api/address-area**', async (route): Promise<void> => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ area: null }),
    });
  });

  return {
    assertClean: (): void => {
      expect(blockedUrls, 'QA 모드에서 운영 DB/스토리지 API가 호출되었습니다.').toEqual([]);
      expect(pageErrors, '테스트 중 미처리 페이지 오류가 발생했습니다.').toEqual([]);
    },
  };
}

/** 상단 QA 격리 배너('운영 DB 미연결') 표시를 검증한다. */
export async function expectQaBanner(page: Page): Promise<void> {
  const banner = page.locator('.app-qa-banner');
  await expect(banner).toBeVisible();
  await expect(banner).toContainText('운영 DB 미연결');
}

/** 빈 QA 브라우저 저장소에서 첫 현장을 등록하고 선택 상태를 확인한다. */
export async function registerFirstSite(page: Page, siteName: string): Promise<void> {
  const firstSiteBtn = page.getByRole('button', { name: '+ 첫 현장 등록하기' });
  const manageBtn = page.getByRole('button', { name: '현장 관리', exact: true });
  if (await firstSiteBtn.isVisible()) {
    await firstSiteBtn.click();
  } else {
    await manageBtn.click();
  }

  const nameInput = page.getByRole('textbox', { name: '신규 현장명' });
  await expect(nameInput).toBeVisible();
  await nameInput.fill(siteName);
  await page.getByRole('button', { name: '현장 목록에 추가' }).click();

  await page.getByRole('button', { name: '현장 관리 닫기' }).click();

  const siteSelect = page.getByRole('combobox', { name: '현장 선택' });
  await expect(siteSelect).toBeVisible();
  await expect(siteSelect).toContainText(siteName);
}
