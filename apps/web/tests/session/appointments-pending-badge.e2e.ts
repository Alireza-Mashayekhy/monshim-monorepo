import { type BrowserContext, expect, type Page, test } from '@playwright/test';

/**
 * رگرسیون بدج «نوبت در انتظار تایید».
 *
 * درخواست کاربر: هر وقت کسی از آرایشگر رزرو می‌کند، یک **عدد** روی «نوبت‌ها»
 * در داشبورد دیده شود تا آرایشگر متوجه شود نوبتی منتظرش است؛ و این عدد تا
 * وقتی نوبت را تایید/رد نکرده باقی بماند.
 *
 * سه جایی که عدد باید دیده شود و این تست هر سه را می‌سنجد:
 *   ۱. آیتم «نوبت‌ها» در سایدبار دسکتاپ،
 *   ۲. آیتم «نوبت‌ها» در نوار پایین موبایل (با بج‌ویوپورت موبایل)،
 *   ۳. تب «در انتظار تایید» در خود صفحهٔ نوبت‌ها + کارت خلاصه.
 */

const api = 'http://127.0.0.1:43101';
const cookieBase =
  process.env.SESSION_E2E_CROSS_HOST === '1'
    ? 'http://api.monshim.test:43101'
    : 'http://127.0.0.1:43100';

async function signIn(context: BrowserContext, pendingBookingCount: number) {
  await fetch(`${api}/__test/reset`, { method: 'POST' });
  await fetch(`${api}/__test/config`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ roles: ['user', 'barber'], pendingBookingCount }),
  });
  await context.addCookies([
    { name: 'access_token', value: 'valid', url: cookieBase },
  ]);
}

/** بدجِ نوبت‌ها داخل یک ظرف مشخص (سایدبار/نوار پایین/تب). */
function badgeIn(scope: ReturnType<Page['locator']>) {
  return scope.getByLabel(/نوبت در انتظار تایید/);
}

test.describe('بدج نوبت‌های در انتظار تایید', () => {
  test('روی آیتم «نوبت‌ها» در سایدبار داشبورد عدد نشان داده می‌شود', async ({
    context,
    page,
  }) => {
    await signIn(context, 3);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/dashboard');

    const sidebar = page.locator('aside');
    const appointmentsItem = sidebar.locator('a[href="/dashboard/appointments"]');

    await expect(appointmentsItem).toBeVisible();
    await expect(badgeIn(appointmentsItem)).toHaveText('۳');
  });

  test('همان عدد روی نوار پایین موبایل هم دیده می‌شود', async ({
    context,
    page,
  }) => {
    await signIn(context, 2);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/dashboard');

    const bottomNav = page.locator('nav');
    const appointmentsItem = bottomNav.locator(
      'a[href="/dashboard/appointments"]',
    );

    await expect(appointmentsItem).toBeVisible();
    await expect(badgeIn(appointmentsItem)).toHaveText('۲');
  });

  test('روی تب «در انتظار تایید» و کارت خلاصهٔ صفحهٔ نوبت‌ها هم می‌آید', async ({
    context,
    page,
  }) => {
    await signIn(context, 4);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/dashboard/appointments');

    const pendingTab = page.getByRole('button', { name: /در انتظار تایید/ });
    await expect(pendingTab).toBeVisible();
    // عدد فارسی ۴ داخل تب
    await expect(pendingTab).toContainText('۴');

    // کارت خلاصه: «برای بررسی بزن» فقط وقتی عدد > ۰ است.
    await expect(page.getByText('برای بررسی بزن')).toBeVisible();
  });

  test('بدون نوبت در انتظار هیچ بدجی رندر نمی‌شود', async ({
    context,
    page,
  }) => {
    await signIn(context, 0);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/dashboard');

    const sidebar = page.locator('aside');
    await expect(sidebar).toBeVisible();
    await expect(badgeIn(sidebar)).toHaveCount(0);
  });
});
