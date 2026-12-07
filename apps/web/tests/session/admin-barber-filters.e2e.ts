import { type BrowserContext, expect, test } from '@playwright/test';

/**
 * فیلترهای صفحهٔ «مدیریت آرایشگرها» (پنل ادمین):
 * استان → شهر (آبشاری) + وضعیت نمایش + وضعیت پروفایل.
 *
 * این تست فقط سیم‌کشی UI → پارامتر کوئری را می‌سنجد (اینکه انتخاب در UI به
 * `provinceId`/`cityId`/`display`/`approval` درخواست تبدیل و ارسال شود و
 * پاک کردن فیلترها پارامترها را حذف کند). اعمال شرط‌های واقعی SQL سمت
 * سرور در `barber-visibility-http.spec.ts` پوشش داده شده است.
 */

const api = 'http://127.0.0.1:43101';
const cookieBase =
  process.env.SESSION_E2E_CROSS_HOST === '1'
    ? 'http://api.monshim.test:43101'
    : 'http://127.0.0.1:43100';

async function configure(options: Record<string, unknown>) {
  await fetch(`${api}/__test/reset`, { method: 'POST' });
  await fetch(`${api}/__test/config`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ roles: ['admin'], ...options }),
  });
}

async function signIn(context: BrowserContext) {
  await context.addCookies([
    { name: 'access_token', value: 'valid', url: cookieBase },
  ]);
}

type QueryEvent = {
  path: string;
  phase: string;
  query?: Record<string, string>;
};

/** آخرین پارامترهای کوئری ارسال‌شده به فهرست مدیریت. */
async function lastManagementQuery(): Promise<Record<string, string> | null> {
  // پاسخ mock در قالب `{ status, message, data }` برمی‌گردد.
  const body = (await (
    await fetch(`${api}/__test/events`)
  ).json()) as { data?: QueryEvent[] };
  const queries = (body.data ?? []).filter(
    event =>
      event.path === '/api/admin/barber/management' &&
      event.phase === 'query' &&
      event.query,
  );
  return queries.at(-1)?.query ?? null;
}

test('فیلترهای استان/شهر/وضعیت به پارامتر کوئری تبدیل و پاک‌سازی می‌شوند', async ({
  page,
  context,
}) => {
  await configure({});
  await signIn(context);
  await page.goto('/admin/providers');

  // شهر بدون انتخاب استان در دسترس نیست (لیست شهرها به استان وابسته است).
  await expect(page.getByLabel('فیلتر شهر')).toBeDisabled();

  // انتخاب استان → لیست شهرهای همان استان لود می‌شود.
  await page.getByLabel('فیلتر استان').click();
  await page.getByRole('option', { name: 'اصفهان', exact: true }).click();
  await expect(page.getByLabel('فیلتر شهر')).toBeEnabled();
  await page.getByLabel('فیلتر شهر').click();
  await page.getByRole('option', { name: 'اصفهان', exact: true }).click();

  // وضعیت نمایش
  await page.getByLabel('فیلتر وضعیت نمایش').click();
  await page.getByRole('option', { name: 'غیرفعال', exact: true }).click();

  await expect
    .poll(async () => {
      const query = await lastManagementQuery();
      return (
        query?.provinceId === '2' &&
        query?.cityId === '31' &&
        query?.display === 'inactive'
      );
    })
    .toBe(true);

  // عوض کردن استان، شهرِ انتخابیِ قبلی را ریست می‌کند (cityId حذف می‌شود).
  await page.getByLabel('فیلتر استان').click();
  await page.getByRole('option', { name: 'تهران', exact: true }).click();
  await expect
    .poll(async () => {
      const query = await lastManagementQuery();
      return query?.provinceId === '1' && query?.cityId === undefined;
    })
    .toBe(true);

  // دکمهٔ پاک کردن → وضعیت هر چهار Select به حالت «همه» برمی‌گردد و دکمه مخفی می‌شود.
  await page.getByRole('button', { name: 'پاک کردن فیلترها' }).click();
  await expect(
    page.getByRole('button', { name: 'پاک کردن فیلترها' }),
  ).toHaveCount(0);
  await expect(page.getByLabel('فیلتر استان')).toContainText('همه استان‌ها');
  await expect(page.getByLabel('فیلتر شهر')).toContainText('همه شهرها');
  await expect(page.getByLabel('فیلتر وضعیت نمایش')).toContainText(
    'همه وضعیت‌های نمایش',
  );

  // نکته: بعد از پاک‌سازی، کلید query با حالت اول یکی می‌شود و react-query
  // از کش می‌خواند (درخواست جدیدی نمی‌زند) — برای همین با یک جستجوی تازه
  // درخواست را مجبور می‌کنیم و می‌سنجدیم هیچ پارامتر فیلتری همراهش نیست.
  await page.getByLabel('جست‌وجوی آرایشگرها').fill('نمونه');
  await expect
    .poll(async () => {
      const query = await lastManagementQuery();
      return Boolean(
        query &&
          query.search === 'نمونه' &&
          query.provinceId === undefined &&
          query.cityId === undefined &&
          query.display === undefined &&
          query.approval === undefined,
      );
    })
    .toBe(true);
});

test('فیلتر «وضعیت پروفایل» هم به‌صورت مستقل ارسال می‌شود', async ({
  page,
  context,
}) => {
  await configure({});
  await signIn(context);
  await page.goto('/admin/providers');

  await page.getByLabel('فیلتر وضعیت پروفایل').click();
  await page.getByRole('option', { name: 'تاییدنشده', exact: true }).click();

  await expect
    .poll(async () => {
      const query = await lastManagementQuery();
      return query?.approval === 'unapproved';
    })
    .toBe(true);
});

/**
 * ستون «استان» در جدول مدیریت آرایشگرها.
 *
 * درخواست کاربر: «در لیست آرایشگرها علاوه بر شهر، استان هم نشون داده بشه».
 * شهر تنها برای تفکیک شهرهای هم‌نام کافی نیست، پس هر ردیف باید هر دو ستون را
 * داشته باشد و ترتیب سرستون‌ها هم استان → شهر باشد.
 */
test('ستون استان در هر ردیف کنار شهر نمایش داده می‌شود', async ({
  page,
  context,
}) => {
  await configure({});
  await signIn(context);
  await page.goto('/admin/providers');

  const headers = page.locator('thead th');
  await expect(headers).toContainText(['استان', 'شهر']);

  // ترتیب: استان بلافاصله قبل از شهر.
  const headerTexts = await headers.allInnerTexts();
  expect(headerTexts.indexOf('استان')).toBe(headerTexts.indexOf('شهر') - 1);

  const row = page.locator('tbody tr').first();
  await expect(row).toBeVisible();
  await expect(row.locator('td').nth(3)).toHaveText('تهران'); // استان
  await expect(row.locator('td').nth(4)).toHaveText('تهران'); // شهر
});
