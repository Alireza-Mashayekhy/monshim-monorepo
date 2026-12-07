import { type BrowserContext, expect, test } from '@playwright/test';

/**
 * رگرسیون «لیست نظرات در پنل ادمین».
 *
 * باگ گزارش‌شده: صفحهٔ `/admin/reviews` باز می‌شد ولی لیست با خطای **۴۰۰**
 * خالی می‌ماند؛ نه تایید کار می‌کرد نه رد.
 *
 * علت سمت بک‌اند: پارامتر `status` در `QueryDto` اعلام نشده بود و
 * `ValidationPipe` سراسری (`forbidNonWhitelisted: true`) هر پارامتر
 * اعلام‌نشده را با ۴۰۰ رد می‌کند. صفحه هم `status=pending` می‌فرستد.
 *
 * این تست دقیقاً همان مسیر را می‌سنجد: بارگذاری لیست با فیلتر وضعیت، جابه‌جایی
 * بین تب‌ها، تایید و رد کردن یک نظر، و نمایش دلیل رد.
 */

const api = 'http://127.0.0.1:43101';
const cookieBase =
  process.env.SESSION_E2E_CROSS_HOST === '1'
    ? 'http://api.monshim.test:43101'
    : 'http://127.0.0.1:43100';

async function signInAsAdmin(context: BrowserContext) {
  await fetch(`${api}/__test/reset`, { method: 'POST' });
  await fetch(`${api}/__test/config`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ roles: ['admin'] }),
  });
  await context.addCookies([
    { name: 'access_token', value: 'valid', url: cookieBase },
  ]);
}

/**
 * کوئری‌هایی که صفحه واقعاً به سرور فرستاده (برای اطمینان از status).
 * `page` لازم نیست: mock رویدادها را نگه می‌دارد و از همان‌جا خوانده می‌شود.
 */
async function sentQueries() {
  const response = await fetch(`${api}/__test/events`);
  const events = (await response.json()) as {
    path: string;
    phase: string;
    query?: Record<string, string>;
  }[];
  return events
    .filter(
      event =>
        event.path === '/api/admin/barber-reviews' && event.phase === 'query',
    )
    .map(event => event.query ?? {});
}

test.describe('پنل ادمین — نظرات', () => {
  test('تب پیش‌فرض «در انتظار بررسی» بدون ۴۰۰ پر می‌شود', async ({
    context,
    page,
  }) => {
    await signInAsAdmin(context);
    await page.goto('/admin/reviews');

    // رگرسیون اصلی: قبلاً اینجا با ۴۰۰ «property status should not exist»
    // صفحه خالی می‌ماند.
    await expect(page.getByText('سالن تمیز و آرایشگر خوش‌برخورد بود.')).toBeVisible();
    await expect(
      page.getByText('خطا در دریافت نظرات. لطفاً دوباره تلاش کنید.'),
    ).toHaveCount(0);

    const queries = await sentQueries();
    expect(queries.some(query => query.status === 'pending')).toBe(true);
  });

  test('تب‌های «تاییدشده» و «ردشده» و «همه» هر کدام لیست خودشان را می‌گیرند', async ({
    context,
    page,
  }) => {
    await signInAsAdmin(context);
    await page.goto('/admin/reviews');

    await page.getByRole('button', { name: 'ردشده' }).click();
    await expect(page.getByText('نظر توهین‌آمیز برای تست')).toBeVisible();
    // دلیل رد باید کنار همین ردیف دیده شود.
    await expect(page.getByText(/دلیل رد: محتوای نامناسب/)).toBeVisible();

    await page.getByRole('button', { name: 'تاییدشده', exact: true }).click();
    await expect(page.getByText('کارش حرف نداشت.')).toBeVisible();

    await page.getByRole('button', { name: 'همه', exact: true }).click();
    await expect(page.getByText('نظر توهین‌آمیز برای تست')).toBeVisible();
    await expect(page.getByText('کارش حرف نداشت.')).toBeVisible();

    const queries = await sentQueries();
    const statuses = queries.map(query => query.status).filter(Boolean);
    expect(statuses).toContain('rejected');
    expect(statuses).toContain('approved');
    // تب «همه» عمداً `status` را اصلاً نمی‌فرستد (نه اینکه all بفرستد)؛ پس
    // آخرین درخواست باید بدون status باشد.
    const last = queries[queries.length - 1] ?? {};
    expect(last.status).toBeUndefined();

    await expect(
      page.getByText('خطا در دریافت نظرات. لطفاً دوباره تلاش کنید.'),
    ).toHaveCount(0);
  });

  test('تایید یک نظر از تب «در انتظار» ردیف را جابه‌جا می‌کند و پیام موفقیت می‌دهد', async ({
    context,
    page,
  }) => {
    await signInAsAdmin(context);
    await page.goto('/admin/reviews');

    const pendingRow = page.getByRole('row').filter({
      hasText: 'سالن تمیز و آرایشگر خوش‌برخورد بود.',
    });
    await pendingRow.getByRole('button', { name: 'تایید' }).click();

    // پیام موفقیت از سرور («نظر با موفقیت تایید شد») نمایش داده می‌شود.
    await expect(page.getByText('نظر با موفقیت تایید شد')).toBeVisible();

    // و ردیف از لیست «در انتظار» خارج می‌شود.
    await expect(
      page.getByText('سالن تمیز و آرایشگر خوش‌برخورد بود.'),
    ).toHaveCount(0);
  });

  test('رد کردن نظر با دلیل، دلیل را در تب «ردشده» نشان می‌دهد', async ({
    context,
    page,
  }) => {
    await signInAsAdmin(context);
    await page.goto('/admin/reviews');

    const pendingRow = page.getByRole('row').filter({
      hasText: 'سالن تمیز و آرایشگر خوش‌برخورد بود.',
    });
    await pendingRow.getByRole('button', { name: 'رد' }).click();

    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await dialog.getByPlaceholder('دلیل رد شدن نظر (اختیاری)').fill('تبلیغات');
    await dialog.getByRole('button', { name: 'رد کردن نظر' }).click();

    await expect(page.getByText('نظر رد شد')).toBeVisible();
    await expect(dialog).toHaveCount(0);

    await page.getByRole('button', { name: 'ردشده', exact: true }).click();
    await expect(
      page
        .getByRole('row')
        .filter({ hasText: 'سالن تمیز و آرایشگر خوش‌برخورد بود.' })
        .getByText(/دلیل رد: تبلیغات/),
    ).toBeVisible();
  });
});
