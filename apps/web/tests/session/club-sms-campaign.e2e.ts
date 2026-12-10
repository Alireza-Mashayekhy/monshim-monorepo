import { type BrowserContext, expect, test } from '@playwright/test';

/**
 * جریان کامل «ارسال پیامک گروهی» باشگاه مشتریان:
 *
 * ۱) آرایشگر مشتریان را انتخاب می‌کند، متن می‌نویسد و کمپین ثبت می‌کند —
 *    فقط درخواست POST /club/campaigns با بدنهٔ درست (بدون ارسال واقعی).
 * ۲) ادمین در /admin/sms-campaigns کمپین را تأیید/رد/تلاش مجدد می‌کند —
 *    PATCH های مربوطه + نمایش badge وضعیت.
 *
 * اینکه تأیید ادمین تنها مسیر ارسال bulk است در `club-sms-campaign-http.spec.ts`
 * (سرویس + کنترلر واقعی) پوشش داده شده است؛ اینجا سیم‌کشی UI است.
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
type QueryEvent = {
  path: string;
  phase: string;
  query?: Record<string, string>;
};

async function events(): Promise<(BodyEvent | QueryEvent)[]> {
  // پاسخ mock در قالب `{ status, message, data }` برمی‌گردد.
  const response = (await (await fetch(`${api}/__test/events`)).json()) as {
    data?: (BodyEvent | QueryEvent)[];
  };
  return response.data ?? [];
}

async function lastBody(path: string): Promise<Record<string, unknown> | null> {
  const bodies = (await events()).filter(
    event => event.path === path && event.phase === 'body',
  ) as BodyEvent[];
  return bodies.at(-1)?.body ?? null;
}

async function lastQuery(path: string): Promise<Record<string, string> | null> {
  const queries = (await events()).filter(
    event => event.path === path && event.phase === 'query',
  ) as QueryEvent[];
  return queries.at(-1)?.query ?? null;
}

async function countBodyEvents(path: string): Promise<number> {
  const bodies = (await events()).filter(
    event => event.path === path && event.phase === 'body',
  ) as BodyEvent[];
  return bodies.length;
}

const pendingCampaign = (id: string) => ({
  id,
  status: 'pending',
  message: 'پیام آزمایشی برای تأیید ادمین',
  recipientCount: 2,
  sentCount: 0,
  recipients: [
    { fullName: 'علی رضایی', phone: '09121111111' },
    { fullName: 'مریم احمدی', phone: '09352222222' },
  ],
  reviewNote: null,
  reviewedAt: null,
  sentAt: null,
  sendError: null,
  createdAt: '2026-12-05T10:00:00.000Z',
  salonName: 'سالن آزمایشی',
  barberFullName: 'آرایشگر نمونه',
  barberPhone: '09120000073',
  packId: null,
  cost: null,
});

test('آرایشگر مشتریان را انتخاب می‌کند، متن می‌نویسد و کمپین ثبت می‌شود', async ({
  page,
  context,
}) => {
  await configure({
    roles: ['user', 'barber'],
    // سهمیهٔ پیامک کافی تا شرطِ استفاده از ارسال گروهی برقرار باشد
    // (بدون این، ثبتِ کمپین به خاطر درِوازهٔ سهمیه غیرفعال می‌شود).
    seedSubscription: { id: 'sub-seed-1', smsTotal: 500, smsUsed: 10 },
  });
  await signIn(context);
  await page.goto('/dashboard/club');

  await page.getByTestId('open-sms-campaigns').click();
  await expect(
    page.getByText('هنوز کمپینی ثبت نکرده‌اید.'),
  ).toBeVisible();

  await page.getByTestId('new-campaign-button').click();

  // انتخاب همهٔ مشتریان نمایش‌داده‌شده (۵ نفر)
  await page.getByTestId('select-all-customers').check();
  await expect(page.getByTestId('selected-count')).toContainText('۵');

  const message = 'سلام! جشنواره تخفیف این هفته فعال است.';
  await page.getByTestId('campaign-message').fill(message);
  await expect(page.getByTestId('message-counter')).toContainText('پیام');

  // ریاضیِ سهمیه زیر جعبهٔ متن: پیامک متن (۱) × ۵ گیرنده = ۵ پیامک
  await expect(page.getByTestId('campaign-cost')).toContainText(
    '۱ پیامک × ۵ گیرنده = ۵ پیامک',
  );
  await expect(page.getByTestId('campaign-quota')).toContainText(
    'سهمیه باقی‌مانده: ۴۹۰ پیامک',
  );

  await page.getByTestId('submit-campaign-button').click();

  // بدنهٔ POST باید دقیقاً متن + شناسهٔ همان مشتریان باشد.
  await expect
    .poll(async () => {
      const body = await lastBody('/api/club/campaigns');
      return (
        body?.message === message &&
        Array.isArray(body?.customerIds) &&
        (body.customerIds as string[]).length === 5
      );
    })
    .toBe(true);

  // بعد از ثبت، نمای فهرست با badge «در انتظار تأیید» برمی‌گردد.
  await expect(page.getByTestId('campaigns-list')).toBeVisible();
  await expect(page.getByTestId('sms-status-badge')).toContainText(
    'در انتظار تأیید',
  );
  // بدون تأیید ادمین هیچ ارسالی در کار نیست — فقط ثبت شده است.
  await expect(page.getByText('ارسال:')).toHaveCount(0);
});

/**
 * انتخاب گیرنده بر اساس **گروه** — درخواست کاربر.
 *
 * پیش از این تنها راه، تیک‌زدن نفر‌به‌نفر بود؛ برای گروه ۵۰ نفره عملاً
 * غیرقابل‌استفاده. گروه‌ها از همان «باشگاه مشتریان» می‌آیند.
 */
test('آرایشگر گیرندگان را از گروه باشگاه انتخاب می‌کند', async ({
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

  // هیچ‌کس از ابتدا انتخاب نشده است
  await expect(page.getByTestId('selected-count')).toContainText('۰');

  // انتخاب گروه «مشتریان وفادار» (۳ نفر)
  await page.getByTestId('recipient-group-select').click();
  await page.getByTestId('recipient-group-option-g-1111-4111-8111-loyal').click();

  // افزودن اعضا به انتخاب‌های فعلی → هر ۳ نفر انتخاب می‌شوند
  await page.getByTestId('add-group-members').click();
  await expect(page.getByTestId('selected-count')).toContainText('۳');
  await expect(page.getByTestId('group-feedback')).toContainText('مشتریان وفادار');

  /*
   * درخواست اعضای گروه باید `groupId` را به سرور بفرستد — نه اینکه فقط
   * از لیست صفحه فیلتر کند. این تضمین می‌کند انتخاب گروه به جستجوی فعال
   * یا سقف ۱۰۰ لیست محدود نشود.
   */
  await expect
    .poll(async () => (await lastQuery('/api/club/customers'))?.groupId)
    .toBe('g-1111-4111-8111-loyal');

  // سپس متن و ثبت کمپین → باید ۳ گیرنده بفرستد
  const message = 'سلام! برای مشتریان وفادار تخفیف ویژه داریم.';
  await page.getByTestId('campaign-message').fill(message);
  await page.getByTestId('submit-campaign-button').click();

  await expect
    .poll(async () => {
      const body = await lastBody('/api/club/campaigns');
      return {
        message: body?.message,
        count: Array.isArray(body?.customerIds)
          ? (body.customerIds as string[]).length
          : 0,
      };
    })
    .toEqual({ message, count: 3 });
});

test('انتخاب گروه، انتخاب‌های قبلی را پاک نمی‌کند («افزودن»)', async ({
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

  /*
   * یک نفر دستی انتخاب می‌شود: رضا مرادی، که در گروه «مشتریان وفادار» نیست.
   * به‌جای ایندکس (که با ترتیب مرتب‌سازی سرور می‌شکند) با نام پیدا می‌شود.
   */
  await page
    .locator('label', { hasText: 'رضا مرادی' })
    .getByTestId('customer-checkbox')
    .check();
  await expect(page.getByTestId('selected-count')).toContainText('۱');

  // حالا گروه ۳ نفره اضافه می‌شود → مجموع ۴، نه ۳
  await page.getByTestId('recipient-group-select').click();
  await page.getByTestId('recipient-group-option-g-1111-4111-8111-loyal').click();
  await page.getByTestId('add-group-members').click();

  await expect(page.getByTestId('selected-count')).toContainText('۴');
});

test('«فقط این گروه» انتخاب قبلی را جایگزین می‌کند', async ({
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

  // همهٔ ۵ نفر انتخاب می‌شوند
  await page.getByTestId('select-all-customers').check();
  await expect(page.getByTestId('selected-count')).toContainText('۵');

  // «فقط این گروه» با گروه ۳ نفره → دقیقاً ۳ نفر
  await page.getByTestId('recipient-group-select').click();
  await page.getByTestId('recipient-group-option-g-1111-4111-8111-loyal').click();
  await page.getByTestId('replace-with-group').click();

  await expect(page.getByTestId('selected-count')).toContainText('۳');
});

/**
 * گروه بزرگ‌تر از سقف ۱۰۰ — مهم‌ترین تست این قابلیت.
 *
 * اگر این هشدار نمایش داده نشود، آرایشگر فکر می‌کند به همهٔ ۱۵۰ نفر پیامک
 * رفته و ۵۰ مشتری بی‌خبر می‌مانند. علتِ وجودی کل ماژول `recipient-groups`
 * همین است.
 */
test('گروه ۱۵۰ نفره هشدار «جا نشد» می‌دهد و دقیقاً ۱۰۰ نفر را انتخاب می‌کند', async ({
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

  await page.getByTestId('recipient-group-select').click();
  await page.getByTestId('recipient-group-option-g-4444-4444-8444-big').click();
  await page.getByTestId('add-group-members').click();

  // سقف گیرنده رعایت می‌شود…
  await expect(page.getByTestId('selected-count')).toContainText('۱۰۰');

  // …و جاافتاده‌ها صریحاً به کاربر گفته می‌شوند (نه سکوت).
  await expect(page.getByTestId('group-feedback')).toHaveAttribute(
    'data-status',
    'warning',
  );
  await expect(page.getByTestId('group-feedback')).toContainText('جا ماند');
  await expect(page.getByTestId('group-feedback')).toContainText('۵۰');
});

test('گروه بدون عضو قابل انتخاب نیست', async ({ page, context }) => {
  await configure({
    roles: ['user', 'barber'],
    seedSubscription: { id: 'sub-seed-1', smsTotal: 500, smsUsed: 10 },
  });
  await signIn(context);
  await page.goto('/dashboard/club');

  await page.getByTestId('open-sms-campaigns').click();
  await page.getByTestId('new-campaign-button').click();

  await page.getByTestId('recipient-group-select').click();

  // گزینه دیده می‌شود (کاربر فکر نکند گروهش گم شده) ولی غیرفعال است.
  const emptyOption = page.getByTestId(
    'recipient-group-option-g-3333-4333-8333-empty',
  );
  await expect(emptyOption).toBeVisible();
  // Radix هر دو را می‌گذارد؛ `data-disabled` آن چیزی است که استایل هم به آن
  // گره خورده، پس اگر فقط `aria-disabled` را چک کنیم یک رگرسیون ظاهری رد می‌شود.
  await expect(emptyOption).toHaveAttribute('aria-disabled', 'true');
  await expect(emptyOption).toHaveAttribute('data-disabled', '');

  // کلیک روی گروه خالی هیچ چیزی را انتخاب نمی‌کند و دکمه‌های اعمال نمی‌آیند.
  await emptyOption.click({ force: true });
  await expect(page.getByTestId('add-group-members')).toHaveCount(0);
});

test('ادمین کمپین را تأیید/رد می‌کند و تلاش مجدد می‌زند', async ({
  page,
  context,
}) => {
  await configure({
    roles: ['admin'],
    seedCampaigns: [
      pendingCampaign('camp-1'),
      { ...pendingCampaign('camp-2'), id: 'camp-2' },
      {
        ...pendingCampaign('camp-3'),
        id: 'camp-3',
        status: 'failed',
        sendError: 'ارسال گروهی پیامک با خطا مواجه شد',
      },
    ],
  });
  await signIn(context);
  await page.goto('/admin/sms-campaigns');

  await expect(page.getByTestId('campaign-row')).toHaveCount(3);
  await expect(page.getByTestId('campaign-row').first()).toContainText(
    'سالن آزمایشی',
  );

  // تأیید camp-1 → PATCH approve
  await page.getByTestId('approve-button').first().click();
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: 'تأیید و ارسال' })
    .click();
  await expect
    .poll(
      async () =>
        (await countBodyEvents('/api/admin/sms-campaigns/camp-1/approve')) > 0,
    )
    .toBe(true);
  // ردیف تأییدشده به «ارسال شد» تغییر می‌کند.
  await expect(page.getByTestId('sms-status-badge').filter({ hasText: 'ارسال شد' })).toHaveCount(1);

  // رد camp-2 با یادداشت → PATCH reject با body.note
  await page.getByTestId('reject-button').first().click();
  await page.getByTestId('reject-note').fill('متن مطابق قوانین نیست');
  await page.getByTestId('reject-confirm-button').click();
  await expect
    .poll(async () => {
      const body = await lastBody('/api/admin/sms-campaigns/camp-2/reject');
      return body?.note === 'متن مطابق قوانین نیست';
    })
    .toBe(true);

  // تلاش مجدد camp-3 (ناموفق) → PATCH retry
  await page.getByTestId('retry-button').click();
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: 'تلاش مجدد' })
    .click();
  await expect
    .poll(
      async () =>
        (await countBodyEvents('/api/admin/sms-campaigns/camp-3/retry')) > 0,
    )
    .toBe(true);
  await expect(
    page.getByTestId('sms-status-badge').filter({ hasText: 'ارسال شد' }),
  ).toHaveCount(2);

  // فیلتر وضعیت به query تبدیل می‌شود.
  await page.getByLabel('فیلتر وضعیت').click();
  await page.getByRole('option', { name: 'در انتظار تأیید', exact: true }).click();
  await expect
    .poll(async () => {
      const query = await lastQuery('/api/admin/sms-campaigns');
      return query?.status === 'pending';
    })
    .toBe(true);
});
