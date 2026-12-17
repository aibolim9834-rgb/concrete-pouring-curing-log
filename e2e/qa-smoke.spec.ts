import { expect, test } from '@playwright/test';
import { attachQaGuards, expectQaBanner, registerFirstSite } from './helpers';

test.describe('PC QA 스모크 테스트', () => {
  test.skip(({ isMobile }) => isMobile, 'PC 뷰포트 전용 시나리오');

  test('QA 격리 확인, 신규 현장 등록 및 타설일지 빠른 추가·유효성 검증', async ({ page }) => {
    const guards = await attachQaGuards(page);

    await page.goto('/');
    await expectQaBanner(page);
    await expect(page.locator('.app-sidebar-status-text')).toHaveText('이 기기에만 저장');

    await registerFirstSite(page, 'QA 테스트 현장');

    // 1) 필수값 비운 채 추가 클릭 -> aria-invalid="true" 표시 확인
    const buildingInput = page.getByLabel('새 일지 동·구역');
    const floorInput = page.getByLabel('새 일지 층');
    const addButton = page.getByRole('button', { name: '추가', exact: true });

    await expect(buildingInput).toBeVisible();
    await addButton.click();
    await expect(buildingInput).toHaveAttribute('aria-invalid', 'true');

    // 2) 최저·최고온도 역전 입력 -> 즉시 경고 및 aria-invalid 표시 확인
    const minTempInput = page.getByLabel('새 일지 최저온도');
    const maxTempInput = page.getByLabel('새 일지 최고온도');
    await minTempInput.fill('25');
    await maxTempInput.fill('10');
    await expect(minTempInput).toHaveAttribute('aria-invalid', 'true');
    await expect(maxTempInput).toHaveAttribute('aria-invalid', 'true');
    await expect(page.locator('.log-temp-range-error')).toContainText('최저온도');

    // 3) 정상 값 입력 후 추가 -> 표 저장 및 새로고침 후 유지 확인
    await buildingInput.fill('101동');
    await floorInput.fill('5F');
    await page.getByLabel('새 일지 구조부위').selectOption('슬라브');
    await minTempInput.fill('10');
    await maxTempInput.fill('20');
    await page.getByLabel('새 일지 타설물량').fill('12');
    await addButton.click();

    const tableRegion = page.getByRole('region', { name: '타설일지 표' });
    await expect(tableRegion).toContainText('101동');
    await expect(tableRegion).toContainText('5F');
    await expect(tableRegion).toContainText('슬라브');

    await page.reload();
    await expectQaBanner(page);
    await expect(page.getByRole('region', { name: '타설일지 표' })).toContainText('101동');

    guards.assertClean();
  });

  test('타설현황·현장사진 탭 전환 및 3D 보기 모달 열기·닫기', async ({ page }) => {
    const guards = await attachQaGuards(page);

    await page.goto('/');
    await expectQaBanner(page);
    await registerFirstSite(page, 'QA 탭 전환 현장');

    // 타설현황 탭 이동
    await page.getByRole('navigation', { name: '화면' }).getByRole('link', { name: /타설현황/ }).click();
    await expect(page).toHaveURL(/\/progress/);
    await expect(page.getByRole('heading', { name: '동·층 관리' })).toBeVisible();

    // 동 1개 추가 후 3D 보기 모달 열기·닫기 확인
    await page.locator('#structure-panel').getByRole('button', { name: '+ 동 추가' }).click();
    const buildingNameInput = page.locator('#structure-panel input').first();
    await buildingNameInput.fill('101');
    await page.locator('#structure-panel button[type="submit"]').click();

    const open3DButton = page.getByRole('button', { name: '3D 보기' });
    await expect(open3DButton).toBeEnabled();
    await open3DButton.click();

    const modal3D = page.getByRole('dialog', { name: /3D 타설현황/ });
    await expect(modal3D).toBeVisible();

    const closeIconBtn = page.getByRole('button', { name: '3D 닫기' }).first();
    if (await closeIconBtn.isVisible()) {
      await closeIconBtn.click();
    } else {
      await modal3D.getByRole('button', { name: '닫기' }).click();
    }
    await expect(modal3D).toBeHidden();

    // 현장사진 탭 이동
    await page.getByRole('navigation', { name: '화면' }).getByRole('link', { name: /현장사진/ }).click();
    await expect(page).toHaveURL(/\/photos/);
    await expectQaBanner(page);

    guards.assertClean();
  });
});

test.describe('모바일 QA 스모크 테스트', () => {
  test.skip(({ isMobile }) => !isMobile, '모바일 뷰포트 전용 시나리오');

  test('모바일 새 일지 시트 필수값 오류 즉시 해제, 온도 역전 경고, 저장 및 탭 전환', async ({ page }) => {
    const guards = await attachQaGuards(page);

    await page.goto('/');
    await expectQaBanner(page);
    await registerFirstSite(page, 'QA 모바일 현장');

    // 모바일 새 일지 시트 열기
    await page.getByRole('button', { name: /\+?\s*새 일지/ }).click();

    const buildingInput = page.locator('#mobile-log-building');
    const floorInput = page.locator('#mobile-log-floor');
    await expect(buildingInput).toBeVisible();

    // 1) 빈 상태 저장 -> 필수값 오류 표시 확인
    await page.getByRole('button', { name: '저장', exact: true }).click();
    await expect(buildingInput).toHaveAttribute('aria-invalid', 'true');

    // 2) 값 입력 시 필수값 오류 즉시 해제 확인
    await buildingInput.fill('102동');
    await expect(buildingInput).not.toHaveAttribute('aria-invalid', 'true');
    await floorInput.fill('3F');
    await expect(floorInput).not.toHaveAttribute('aria-invalid', 'true');

    // 3) 온도 역전 입력 -> 경고 즉시 표시 확인
    const minInput = page.locator('#mobile-log-min');
    const maxInput = page.locator('#mobile-log-max');
    await minInput.fill('25');
    await maxInput.fill('10');
    await expect(page.locator('#mobile-log-temp-error')).toBeVisible();

    // 4) 정상 값 입력 후 저장 -> 모바일 카드 목록 표시 및 새로고침 유지 확인
    await minInput.fill('10');
    await maxInput.fill('20');
    await expect(page.locator('#mobile-log-temp-error')).toBeHidden();
    await page.getByRole('button', { name: '저장', exact: true }).click();

    const cardList = page.getByRole('list', { name: '타설일지 목록' });
    await expect(cardList).toContainText('102동');
    await expect(cardList).toContainText('3F');

    await page.reload();
    await expectQaBanner(page);
    await expect(page.getByRole('list', { name: '타설일지 목록' })).toContainText('102동');

    // 5) 모바일 상단 탭으로 타설현황·현장사진 이동 확인
    await page.getByRole('navigation', { name: '화면' }).getByRole('link', { name: /타설현황/ }).click();
    await expect(page).toHaveURL(/\/progress/);

    await page.getByRole('navigation', { name: '화면' }).getByRole('link', { name: /현장사진/ }).click();
    await expect(page).toHaveURL(/\/photos/);

    guards.assertClean();
  });
});
