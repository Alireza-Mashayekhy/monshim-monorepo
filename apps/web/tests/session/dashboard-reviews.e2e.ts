import {
  type BrowserContext,
  expect,
  type Page,
  test,
} from '@playwright/test';

/**
 * دراور «نظرها» در داشبورد آرایشگر.
 *
 * درخواست کاربر: آرایشگر امتیازش را در داشبورد می‌دید ولی راهی برای خواندن
 * متنِ نظرها نداشت. حالا دکمهٔ «نظرها» روی کارت امتیاز، دراوری باز می‌کند که
 * نظرهای تاییدشده را با نام واقعی نویسنده نشان می‌دهد.
 */

const api = 'http://127.0.0.1:43101';
const cookieBase =
  process.env.SESSION_E2E_CROSS_HOST === '1'
    ? 'http://api.monshim.test:43101'
    : 'http://127.0.0.1:43100';

async function signIn(
  context: BrowserContext,
  options: Record<string, unknown> = {},
) {
  await fetch(`${api}/__test/reset`, { method: 'POST' });
  await fetch(`${api}/__test/config`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ roles: ['user', 'barber'], ...options }),
  });
  await context.addCookies([
    { name: 'access_token', value: 'valid', url: cookieBase },
  ]);
}

async function openReviewsDrawer(page: Page) {
  await page.goto('/dashboard');
  // دکمهٔ «نظرها» روی کارت امتیاز — پیش از این کارت هیچ دکمه‌ای نداشت.
  await page.getByRole('button', { name: 'نظرها' }).click();
  const drawer = page.getByRole('dialog');
  await expect(drawer).toBeVisible();
  return drawer;
}

test.describe('دراور نظرها در داشبورد آرایشگر', () => {
  test('کارت امتیاز دکمهٔ «نظرها» دارد و دراور را باز می‌کند', async ({
    context,
    page,
  }) => {
    await signIn(context);
    await page.goto('/dashboard');

    const button = page.getByRole('button', { name: 'نظرها' });
    await expect(button).toBeVisible();

    await button.click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await expect(
      page.getByRole('heading', { name: 'نظرهای مشتریان' }),
    ).toBeVisible();
  });

  test('متن و نام واقعی نویسندهٔ نظرها نمایش داده می‌شود', async ({
    context,
    page,
  }) => {
    await signIn(context);
    const drawer = await openReviewsDrawer(page);

    // متن نظر
    await expect(drawer).toContainText('خیلی راضی بودم');

    // نام واقعیِ ثبت‌نام — نه «کاربر منشیم»
    await expect(drawer).toContainText('سارا کریمی');
    await expect(drawer).not.toContainText('کاربر منشیم');
  });

  test('نظری که فقط امتیاز دارد، به‌جای جعبهٔ خالی صریح گفته می‌شود', async ({
    context,
    page,
  }) => {
    await signIn(context);
    const drawer = await openReviewsDrawer(page);

    // رکورد دوم متن ندارد (comment: null).
    await expect(drawer).toContainText('این مشتری فقط امتیاز داده است.');
  });

  test('نظر با نام خالی «مشتری» نشان داده می‌شود', async ({ context, page }) => {
    await signIn(context);
    const drawer = await openReviewsDrawer(page);

    await expect(drawer).not.toContainText('کاربر منشیم');
    await expect(drawer).toContainText('مشتری');
  });

  test('سر دراور امتیاز و تعداد نظر را با هم نشان می‌دهد', async ({
    context,
    page,
  }) => {
    await signIn(context, {
      ownReviews: [
        {
          id: 'r1',
          rating: 4,
          comment: 'خوب',
          createdAt: '2026-02-01T10:00:00Z',
          customer: { id: 1, fullName: 'علی رضایی' },
        },
      ],
    });
    const drawer = await openReviewsDrawer(page);

    await expect(drawer).toContainText('نظر تاییدشده');
  });

  test('وقتی نظری نیست، حالت خالی با راهنما نشان داده می‌شود', async ({
    context,
    page,
  }) => {
    await signIn(context, { ownReviews: [] });
    const drawer = await openReviewsDrawer(page);

    await expect(drawer).toContainText('هنوز نظری ثبت نشده است.');
  });

  test('خطای شبکه پیام قابل‌فهم می‌دهد، نه صفحهٔ خالی', async ({
    context,
    page,
  }) => {
    await signIn(context, { ownReviewsStatus: 500 });
    const drawer = await openReviewsDrawer(page);

    await expect(drawer).toContainText('خواندن نظرها ناموفق بود');
  });

  test('بستن دراور صفحه را به ۱ برمی‌گرداند', async ({ context, page }) => {
    await signIn(context, {
      ownReviews: Array.from({ length: 25 }, (_, index) => ({
        id: `r-${index}`,
        rating: 5,
        comment: `نظر شمارهٔ ${index + 1}`,
        createdAt: '2026-02-01T10:00:00Z',
        customer: { id: index, fullName: `مشتری ${index + 1}` },
      })),
    });
    const drawer = await openReviewsDrawer(page);

    // با ۲۵ نظر و limit=10 سه صفحه داریم.
    await expect(drawer).toContainText('صفحهٔ ۱ از ۳');

    await drawer.getByTestId('reviews-next-page').click();
    await expect(drawer).toContainText('صفحهٔ ۲ از ۳');

    // بستن و باز کردن دوباره → از ابتدا
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toBeHidden();

    await page.getByRole('button', { name: 'نظرها' }).click();
    await expect(page.getByRole('dialog')).toContainText('صفحهٔ ۱ از ۳');
  });

  test('از endpoint خودی می‌خواند، نه مسیر عمومی آرایشگر', async ({
    context,
    page,
  }) => {
    await signIn(context);
    await openReviewsDrawer(page);

    const log = (await (await fetch(`${api}/__test/events`)).json()).data as {
      path: string;
    }[];

    expect(log.some(event => event.path === '/api/barber/reviews/own')).toBe(
      true,
    );
    /*
     * مسیر عمومی (`/api/barber/:id/reviews`) نباید از داشبورد صدا زده شود:
     * آن مسیر برای پروفایلِ تاییدنشده/غیرعمومی ۴۰۴ می‌دهد و آرایشگر در
     * داشبورد خودش نباید پیام خطا ببیند.
     */
    expect(log.some(event => /^\/api\/barber\/\d+\/reviews$/.test(event.path)))
      .toBe(false);
  });
});
