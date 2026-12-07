import { type BrowserContext, expect, type Page, test } from '@playwright/test';

/**
 * دو رگرسیونِ گزارش‌شده در یک فایل (هر دو از یک شکایت می‌آمدند):
 *
 *  ۱. **ترکیب زمان اشتراک صفحهٔ اختصاصی** — کاربری که ۱ ماه از اشتراکش مانده
 *     پلن ۳ ماهه می‌خرد؛ داشبورد باید تاریخ انقضا را «۴ ماه بعد» نشان دهد.
 *     باگ از سمت نمایش بود: بک‌اند ردیف تمدید را با `startDate = endDate`
 *     دورهٔ قبل می‌سازد (جمع‌زدن درست است) اما صفحه فقط `endDate` ردیف جاری
 *     را چاپ می‌کرد. حالا از `stackedEndDate` استفاده می‌شود.
 *
 *  ۲. **مقصد دکمهٔ پرداخت موفق** — «مشاهده صفحهٔ اختصاصی» باید به
 *     `/dashboard/public-page` برود، نه به پروفایل/صفحهٔ اصلی. مسیریابی از یک
 *     ماژول خالص (`lib/payment-result`) می‌آید تا حتی با نبودِ `purpose` در
 *     query string، مقصد درست بماند.
 */

const api = 'http://127.0.0.1:43101';
const cookieBase =
  process.env.SESSION_E2E_CROSS_HOST === '1'
    ? 'http://api.monshim.test:43101'
    : 'http://127.0.0.1:43100';

const OK = { status: 200, message: 'success' } as const;

/** ۱ ماه باقی‌مانده از دورهٔ جاری + تمدید ۳ ماههٔ صف‌شده = ۴ ماه اعتبار. */
const NOW = Date.now();
const IN_ONE_MONTH = new Date(NOW + 30 * 86_400_000).toISOString();
const IN_FOUR_MONTHS = new Date(NOW + 4 * 30 * 86_400_000).toISOString();

async function signIn(context: BrowserContext) {
  await fetch(`${api}/__test/reset`, { method: 'POST' });
  await fetch(`${api}/__test/config`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ roles: ['user', 'barber'] }),
  });
  await context.addCookies([
    { name: 'access_token', value: 'valid', url: cookieBase },
  ]);
}

async function stubStackedSubscription(page: Page) {
  await page.route('**/api/public-page/me', route =>
    route.fulfill({
      json: {
        ...OK,
        data: {
          isActive: true,
          isApproved: true,
          isPubliclyVisible: true,
          slug: 'salon-aria',
          isSlugLocked: true,
          publicUrl: 'https://monshiim.ir/provider/salon-aria',
          hasReferralDiscount: false,
          reason: 'SUBSCRIPTION',
          subscription: {
            id: 'sub-current',
            planId: 'plan-monthly',
            planKey: 'public_page_monthly',
            planName: 'پروفایل اختصاصی یک‌ماهه',
            isFreeTrial: false,
            price: 250_000,
            startDate: new Date(NOW - 30 * 86_400_000).toISOString(),
            endDate: IN_ONE_MONTH,
            status: 'active',
            display: 'active',
            // مجموع: ۱ ماه مانده + ۳ ماه خریداری‌شده
            stackedEndDate: IN_FOUR_MONTHS,
            stackedTerms: 2,
          },
          lastSubscription: null,
        },
      },
    }),
  );
  await page.route('**/api/public-page/plans', route =>
    route.fulfill({ json: { ...OK, data: [] } }),
  );
  await page.route('**/api/public-page/discounts/**', route =>
    route.fulfill({ json: { ...OK, data: null } }),
  );
}

test.describe('اشتراک صفحهٔ اختصاصی', () => {
  test('۱ ماه مانده + ۳ ماه خرید ⇒ داشبورد انقضای ۴ ماه بعد را نشان می‌دهد', async ({
    context,
    page,
  }) => {
    await signIn(context);
    await stubStackedSubscription(page);

    await page.goto('/dashboard/public-page');

    // «اعتبار باقی‌مانده» باید ~۱۲۰ روز باشد، نه ~۳۰ روز.
    const remaining = page.locator('dd', { hasText: /روز$/ }).first();
    await expect(remaining).toBeVisible();
    const text = (await remaining.textContent()) ?? '';
    const digits = text
      .replace(/[۰-۹]/g, d => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
      .replace(/[^\d]/g, '');
    const days = Number(digits);
    expect(days).toBeGreaterThan(100);
    expect(days).toBeLessThanOrEqual(121);

    // «دوره‌های جمع‌شده» فقط وقتی بیش از یک دوره است نمایش داده می‌شود.
    await expect(page.getByText(/دورهٔ پیوسته/)).toBeVisible();
    await expect(
      page.getByText(/مجموع همهٔ دوره‌های خریداری‌شده/),
    ).toBeVisible();
  });

  test('خرید صفحهٔ اختصاصی بعد از پرداخت موفق به داشبورد صفحه می‌رود', async ({
    context,
    page,
  }) => {
    await signIn(context);
    await stubStackedSubscription(page);

    await page.goto(
      '/panel/payment/callback?status=success&trackId=123456&amount=250000&purpose=PUBLIC_PAGE',
    );

    const cta = page.getByRole('link', { name: /مشاهده صفحهٔ اختصاصی/ });
    await expect(cta).toBeVisible();
    await expect(cta).toHaveAttribute('href', '/dashboard/public-page');

    // خودِ مقصد هم باید داشبورد صفحهٔ اختصاصی باشد، نه پروفایل.
    await cta.click();
    await page.waitForURL('**/dashboard/public-page**');
    expect(new URL(page.url()).pathname).toBe('/dashboard/public-page');
  });
});
