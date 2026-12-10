import { type BrowserContext, expect, test } from '@playwright/test';

/**
 * تب‌های «تولد» و «ترمیم» در دراور پیامک باشگاه مشتریان.
 *
 * ۱) تب تولد: کلید فعال‌سازی، متن با متغیر، پیش‌نمایش زنده، فهرست متولدین
 *    امروز و هشدار «بدون تاریخ تولد».
 * ۲) تب ترمیم: انتخاب مشتری، انتخاب روز ارسال (میان‌بر + تقویم) و ارسال
 *    بدنهٔ درست به `/club/automatic-sms/winback` با `scheduledOn`.
 *
 * جریان «گروهی» در `club-sms-campaign.e2e.ts` تست می‌شود؛ این فایل عمداً
 * دست به آن نمی‌زند تا اگر تب‌ها چیزی را بشکنند، جدا معلوم شود.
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
    body: JSON.stringify(options),
  });
}

async function signIn(context: BrowserContext) {
  await context.addCookies([
    { name: 'access_token', value: 'valid', url: cookieBase },
  ]);
}

type BodyEvent = {
  path: string;
  phase: string;
  body?: Record<string, unknown>;
};

async function events(): Promise<BodyEvent[]> {
  const response = (await (await fetch(`${api}/__test/events`)).json()) as {
    data?: BodyEvent[];
  };
  return (response.data ?? []) as BodyEvent[];
}

async function lastBody(path: string): Promise<Record<string, unknown> | null> {
  const bodies = (await events()).filter(
    event => event.path === path && event.phase === 'body',
  );
  return bodies.at(-1)?.body ?? null;
}

test('تب تولد: فعال‌سازی، ویرایش متن و دیدن متولدین امروز', async ({
  page,
  context,
}) => {
  await configure({
    roles: ['user', 'barber'],
    seedSubscription: { id: 'sub-seed-1', smsTotal: 500, smsUsed: 10 },
  });
  await signIn(context);
  await page.goto('/dashboard/club');

  await page.getByTestId('open-sms-campaigns').click();

  // تب تولد در دسترس است و جریان گروهی دست‌نخورده می‌ماند
  await expect(page.getByTestId('tab-bulk')).toBeVisible();
  await page.getByTestId('tab-birthday').click();

  // وضعیت اولیه: خاموش
  await expect(page.getByTestId('birthday-switch')).toHaveAttribute(
    'aria-checked',
    'false',
  );

  // متن پیش‌فرضِ سرور نمایش داده می‌شود
  await expect(page.getByTestId('birthday-message')).toHaveValue(
    /تولدت مبارک/,
  );

  // متولد امروز: یک نفر (بقیه «بدون تاریخ تولد»)
  await expect(page.getByTestId('birthday-today-count')).toContainText('۱');
  await expect(page.getByTestId('birthday-recipient')).toHaveCount(1);
  await expect(page.getByText(/تاریخ تولد ثبت‌شده ندارند/)).toBeVisible();

  // فعال‌سازی → POST تنظیمات با birthdayEnabled:true (و نه چیز دیگر)
  await page.getByTestId('birthday-switch').click();
  await expect
    .poll(async () => {
      const body = await lastBody('/api/club/automatic-sms/settings');
      return body?.birthdayEnabled === true;
    })
    .toBe(true);
  // PATCH واقعی: فقط همان فیلد در بدنه است، نه متن
  const enableBody = await lastBody('/api/club/automatic-sms/settings');
  expect(enableBody && 'birthdayMessage' in enableBody).toBe(false);

  // ویرایش متن و ذخیره
  const newMessage = '{{customerName}} جان، تولدت مبارک!';
  await page.getByTestId('birthday-message').fill(newMessage);
  await page.getByTestId('save-birthday-message').click();

  await expect
    .poll(async () => {
      const body = await lastBody('/api/club/automatic-sms/settings');
      return body?.birthdayMessage === newMessage;
    })
    .toBe(true);
});

/**
 * «حداقل بی‌خبری» باید فیلد عددی باشد، نه فهرست ثابت.
 *
 * باگ واقعی: یک `<select>` با گزینه‌های ۳۰/۴۵/۶۰/۹۰/۱۲۰/۱۸۰/۳۶۵ بود، پس
 * آرایشگری که «۱۰ روز» یا «۱۴ روز» می‌خواست هیچ راهی نداشت — در حالی که
 * سرور از ابتدا هر عدد ۰ تا ۳۶۵ را می‌پذیرفت.
 */
test('ترمیم خودکار: بازهٔ حداقل بی‌خبری با عدد دلخواه (۱۴ روز) قابل تنظیم است', async ({
  page,
  context,
}) => {
  await configure({
    roles: ['user', 'barber'],
    seedSubscription: { id: 'sub-seed-1', smsTotal: 500, smsUsed: 10 },
  });
  await signIn(context);
  await page.goto('/dashboard/club');

  await page.getByTestId('open-sms-campaigns').click();
  await page.getByTestId('tab-winback').click();

  const input = page.getByTestId('winback-min-days');
  await expect(input).toBeVisible();

  // مقدار ذخیره‌شده (۶۰) از سرور نمایش داده می‌شود
  await expect(input).toHaveValue('60');

  // ۱۴ روز — عددی که در فهرست ثابت قبلی وجود نداشت
  await input.fill('14');
  await expect(input).toHaveValue('14');

  // توضیح انسانی هم به‌روز می‌شود
  await expect(page.getByTestId('winback-min-days-hint')).toContainText('۱۴');

  // دکمهٔ ذخیره ظاهر و با مقدار درست ارسال می‌شود
  await page.getByTestId('save-winback-min-days').click();
  await expect
    .poll(async () => {
      const body = await lastBody('/api/club/automatic-sms/settings');
      return body?.winbackMinDays;
    })
    .toBe(14);

  // پیش‌نمایش هم با همان بازه دوباره درخواست می‌شود
  await expect
    .poll(async () => {
      const body = await lastBody('/api/club/automatic-sms/preview/winback');
      return body?.minDaysSinceLastVisit;
    })
    .toBe(14);
});

test('ترمیم خودکار: فیلد خالی مقدار قبلی را حفظ می‌کند و ارسال نمی‌شود', async ({
  page,
  context,
}) => {
  await configure({
    roles: ['user', 'barber'],
    seedSubscription: { id: 'sub-seed-1', smsTotal: 500, smsUsed: 10 },
  });
  await signIn(context);
  await page.goto('/dashboard/club');

  await page.getByTestId('open-sms-campaigns').click();
  await page.getByTestId('tab-winback').click();

  const input = page.getByTestId('winback-min-days');
  await expect(input).toHaveValue('60');

  // خالی‌کردن فیلد نباید صفر (یعنی «به همه پیامک بفرست») تلقی شود
  await input.fill('');
  await expect(input).toHaveValue('');

  // خالی بودن «خطا» نیست: توضیح باید بگوید مقدار قبلی می‌ماند، نه پیام قرمز.
  const hint = page.getByTestId('winback-min-days-hint');
  await expect(hint).toContainText('مقدار قبلی می‌ماند');

  // با خالی‌شدن، فوکوس که برود به مقدار ذخیره‌شده برمی‌گردد
  await input.blur();
  await expect(input).toHaveValue('60');

  // و هیچ درخواست تنظیماتی با مقدار خالی/صفر فرستاده نشده است
  const bodies = (await events())
    .filter(event => event.path === '/api/club/automatic-sms/settings')
    .map(event => event.body);
  expect(bodies.some(body => body && 'winbackMinDays' in body)).toBe(false);
});

test('ترمیم خودکار: میان‌بر «۱۰ روز» هم موجود است', async ({ page, context }) => {
  await configure({
    roles: ['user', 'barber'],
    seedSubscription: { id: 'sub-seed-1', smsTotal: 500, smsUsed: 10 },
  });
  await signIn(context);
  await page.goto('/dashboard/club');

  await page.getByTestId('open-sms-campaigns').click();
  await page.getByTestId('tab-winback').click();

  await page.getByTestId('winback-min-days-preset-10').click();
  await expect(page.getByTestId('winback-min-days')).toHaveValue('10');

  await page.getByTestId('save-winback-min-days').click();
  await expect
    .poll(async () => {
      const body = await lastBody('/api/club/automatic-sms/settings');
      return body?.winbackMinDays;
    })
    .toBe(10);
});

test('تب ترمیم: انتخاب مشتری، انتخاب روز و زمان‌بندی با تاریخ درست', async ({
  page,
  context,
}) => {
  await configure({
    roles: ['user', 'barber'],
    seedSubscription: { id: 'sub-seed-1', smsTotal: 500, smsUsed: 10 },
  });
  await signIn(context);
  await page.goto('/dashboard/club');

  await page.getByTestId('open-sms-campaigns').click();
  await page.getByTestId('tab-winback').click();

  // انتخاب یک مشتری → پیش‌نمایش درخواست می‌شود
  await page.getByTestId('winback-customer-checkbox').first().check();
  await expect(page.getByTestId('winback-selected')).toContainText('۱');

  await expect
    .poll(async () => {
      const body = await lastBody('/api/club/automatic-sms/preview/winback');
      return Array.isArray(body?.customerIds) && body.customerIds.length === 1;
    })
    .toBe(true);

  // قبل از انتخاب تاریخ، دکمهٔ ارسال غیرفعال است — تاریخ بخش اجباری است
  await expect(page.getByTestId('submit-winback')).toBeDisabled();

  // میان‌بر «فردا» → دکمه فعال و تاریخ در body
  await page.getByTestId('date-preset-tomorrow').click();
  await expect(page.getByTestId('submit-winback')).toBeEnabled();

  const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000)
    .toISOString()
    .slice(0, 10);

  await page.getByTestId('submit-winback').click();

  await expect
    .poll(async () => {
      const body = await lastBody('/api/club/automatic-sms/winback');
      return body?.scheduledOn;
    })
    .toMatch(/^\d{4}-\d{2}-\d{2}$/);

  const body = await lastBody('/api/club/automatic-sms/winback');
  // تاریخ باید همان «فردا»ی تهران باشد (اختلاف حداکثر یک روز در مرز نیمه‌شب)
  const diff = Math.abs(
    (new Date(`${body?.scheduledOn}T00:00:00Z`).getTime() -
      new Date(`${tomorrow}T00:00:00Z`).getTime()) /
      (24 * 60 * 60 * 1000),
  );
  expect(diff).toBeLessThanOrEqual(1);
  expect(Array.isArray(body?.customerIds)).toBe(true);
});

test('تب‌ها هنگام نوشتن کمپین گروهی قفل می‌شوند تا متن گم نشود', async ({
  page,
  context,
}) => {
  await configure({
    roles: ['user', 'barber'],
    seedSubscription: { id: 'sub-seed-1', smsTotal: 500, smsUsed: 10 },
  });
  await signIn(context);
  await page.goto('/dashboard/club');

  await page.getByTestId('open-sms-campaigns').click();
  await page.getByTestId('new-campaign-button').click();

  // در نمای نوشتن، تب‌ها غیرفعال‌اند
  await expect(page.getByTestId('tab-birthday')).toBeDisabled();
  await expect(page.getByTestId('tab-winback')).toBeDisabled();

  // انصراف → دوباره فعال
  await page.getByRole('button', { name: 'انصراف' }).click();
  await expect(page.getByTestId('tab-birthday')).toBeEnabled();
});
