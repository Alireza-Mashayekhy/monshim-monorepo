import { type BrowserContext, expect, type Page, test } from '@playwright/test';

/**
 * تست‌های viewport/کیبورد موبایل روی مرورگر واقعی (Chromium headless).
 *
 * باگ گزارش‌شده: در فرم «ثبت نوبت دستی» روی آیفون، با فوکوس روی فیلد نام/یادداشت‌ها
 * کیبورد باز می‌شد و فیلد به جای نامناسب می‌رفت یا فضایش خیلی کوچک می‌شد
 * («گاهی درست، گاهی به‌هم می‌ریزد»). ریشه: چند مدیریت‌کنندهٔ همزمانِ کیبورد
 * (استایل اینلاین vaul + متغیرهای CSS + اسکرول بومی مرورگر) که با هم رقابت
 * می‌کردند. راه‌حل: `repositionInputs={false}` + قلاب شدن لبه‌ها به `--kb`/`--vv-top`
 * و ارتفاع به `overlay-fit` (`--vvh`) — همه در `components/ui/*`.
 *
 * این تست‌ها روی ورودی‌های همان سیستم (تغییر `visualViewport` + رویداد resize)
 * «کیبورد» را شبیه‌سازی می‌کنند و هندسهٔ نتیجه را می‌سنجدند. محدودیت مهم:
 * رفتار فوکوس/پَن شدن viewport خودِ WebKit در این شبیه‌سازی پوشش داده نمی‌شود
 * (بدون دستگاه واقعی iOS)؛ این تست‌ها تضمین می‌کنند لایهٔ مشترک از متغیرهای
 * درست تغذیه می‌شود و استایل اینلاین جاافتادهای باقی نمی‌ماند.
 */

const api = 'http://127.0.0.1:43101';
const cookieBase =
  process.env.SESSION_E2E_CROSS_HOST === '1'
    ? 'http://api.monshim.test:43101'
    : 'http://127.0.0.1:43100';

/** ارتفاع شبیه‌سازی‌شدهٔ کیبورد (px). */
const KB = 300;
/** تحمل مقایسهٔ هندسه (px) — hook ها مقادیر را گرد می‌کنند. */
const TOL = 2;

test.use({ viewport: { width: 390, height: 844 } });

async function signIn(context: BrowserContext, roles: string[]) {
  await fetch(`${api}/__test/reset`, { method: 'POST' });
  await fetch(`${api}/__test/config`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ roles }),
  });
  await context.addCookies([
    { name: 'access_token', value: 'valid', url: cookieBase },
  ]);
}

/**
 * شبیه‌سازی کیبورد موبایل: روی همان `visualViewport` که `useViewportVars`
 * می‌خواند، ارتفاع/آفست را override می‌کند و رویداد `resize` را fire می‌کند.
 *
 * `openKeyboard(shrink, top)` یعنی ارتفاع viewport بصری `base - shrink` می‌شود
 * و آفست بالای آن `top`؛ `closeKeyboard()` برمی‌گرداند به حالت بدون کیبورد.
 */
async function installKeyboardSim(page: Page, baseHeight: number) {
  await page.evaluate(base => {
    const vv = window.visualViewport;
    if (!vv) throw new Error('visualViewport در دسترس نیست');

    const state = { base, height: base, top: 0 };
    Object.defineProperty(vv, 'height', {
      configurable: true,
      get: () => state.height,
    });
    Object.defineProperty(vv, 'offsetTop', {
      configurable: true,
      get: () => state.top,
    });

    const w = window as unknown as {
      __setKeyboard: (open: boolean, shrink?: number, top?: number) => void;
    };
    // توجه: این تابع در مرورگر اجرا می‌شود و به ثابت‌های scope فایل تست
    // (مثل KB) دسترسی ندارد — همیشه با آرگومان صریح فراخوانی شود.
    w.__setKeyboard = (open, shrink, top) => {
      state.height = open ? Math.max(120, base - (shrink || 0)) : base;
      state.top = open ? top || 0 : 0;
      vv.dispatchEvent(new Event('resize'));
    };
  }, baseHeight);
}

/** دو rAF تا نوشتهٔ `useViewportVars` (rAF-batched) حتماً اعمال شود. */
async function settleViewport(page: Page) {
  await page.evaluate(
    () =>
      new Promise<void>(resolve => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      }),
  );
  // برخی المان‌ها (مثلاً Dialog با `duration-100`) گذار CSS روی top/max-height
  // دارند؛ تا پایان انتقال صبر می‌کنیم تا هندسه نهایی اندازه گرفته شود.
  await page.waitForTimeout(200);
}

async function openKeyboard(page: Page, shrink = KB, top = 0) {
  await page.evaluate(
    ([s, t]) => {
      (
        window as unknown as {
          __setKeyboard: (open: boolean, shrink?: number, top?: number) => void;
        }
      ).__setKeyboard(true, s as number, t as number);
    },
    [shrink, top],
  );
  await settleViewport(page);
}

async function closeKeyboard(page: Page) {
  await page.evaluate(() => {
    (
      window as unknown as {
        __setKeyboard: (open: boolean, shrink?: number, top?: number) => void;
      }
      // shrink/top هنگام بستن استفاده نمی‌شوند؛ مقدار صریح می‌دهیم چون
      // پیش‌فرض پارامتر (`KB`) داخل کد مرورگر در دسترس نیست.
    ).__setKeyboard(false, 0);
  });
  await settleViewport(page);
}

type DrawerGeometry = {
  top: number;
  bottom: number;
  height: number;
  innerHeight: number;
  vvHeight: number;
  vvTop: number;
  kbVar: number;
  vvhVar: number;
  inlineBottom: string;
  inlineHeight: string;
  scrollY: number;
};

async function drawerGeometry(page: Page): Promise<DrawerGeometry> {
  return page.evaluate(() => {
    const el = document.querySelector('[data-slot="drawer-content"]');
    if (!el) throw new Error('drawer-content پیدا نشد');
    const rect = el.getBoundingClientRect();
    const vv = window.visualViewport;
    if (!vv) throw new Error('visualViewport در دسترس نیست');
    const style = getComputedStyle(document.documentElement);
    const readVar = (name: string) =>
      Number.parseFloat(style.getPropertyValue(name)) || 0;
    return {
      top: rect.top,
      bottom: rect.bottom,
      height: rect.height,
      innerHeight: window.innerHeight,
      vvHeight: vv.height,
      vvTop: vv.offsetTop,
      kbVar: readVar('--kb'),
      vvhVar: readVar('--vvh'),
      inlineBottom: (el as HTMLElement).style.bottom,
      inlineHeight: (el as HTMLElement).style.height,
      scrollY: window.scrollY,
    };
  });
}

/** هندسهٔ مورد انتظارِ لایهٔ مشترک: bottom روی لبهٔ بالای کیبورد. */
function expectKeyboardAnchored(geo: DrawerGeometry) {
  const keyboardTop = geo.innerHeight - geo.kbVar;
  // `--kb` باید خودش از فرمول viewport بصری درآمده باشد.
  expect(geo.kbVar).toBeCloseTo(
    Math.max(0, geo.innerHeight - geo.vvHeight - geo.vvTop),
    0,
  );
  // لبهٔ پایین شیت دقیقاً روی لبهٔ بالای کیبورد/ناحیهٔ مرورگر است.
  expect(Math.abs(geo.bottom - keyboardTop)).toBeLessThanOrEqual(TOL);
  // شیت از فضای قابل‌مشاهده بلندتر نیست و از بالای آن بیرون نزده است.
  expect(geo.height).toBeLessThanOrEqual(geo.vvHeight + 1);
  expect(geo.height).toBeLessThanOrEqual(geo.innerHeight * 0.85 + 1);
  expect(geo.top).toBeGreaterThanOrEqual(geo.vvTop - TOL);
  // هیچ استایل اینلاین جاافتادهای از مدیریت‌کنندهٔ قدیمی vaul نمانده.
  expect(geo.inlineBottom).toBe('');
  expect(geo.inlineHeight).toBe('');
}

async function expectFocusedInputVisible(page: Page, selector: string) {
  const visible = await page.evaluate(sel => {
    const input = document.querySelector(sel);
    if (!input) return null;
    const rect = input.getBoundingClientRect();
    const vv = window.visualViewport;
    if (!vv) return null;
    const vvBottom = vv.offsetTop + vv.height;
    return {
      top: rect.top,
      bottom: rect.bottom,
      vvTop: vv.offsetTop,
      vvBottom,
    };
  }, selector);
  expect(visible, `${selector} پیدا نشد`).not.toBeNull();
  // فیلد فوکوس‌شده کاملاً داخل ناحیهٔ قابل‌مشاهده (بالای کیبورد) است.
  expect(visible!.top).toBeGreaterThanOrEqual(visible!.vvTop - TOL);
  expect(visible!.bottom).toBeLessThanOrEqual(visible!.vvBottom + TOL);
}

async function openBookingDrawer(page: Page) {
  await page.goto('/dashboard/appointments');
  await page
    .getByRole('button', { name: 'ثبت نوبت دستی' })
    .click();
  const drawer = page.locator('[data-slot="drawer-content"]');
  await expect(drawer).toBeVisible();
  await expect(
    page.getByRole('heading', { name: 'ثبت نوبت دستی' }),
  ).toBeVisible();
  return drawer;
}

test.describe('فرم ثبت نوبت دستی — کیبورد موبایل', () => {
  test('کیبوردِ باز: شیت روی کیبورد می‌نشیند و فیلد فوکوس‌شده دیده می‌شود', async ({
    page,
    context,
  }) => {
    await signIn(context, ['user', 'barber']);
    const drawer = await openBookingDrawer(page);
    await installKeyboardSim(page, 844);

    // حالت «مشتری جدید» تا فیلدهای نام و شماره نمایش داده شوند.
    await drawer.getByRole('button', { name: 'مشتری جدید' }).click();
    await expect(page.locator('#fullName')).toBeVisible();
    await expect(page.locator('#phone')).toBeVisible();

    // فوکوس روی نام + باز شدن کیبورد (دقیقاً سناریوی گزارش‌شده).
    await page.locator('#fullName').focus();
    await openKeyboard(page);

    const geo = await drawerGeometry(page);
    expectKeyboardAnchored(geo);
    await expectFocusedInputVisible(page, '#fullName');

    // جابه‌جایی بین فیلدها نباید شیت را جابه‌جا کند (پرش ممنوع).
    await page.locator('#phone').focus();
    await openKeyboard(page);
    const geoPhone = await drawerGeometry(page);
    expect(Math.abs(geoPhone.bottom - geo.bottom)).toBeLessThanOrEqual(1);
    expect(Math.abs(geoPhone.height - geo.height)).toBeLessThanOrEqual(1);
    await expectFocusedInputVisible(page, '#phone');

    // هر دو یادداشتِ گزارش‌شده («متنی برای خودم» / «متنی برای مشتری»).
    const barberNote = drawer.locator(
      'textarea[placeholder^="یادداشت برای خودم"]',
    );
    const customerNote = drawer.locator(
      'textarea[placeholder^="یادداشت برای مشتری"]',
    );
    await barberNote.scrollIntoViewIfNeeded();
    await barberNote.focus();
    await openKeyboard(page);
    expectKeyboardAnchored(await drawerGeometry(page));
    await expectFocusedInputVisible(
      page,
      'textarea[placeholder^="یادداشت برای خودم"]',
    );

    await customerNote.focus();
    await openKeyboard(page);
    expectKeyboardAnchored(await drawerGeometry(page));
    await expectFocusedInputVisible(
      page,
      'textarea[placeholder^="یادداشت برای مشتری"]',
    );
  });

  test('کیبوردِ بسته: هندسه به حالت اول برمی‌گردد و اسکرول جا نمی‌افتد', async ({
    page,
    context,
  }) => {
    await signIn(context, ['user', 'barber']);
    await openBookingDrawer(page);
    await installKeyboardSim(page, 844);

    // حالت «مشتری جدید» تا فیلد #fullName رندر شود.
    await page
      .locator('[data-slot="drawer-content"]')
      .getByRole('button', { name: 'مشتری جدید' })
      .click();
    await expect(page.locator('#fullName')).toBeVisible();
    await page.locator('#fullName').focus();
    await openKeyboard(page);
    const open = await drawerGeometry(page);
    expectKeyboardAnchored(open);

    await closeKeyboard(page);
    const closed = await drawerGeometry(page);
    expect(closed.kbVar).toBe(0);
    // بدون کیبورد: لبهٔ پایین شیت روی لبهٔ پنجره (bottom: 0).
    expect(Math.abs(closed.bottom - closed.innerHeight)).toBeLessThanOrEqual(TOL);
    expect(closed.top).toBeGreaterThanOrEqual(-TOL);
    expect(closed.height).toBeLessThanOrEqual(closed.innerHeight * 0.85 + 1);
    expect(closed.inlineBottom).toBe('');
    expect(closed.inlineHeight).toBe('');
    // اسکرول صفحه هنگام باز/بسته شدن کیبورد جا نیفتاده.
    expect(closed.scrollY).toBeCloseTo(open.scrollY, 0);
  });

  test('پَن شدن viewport (آفست بالا) هم شیت را بالای کیبورد نگه می‌دارد', async ({
    page,
    context,
  }) => {
    await signIn(context, ['user', 'barber']);
    await openBookingDrawer(page);
    await installKeyboardSim(page, 844);

    // حالت «مشتری جدید» تا فیلد #fullName رندر شود.
    await page
      .locator('[data-slot="drawer-content"]')
      .getByRole('button', { name: 'مشتری جدید' })
      .click();
    await expect(page.locator('#fullName')).toBeVisible();
    await page.locator('#fullName').focus();
    // iOS هنگام فوکوس ممکن است viewport بصری را پَن کند (offsetTop > 0)؛
    // راه‌حل قدیمی vaul این آفست را نادیده می‌گرفت و شیت بالاتر از حد لازم
    // می‌رفت. انتظار: bottom = offsetTop + ارتفاع viewport بصری.
    await openKeyboard(page, KB, 120);

    const geo = await drawerGeometry(page);
    expect(geo.vvTop).toBe(120);
    expectKeyboardAnchored(geo);
    expect(Math.abs(geo.bottom - (geo.vvTop + geo.vvHeight))).toBeLessThanOrEqual(
      TOL,
    );
    await expectFocusedInputVisible(page, '#fullName');
  });

  test('تکمیل و ثبت کامل نوبت (بدون Regression منطق ثبت)', async ({
    page,
    context,
  }) => {
    await signIn(context, ['user', 'barber']);
    await openBookingDrawer(page);
    await installKeyboardSim(page, 844);

    // مشتری جدید + اطلاعات فیلدها
    const drawer = page.locator('[data-slot="drawer-content"]');
    await drawer.getByRole('button', { name: 'مشتری جدید' }).click();
    await page.locator('#fullName').fill('علی رضایی');
    await page.locator('#phone').fill('09123456789');

    // در حین تایپ هم کیبورد باز باشد و هندسه درست بماند.
    await page.locator('#phone').focus();
    await openKeyboard(page);
    expectKeyboardAnchored(await drawerGeometry(page));

    // خدمت + تاریخ + ساعت
    await drawer.getByRole('button', { name: /کوتاهی مو/ }).click();
    await drawer.getByRole('button', { name: 'امروز' }).click();
    await drawer.getByRole('button', { name: '۰۹:۰۰' }).click();

    // ثبت با کیبوردِ باز — دکمهٔ فوتر نباید زیر کیبورد باشد.
    const submit = drawer.getByRole('button', { name: 'ثبت نوبت و ارسال' });
    await expect(submit).toBeEnabled();
    const footerGeo = await page.evaluate(() => {
      const btn = Array.from(
        document.querySelectorAll('[data-slot="drawer-content"] button'),
      ).find(b => b.textContent?.includes('ثبت نوبت و ارسال'));
      const vv = window.visualViewport;
      if (!btn || !vv) return null;
      const rect = btn.getBoundingClientRect();
      return { bottom: rect.bottom, vvBottom: vv.offsetTop + vv.height };
    });
    expect(footerGeo).not.toBeNull();
    expect(footerGeo!.bottom).toBeLessThanOrEqual(footerGeo!.vvBottom + TOL);

    await submit.click();

    // ثبت موفق: POST هر دو endpoint با بدنهٔ درست + بسته شدن شیت + toast.
    await expect(
      page.getByText('نوبت با موفقیت ثبت شد.'),
    ).toBeVisible();
    await expect(
      page.locator('[data-slot="drawer-content"]'),
    ).toBeHidden();

    const events = await (
      await fetch(`${api}/__test/events`)
    ).json() as { data: Array<{ path: string; phase: string; body?: Record<string, unknown> }> };
    const addCustomer = events.data.find(
      e => e.path === '/api/club/customers' && e.phase === 'body',
    );
    const createBooking = events.data.find(
      e => e.path === '/api/bookings/manual' && e.phase === 'body',
    );
    expect(addCustomer?.body).toMatchObject({
      fullName: 'علی رضایی',
      phone: '09123456789',
    });
    expect(createBooking?.body).toMatchObject({
      clubCustomerId: 'cust-new-1',
      serviceId: 'service-1',
      time: '09:00',
    });
    expect(createBooking?.body?.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});

test.describe('دیالوگ‌ها — کیبورد موبایل', () => {
  test('دیالوگ انتخاب شهر بعد از باز شدن کیبورد داخل viewport می‌ماند', async ({
    page,
    context,
  }) => {
    await signIn(context, ['user', 'barber']);
    await page.goto('/panel/explore');
    await page.getByRole('button', { name: 'انتخاب شهر' }).click();
    const dialog = page.getByRole('dialog', { name: 'انتخاب استان و شهر' });
    await expect(dialog).toBeVisible();
    await installKeyboardSim(page, 844);

    await page.getByPlaceholder('جستجوی استان یا شهر...').focus();
    await openKeyboard(page);

    const geo = await page.evaluate(() => {
      const el = document.querySelector('[data-slot="dialog-content"]');
      if (!el) throw new Error('dialog-content پیدا نشد');
      const rect = el.getBoundingClientRect();
      const vv = window.visualViewport;
      if (!vv) throw new Error('visualViewport در دسترس نیست');
      return {
        top: rect.top,
        bottom: rect.bottom,
        height: rect.height,
        innerHeight: window.innerHeight,
        vvHeight: vv.height,
        vvTop: vv.offsetTop,
        kbVar:
          Number.parseFloat(
            getComputedStyle(document.documentElement).getPropertyValue('--kb'),
          ) || 0,
        inlineBottom: (el as HTMLElement).style.bottom,
      };
    });

    expect(geo.kbVar).toBeCloseTo(KB, 0);
    // دیالوگ center/fit شدهٔ viewport بصری است: کاملاً داخل ناحیهٔ دید.
    expect(geo.top).toBeGreaterThanOrEqual(geo.vvTop - TOL);
    expect(geo.bottom).toBeLessThanOrEqual(geo.vvTop + geo.vvHeight + TOL);
    expect(geo.height).toBeLessThanOrEqual(geo.vvHeight + 1);
    // دیالوگ‌ها (radix) هرگز استایل اینلاین bottom نمی‌گیرند.
    expect(geo.inlineBottom).toBe('');

    // بستن کیبورد → دیالوگ سر جای خودش می‌ماند و فیلد دیده می‌شود.
    await closeKeyboard(page);
    await expect(dialog).toBeVisible();
    await expect(
      page.getByPlaceholder('جستجوی استان یا شهر...'),
    ).toBeVisible();
  });
});
