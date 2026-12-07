import { type BrowserContext, expect, type Page, test } from '@playwright/test';

/**
 * رگرسیون چیدمان مودال «ثبت قطعی و یک‌بارهٔ آدرس اختصاصی».
 *
 * باگ گزارش‌شده: متن دکمهٔ تأیید از کادر بیرون می‌زد («بله، ثبت کن؛ دیگر
 * تغییر نمی‌دهم» ۳۱ کاراکتر بود و در `Button` پایه `whitespace-nowrap` داشت،
 * داخل `AlertDialogFooter` با `grid-cols-2` جا نمی‌شد و
 * `overflow-x-hidden` دیالوگ آن را می‌برید).
 *
 * این تست جلوی بازگشت دو چیز را می‌گیرد:
 *  ۱. سرریز افقی در محتوا/فوتر/دکمه (هر سه در همهٔ عرض‌ها)؛
 *  ۲. برچسب بلند دکمه — با `scrollWidth === clientWidth` سنجیده می‌شود.
 */

const api = 'http://127.0.0.1:43101';
const cookieBase =
  process.env.SESSION_E2E_CROSS_HOST === '1'
    ? 'http://api.monshim.test:43101'
    : 'http://127.0.0.1:43100';

const OK = { status: 200, message: 'success' } as const;

/**
 * وضعیت «اسلاگ انتخاب نشده» را جا می‌زند تا فرم و در نتیجه دیالوگ باز شود.
 * بدون این، صفحه فقط حالت «آدرس قطعی و غیرقابل تغییر» را نشان می‌دهد.
 */
async function stubSluglessStatus(page: Page) {
  await page.route('**/api/public-page/me', route =>
    route.fulfill({
      json: {
        ...OK,
        data: {
          isActive: true,
          isApproved: true,
          isPubliclyVisible: true,
          slug: null,
          isSlugLocked: false,
          publicUrl: null,
          paidBookingsCount: 10,
          requiredPaidBookings: 300,
          packagePriceTomans: 773000,
          hasReferralDiscount: false,
          reason: 'SUBSCRIPTION',
          subscription: {
            planName: 'پروفایل اختصاصی',
            isFreeTrial: true,
            startDate: '2025-01-01',
            endDate: '2030-01-01',
          },
        },
      },
    }),
  );
  await page.route('**/api/public-page/plans', route =>
    route.fulfill({ json: { ...OK, data: [] } }),
  );
  await page.route('**/api/public-page/slug/check**', route =>
    route.fulfill({
      json: {
        ...OK,
        data: { available: true, reason: 'این اسلاگ آزاد است.' },
      },
    }),
  );
}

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

async function openConfirmDialog(page: Page, slug = 'salon-mina-24') {
  await page.goto('/dashboard/public-page');
  const input = page.locator('input[placeholder="aria-salon"]');
  await expect(input).toBeVisible();
  await input.fill(slug);
  const save = page.getByRole('button', { name: /ثبت نهایی اسلاگ/ });
  await expect(save).toBeEnabled({ timeout: 10_000 });
  await save.click();
  await expect(page.getByRole('alertdialog')).toBeVisible();
}

/** هیچ عنصر کلیدی نباید افقی سرریز کند. */
async function expectNoHorizontalOverflow(page: Page) {
  const metrics = await page.evaluate(() => {
    const read = (selector: string) => {
      const el = document.querySelector(selector) as HTMLElement | null;
      if (!el) return null;
      return {
        scrollWidth: el.scrollWidth,
        clientWidth: el.clientWidth,
        // سرریز واقعی یعنی محتوا از کادر بیرون بزند، نه اختلاف ۱px گردکردن.
        overflows: el.scrollWidth > el.clientWidth + 1,
      };
    };
    return {
      content: read('[data-slot="alert-dialog-content"]'),
      footer: read('[data-slot="alert-dialog-footer"]'),
      action: read('[data-slot="alert-dialog-action"]'),
      cancel: read('[data-slot="alert-dialog-cancel"]'),
    };
  });

  for (const [name, value] of Object.entries(metrics)) {
    expect(value, `${name} پیدا نشد`).not.toBeNull();
    expect(
      value!.overflows,
      `${name} افقی سرریز می‌کند (scrollWidth=${value!.scrollWidth} > clientWidth=${value!.clientWidth})`,
    ).toBe(false);
  }
  return metrics;
}

test.describe('مودال ثبت قطعی اسلاگ — چیدمان دکمه‌ها', () => {
  for (const viewport of [
    { width: 360, height: 640, name: 'گوشی کوچک' },
    { width: 390, height: 844, name: 'گوشی متوسط' },
    { width: 430, height: 932, name: 'گوشی بزرگ' },
    { width: 768, height: 1024, name: 'تبلت' },
    { width: 1280, height: 900, name: 'دسکتاپ' },
  ]) {
    test(`${viewport.name} — هیچ دکمه/متنی از کادر بیرون نمی‌زند`, async ({
      page,
      context,
    }) => {
      await page.setViewportSize({
        width: viewport.width,
        height: viewport.height,
      });
      await signIn(context);
      await stubSluglessStatus(page);
      await openConfirmDialog(page);

      const metrics = await expectNoHorizontalOverflow(page);
      // برچسب دکمهٔ تأیید باید کوتاه بماند تا در ستون باریک جا شود.
      const actionWidth = metrics.action!.clientWidth;
      expect(actionWidth).toBeGreaterThan(80);

      const label = await page
        .locator('[data-slot="alert-dialog-action"]')
        .innerText();
      expect(label.trim()).toBe('ثبت قطعی آدرس');
    });
  }

  test('اسلاگ بلند هم داخل کادر پیش‌نمایش می‌ماند', async ({
    page,
    context,
  }) => {
    await page.setViewportSize({ width: 360, height: 640 });
    await signIn(context);
    await stubSluglessStatus(page);
    // ۳۸ کاراکتر — بیشتر از هر اسلاگ واقعی، برای آزمودن `break-all`.
    await openConfirmDialog(page, 'a-very-long-salon-name-for-testing-123');

    await expectNoHorizontalOverflow(page);

    // کادر پیش‌نمایش آدرس باید در دو یا چند خط بشکند، نه سرریز کند.
    const preview = await page.evaluate(() => {
      const el = document.querySelector(
        '[data-slot="alert-dialog-description"]',
      ) as HTMLElement;
      const box = el.querySelector('[dir="ltr"]') as HTMLElement;
      return {
        boxOverflows: box.scrollWidth > box.clientWidth + 1,
        boxWidth: box.clientWidth,
        descOverflows: el.scrollWidth > el.clientWidth + 1,
      };
    });
    expect(preview.boxOverflows).toBe(false);
    expect(preview.descOverflows).toBe(false);
    expect(preview.boxWidth).toBeGreaterThan(100);
  });

  test('هر دو دکمه در دسترس و قابل کلیک‌اند (نبریده/پوشیده نیستند)', async ({
    page,
    context,
  }) => {
    await page.setViewportSize({ width: 360, height: 640 });
    await signIn(context);
    await stubSluglessStatus(page);
    await openConfirmDialog(page);

    const confirm = page.locator('[data-slot="alert-dialog-action"]');
    const cancel = page.locator('[data-slot="alert-dialog-cancel"]');

    // `toBeVisible` + کلیک واقعی: اگر دکمه زیر/بیرون کادر بود، کلیک fail می‌شد.
    await expect(confirm).toBeVisible();
    await expect(cancel).toBeVisible();
    await cancel.click();
    await expect(page.getByRole('alertdialog')).toBeHidden();
  });

  test('انصراف، اسلاگ را ثبت نمی‌کند', async ({ page, context }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await signIn(context);
    await stubSluglessStatus(page);
    await openConfirmDialog(page);

    // هیچ PATCH ای نباید بزند.
    let patched = false;
    page.on('request', req => {
      if (req.url().includes('/public-page/me/slug') && req.method() !== 'GET') {
        patched = true;
      }
    });

    await page.locator('[data-slot="alert-dialog-cancel"]').click();
    await expect(page.getByRole('alertdialog')).toBeHidden();
    await page.waitForTimeout(600);
    expect(patched, 'انصراف نباید درخواست ثبت بفرستد').toBe(false);
  });
});
