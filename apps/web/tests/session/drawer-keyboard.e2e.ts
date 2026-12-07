import {
  type BrowserContext,
  expect,
  type Page,
  test,
} from '@playwright/test';

/**
 * تست‌های جامع رفتار Drawer/Sheet/Dialog با کیبورد مجازی موبایل.
 *
 * باگ گزارش‌شده («Drawer با باز شدن کیبورد به‌هم می‌ریزد») سه ریشه داشت و
 * این فایل هر سه را به‌صورت رگرسیون نگه می‌دارد:
 *
 *  ۱. **ارتفاع‌گیری از سوءتفاهم viewport**: نوار آدرس، pinch-zoom و auto-zoom
 *     هم `visualViewport.height` را کم می‌کنند و راه‌حل قبلی همه را «کیبورد»
 *     حساب می‌کرد. الان فقط «فوکوس روی فیلد متنی + کوچک‌شدن واقعی» کیبورد
 *     است (`lib/viewport-geometry.ts`).
 *  ۲. **رقابت دو مسیر**: هوک `useKeyboardCloseFix` با `window.scrollTo` و
 *     تشخیص آستانهٔ مستقل خودش، با `useViewportVars` رقابت می‌کرد. حذف شد.
 *  ۳. **فضای خالی/کوتاه‌شدن ناحیهٔ اسکرول**: هر پدینگ یا max-height وابسته
 *     به ارتفاع کیبورد، ناحیهٔ اسکرول را کوتاه می‌کند و فیلدهای پایین را
 *     غیرقابل‌دسترس می‌سازد.
 *
 * محدودیت صریح: این تست‌ها در Chromium headless اجرا می‌شوند و کیبورد را با
 * تغییر `visualViewport` شبیه‌سازی می‌کنند؛ رفتار بومی WebKit (پن کردن
 * viewport، اندازهٔ واقعی کیبورد iOS) اینجا پوشش داده نمی‌شود.
 */

const api = 'http://127.0.0.1:43101';
const cookieBase =
  process.env.SESSION_E2E_CROSS_HOST === '1'
    ? 'http://api.monshim.test:43101'
    : 'http://127.0.0.1:43100';

const VIEWPORT = { width: 390, height: 844 };
/** ارتفاع شبیه‌سازی‌شدهٔ کیبورد (px). */
const KB = 300;
/** تحمل مقایسهٔ هندسه (px). */
const TOL = 2;

test.use({ viewport: VIEWPORT });

async function signIn(context: BrowserContext, roles: string[] = ['user', 'barber']) {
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
 * شبیه‌سازی کیبورد: `visualViewport.height` و `offsetTop` را override می‌کند
 * و `resize` را fire می‌کند — دقیقاً همان سیگنال‌هایی که مرورگر می‌دهد.
 */
async function installViewportSim(page: Page, base: number) {
  await page.evaluate(baseHeight => {
    const vv = window.visualViewport;
    if (!vv) throw new Error('visualViewport در دسترس نیست');

    const state = { base: baseHeight, height: baseHeight, top: 0, scale: 1 };
    Object.defineProperty(vv, 'height', {
      configurable: true,
      get: () => state.height,
    });
    Object.defineProperty(vv, 'offsetTop', {
      configurable: true,
      get: () => state.top,
    });
    Object.defineProperty(vv, 'scale', {
      configurable: true,
      get: () => state.scale,
    });

    const w = window as unknown as {
      __viewport: (next: {
        height?: number;
        top?: number;
        scale?: number;
      }) => void;
    };
    w.__viewport = next => {
      if (next.height !== undefined) state.height = next.height;
      if (next.top !== undefined) state.top = next.top;
      if (next.scale !== undefined) state.scale = next.scale;
      vv.dispatchEvent(new Event('resize'));
      vv.dispatchEvent(new Event('scroll'));
    };
  }, base);
}

async function setViewport(
  page: Page,
  next: { height?: number; top?: number; scale?: number },
) {
  await page.evaluate(patch => {
    (window as unknown as { __viewport: (n: typeof patch) => void }).__viewport(
      patch,
    );
  }, next);
  await settle(page);
}

async function settle(page: Page) {
  await page.evaluate(
    () =>
      new Promise<void>(resolve => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      }),
  );
  // گذارهای CSS (فلش/انیمیشن vaul) تا پایان.
  await page.waitForTimeout(220);
}

/**
 * صبر تا پایان گذار vaul: هنگام باز شدن شیت، vaul انیمیشن `slideFromBottom`
 * (~۵۰۰ms) دارد و مقایسهٔ بالای شیت پیش از پایان آن گمراه‌کننده است.
 */
async function settleTransition(page: Page) {
  await page.waitForFunction(() => {
    const el = document.querySelector('[data-slot="drawer-content"]');
    if (!el) return true;
    for (const anim of el.getAnimations()) {
      if (anim.playState === 'running') return false;
    }
    return true;
  }, undefined, { timeout: 5000 });
  await settle(page);
}

async function openKeyboard(page: Page, top = 0) {
  await setViewport(page, { height: VIEWPORT.height - KB, top });
}

async function closeKeyboard(page: Page) {
  await setViewport(page, { height: VIEWPORT.height, top: 0 });
}

type Geometry = {
  top: number;
  bottom: number;
  height: number;
  innerHeight: number;
  vvHeight: number;
  vvTop: number;
  kb: number;
  vvh: number;
  /** فاصلهٔ محاسبه‌شده توسط اپ (منطقهٔ مرده/zoom اعمال‌شده) — همان `--kb`. */
  inset: number;
  /** ارتفاع کادر چیدمان (آنچه `bottom: 0` به آن می‌چسبد). */
  layoutHeight: number;
  inlineBottom: string;
  inlineHeight: string;
  paddingBottom: number;
};

async function drawerGeometry(page: Page): Promise<Geometry> {
  return page.evaluate(() => {
    const el = document.querySelector('[data-slot="drawer-content"]');
    if (!el) throw new Error('drawer-content پیدا نشد');
    const rect = el.getBoundingClientRect();
    const vv = window.visualViewport;
    if (!vv) throw new Error('visualViewport در دسترس نیست');
    const root = getComputedStyle(document.documentElement);
    const readVar = (name: string) =>
      Number.parseFloat(root.getPropertyValue(name)) || 0;
    return {
      top: rect.top,
      bottom: rect.bottom,
      height: rect.height,
      innerHeight: window.innerHeight,
      vvHeight: vv.height,
      vvTop: vv.offsetTop,
      kb: readVar('--kb'),
      vvh: readVar('--vvh'),
      layoutHeight: document.documentElement.clientHeight,
      inset: Math.max(
        0,
        Math.round(
          window.innerHeight - (vv.offsetTop + vv.height * (vv.scale || 1)),
        ),
      ),
      inlineBottom: (el as HTMLElement).style.bottom,
      inlineHeight: (el as HTMLElement).style.height,
      paddingBottom: Number.parseFloat(getComputedStyle(el).paddingBottom) || 0,
    };
  });
}

async function scrollerBox(page: Page) {
  return page.evaluate(() => {
    const el = document.querySelector('[data-slot="drawer-body"]');
    if (!el) throw new Error('drawer-body پیدا نشد');
    const rect = el.getBoundingClientRect();
    const vv = window.visualViewport;
    if (!vv) throw new Error('visualViewport در دسترس نیست');
    return {
      top: rect.top,
      bottom: rect.bottom,
      height: rect.height,
      clientHeight: (el as HTMLElement).clientHeight,
      scrollHeight: (el as HTMLElement).scrollHeight,
      paddingBottom: Number.parseFloat(getComputedStyle(el).paddingBottom) || 0,
      visibleBottom: Math.min(
        window.innerHeight,
        vv.offsetTop + vv.height,
      ),
    };
  });
}

/** هندسهٔ مورد انتظار: لبهٔ پایین شیت روی لبهٔ بالای کیبورد، ارتفاع داخل دید. */
async function expectKeyboardAnchored(page: Page) {
  const geo = await drawerGeometry(page);
  const keyboardTop = geo.innerHeight - geo.kb;

  expect(geo.kb, '--kb باید با ارتفاع شبیه‌سازی‌شده برابر باشد').toBeCloseTo(
    KB,
    0,
  );
  expect(Math.abs(geo.bottom - keyboardTop)).toBeLessThanOrEqual(TOL);
  expect(geo.height).toBeLessThanOrEqual(geo.vvHeight + 1);
  expect(geo.top).toBeGreaterThanOrEqual(geo.vvTop - TOL);
  // هیچ استایل اینلاینِ جاافتاده‌ای از مدیریت قبلی vaul نمانده.
  expect(geo.inlineBottom).toBe('');
  expect(geo.inlineHeight).toBe('');
  // هیچ پدینگ/فضای خالی به اندازهٔ کیبورد رزرو نشده.
  expect(geo.paddingBottom).toBe(0);

  const scroller = await scrollerBox(page);
  expect(scroller.bottom).toBeLessThanOrEqual(geo.bottom + TOL);
  expect(scroller.paddingBottom).toBeLessThanOrEqual(TOL);
  // ناحیهٔ اسکرول باید واقعاً «باقی فضای دید» باشد، نه یک نوار باریک.
  expect(scroller.clientHeight).toBeGreaterThan(geo.height - 120);

  return { geo, scroller };
}

async function expectFieldVisible(page: Page, selector: string) {
  const box = await page.evaluate(sel => {
    const input = document.querySelector(sel);
    const vv = window.visualViewport;
    if (!input || !vv) return null;
    const rect = input.getBoundingClientRect();
    return {
      top: rect.top,
      bottom: rect.bottom,
      vvTop: vv.offsetTop,
      vvBottom: Math.min(window.innerHeight, vv.offsetTop + vv.height),
    };
  }, selector);

  expect(box, `${selector} پیدا نشد`).not.toBeNull();
  expect(box!.top).toBeGreaterThanOrEqual(box!.vvTop - TOL);
  expect(box!.bottom).toBeLessThanOrEqual(box!.vvBottom + TOL);
}

async function openBookingDrawer(page: Page) {
  await page.goto('/dashboard/appointments');
  await page.getByRole('button', { name: 'ثبت نوبت دستی' }).click();
  const drawer = page.locator('[data-slot="drawer-content"]');
  await expect(drawer).toBeVisible();
  // حالت «مشتری جدید» تا فیلدهای متنی پایین‌تر رندر شوند.
  await drawer.getByRole('button', { name: 'مشتری جدید' }).click();
  await expect(page.locator('#fullName')).toBeVisible();
  return drawer;
}

test.describe('Drawer و کیبورد مجازی — سناریوهای اصلی', () => {
  test('۱ و ۲: بدون کیبورد در پایین صفحه است؛ با کیبورد روی کیبورد می‌نشیند', async ({
    page,
    context,
  }) => {
    await signIn(context);
    await openBookingDrawer(page);
    await installViewportSim(page, VIEWPORT.height);

    // ۱) بدون کیبورد.
    const idle = await drawerGeometry(page);
    expect(idle.kb).toBe(0);
    expect(Math.abs(idle.bottom - idle.innerHeight)).toBeLessThanOrEqual(TOL);
    expect(idle.height).toBeLessThanOrEqual(
      Math.round(idle.innerHeight * 0.85) + 1,
    );

    // ۲) فوکوس روی فیلد بالای شیت + باز شدن کیبورد.
    await page.locator('#fullName').focus();
    await openKeyboard(page);
    await expectKeyboardAnchored(page);
    await expectFieldVisible(page, '#fullName');
  });

  test('۳ و ۴: فیلد میانی و پایینی — بدون پرش و داخل دید', async ({
    page,
    context,
  }) => {
    await signIn(context);
    const drawer = await openBookingDrawer(page);
    await installViewportSim(page, VIEWPORT.height);

    await page.locator('#phone').focus();
    await openKeyboard(page);
    const afterPhone = await expectKeyboardAnchored(page);
    await expectFieldVisible(page, '#phone');

    // فیلد پایینی: باید اسکرول شود ولی هندسهٔ شیت ثابت بماند.
    const note = drawer.locator('textarea[placeholder^="یادداشت برای خودم"]');
    await note.scrollIntoViewIfNeeded();
    await note.focus();
    await settle(page);
    const afterNote = await expectKeyboardAnchored(page);
    await expectFieldVisible(page, 'textarea[placeholder^="یادداشت برای خودم"]');

    expect(
      Math.abs(afterNote.geo.bottom - afterPhone.geo.bottom),
      'جابه‌جایی بین فیلدها نباید شیت را جابه‌جا کند',
    ).toBeLessThanOrEqual(1);
    expect(
      Math.abs(afterNote.geo.height - afterPhone.geo.height),
    ).toBeLessThanOrEqual(1);
  });

  test('۵: تایپ متن طولانی در Input شیت را جابه‌جا نمی‌کند', async ({
    page,
    context,
  }) => {
    await signIn(context);
    await openBookingDrawer(page);
    await installViewportSim(page, VIEWPORT.height);

    await page.locator('#fullName').focus();
    await openKeyboard(page);
    const before = await drawerGeometry(page);

    await page
      .locator('#fullName')
      .fill('نام بسیار طولانی برای آزمون رفتار فیلد با متن زیاد');
    await settle(page);

    const after = await drawerGeometry(page);
    expect(Math.abs(after.bottom - before.bottom)).toBeLessThanOrEqual(1);
    expect(Math.abs(after.height - before.height)).toBeLessThanOrEqual(1);
    await expectFieldVisible(page, '#fullName');
  });

  test('۶: تایپ طولانی در Textarea — ارتفاع رشد می‌کند ولی شیت و فیلد سالم می‌مانند', async ({
    page,
    context,
  }) => {
    await signIn(context);
    const drawer = await openBookingDrawer(page);
    await installViewportSim(page, VIEWPORT.height);
    await openKeyboard(page);

    const selector = 'textarea[placeholder^="یادداشت برای خودم"]';
    const note = drawer.locator(selector);
    await note.scrollIntoViewIfNeeded();
    await note.focus();
    await settle(page);

    const before = await drawerGeometry(page);
    await note.fill('خط آزمایشی برای بزرگ شدن ارتفاع متن‌نویسی\n'.repeat(14));
    await settle(page);

    const after = await drawerGeometry(page);
    expect(Math.abs(after.bottom - before.bottom)).toBeLessThanOrEqual(1);
    expect(Math.abs(after.height - before.height)).toBeLessThanOrEqual(1);

    // فیلد بزرگ‌شده نباید از بالای ناحیهٔ دید بیرون بزند (سقف 50dvh)…
    const box = await note.evaluate(el => {
      const rect = el.getBoundingClientRect();
      const vv = window.visualViewport!;
      return {
        top: rect.top,
        bottom: rect.bottom,
        vvTop: vv.offsetTop,
        vvBottom: Math.min(window.innerHeight, vv.offsetTop + vv.height),
        h: rect.height,
      };
    });
    expect(box.top).toBeGreaterThanOrEqual(box.vvTop - TOL);
    expect(box.bottom).toBeLessThanOrEqual(box.vvBottom + TOL);
    // …و نباید تمام ارتفاع دید را بگیرد (متن بیشتر، خودش اسکرول می‌شود).
    expect(box.h).toBeLessThanOrEqual(Math.round(VIEWPORT.height * 0.5) + TOL);
  });

  test('۷ و ۸: اسکرول داخل شیت با کیبورد باز و رسیدن به فیلدهای پایین', async ({
    page,
    context,
  }) => {
    await signIn(context);
    await openBookingDrawer(page);
    await installViewportSim(page, VIEWPORT.height);
    await openKeyboard(page);

    // ناحیهٔ اسکرولِ واقعی ممکن است خود `DrawerBody` یا یک کانتینر فرزند
    // (مثلاً بدنهٔ فرم ثبت نوبت دستی) باشد؛ همان چیزی را می‌سنجیم که
    // واقعاً اسکرول می‌شود، نه صرفاً `data-slot` را.
    const scrolled = await page.evaluate(() => {
      const root = document.querySelector('[data-slot="drawer-content"]');
      if (!root) throw new Error('no drawer');
      const scroller = Array.from(root.querySelectorAll('*')).find(el => {
        const style = getComputedStyle(el);
        return (
          /(auto|scroll)/.test(style.overflowY) &&
          el.scrollHeight > el.clientHeight + 2 &&
          el.clientHeight > 80
        );
      }) as HTMLElement | undefined;
      if (!scroller) throw new Error('هیچ ناحیهٔ اسکرولی پیدا نشد');
      scroller.scrollTop = 240;
      return {
        scrollTop: scroller.scrollTop,
        clientHeight: scroller.clientHeight,
        scrollHeight: scroller.scrollHeight,
      };
    });
    await settle(page);

    // شیت نباید جابه‌جا شود و اسکرول داخلی باید کار کند.
    await expectKeyboardAnchored(page);
    expect(scrolled.scrollHeight).toBeGreaterThan(scrolled.clientHeight);
    expect(scrolled.scrollTop).toBeGreaterThan(0);

    // صفحهٔ پشت شیت نباید اسکرول شده باشد (body scroll lock).
    expect(await page.evaluate(() => Math.round(window.scrollY))).toBe(0);
  });

  test('۹ و ۱۰: بستن/بازکردن چندبارهٔ کیبورد — بدون فضای خالی و بدون پرش', async ({
    page,
    context,
  }) => {
    await signIn(context);
    await openBookingDrawer(page);
    await installViewportSim(page, VIEWPORT.height);

    const idle = await drawerGeometry(page);
    await page.locator('#fullName').focus();

    for (let i = 0; i < 4; i += 1) {
      await openKeyboard(page);
      await expectKeyboardAnchored(page);
      await closeKeyboard(page);

      const closed = await drawerGeometry(page);
      expect(closed.kb).toBe(0);
      expect(Math.abs(closed.bottom - closed.innerHeight)).toBeLessThanOrEqual(
        TOL,
      );
      expect(Math.abs(closed.height - idle.height)).toBeLessThanOrEqual(TOL);
      expect(closed.paddingBottom).toBe(0);
      expect(await page.evaluate(() => Math.round(window.scrollY))).toBe(0);
    }
  });

  test('۱۱: باز کردن Drawer وقتی کیبورد از قبل باز است', async ({
    page,
    context,
  }) => {
    await signIn(context, ['user', 'barber']);
    await page.goto('/dashboard/appointments');
    await installViewportSim(page, VIEWPORT.height);
    // کیبورد «از قبل» باز است (مثلاً کاربر در فیلد جستجو بوده).
    await openKeyboard(page);
    await page.evaluate(() => {
      document.body.setAttribute('tabindex', '-1');
      (document.body as HTMLElement).focus();
    });

    await page.getByRole('button', { name: 'ثبت نوبت دستی' }).click();
    const drawer = page.locator('[data-slot="drawer-content"]');
    await expect(drawer).toBeVisible();
    await settleTransition(page);

    const geo = await drawerGeometry(page);
    // شیت هرگز پایین‌تر از لبهٔ بالای کیبورد نیست.
    expect(geo.bottom).toBeLessThanOrEqual(geo.innerHeight - geo.kb + TOL);
    expect(geo.top).toBeGreaterThanOrEqual(-TOL);
    // و هیچ فضای خالیِ کیبورد در حالی که فوکوس داخل شیت نیست.
    expect(geo.paddingBottom).toBe(0);
  });

  test('۱۲: بستن Drawer وقتی کیبورد باز است — صفحه به حالت طبیعی برمی‌گردد', async ({
    page,
    context,
  }) => {
    await signIn(context);
    await openBookingDrawer(page);
    await installViewportSim(page, VIEWPORT.height);
    await page.locator('#fullName').focus();
    await openKeyboard(page);
    await expectKeyboardAnchored(page);

    await page.keyboard.press('Escape');
    await expect(page.locator('[data-slot="drawer-content"]')).toBeHidden();

    await closeKeyboard(page);
    await settle(page);

    const state = await page.evaluate(() => ({
      scrollY: Math.round(window.scrollY),
      bodyStyle: document.body.getAttribute('style') ?? '',
      kb: getComputedStyle(document.documentElement)
        .getPropertyValue('--kb')
        .trim(),
      vvTop: getComputedStyle(document.documentElement)
        .getPropertyValue('--vv-top')
        .trim(),
      inlineOverflow: document.body.style.overflow,
    }));
    expect(state.scrollY).toBe(0);
    expect(state.kb).toBe('0px');
    expect(state.vvTop).toBe('0px');
    // Radix بعد از بستن شیت قفل اسکرول را برمی‌دارد.
    expect(state.inlineOverflow).toBe('');
  });

  test('۱۳: باز کردن Drawer دیگری پس از بسته شدن قبلی', async ({
    page,
    context,
  }) => {
    await signIn(context, ['user', 'barber']);
    await page.goto('/dashboard/appointments');
    await installViewportSim(page, VIEWPORT.height);

    // اول: ثبت نوبت دستی.
    await page.getByRole('button', { name: 'ثبت نوبت دستی' }).click();
    await expect(page.locator('[data-slot="drawer-content"]')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('[data-slot="drawer-content"]')).toBeHidden();

    // سپس: منوی «بیشتر» (Drawer کوتاه و بدون فیلد).
    await page.getByRole('button', { name: 'بیشتر' }).click();
    const drawer = page.locator('[data-slot="drawer-content"]');
    await expect(drawer).toBeVisible();
    await settleTransition(page);

    const geo = await drawerGeometry(page);
    expect(geo.kb).toBe(0);
    expect(Math.abs(geo.bottom - geo.innerHeight)).toBeLessThanOrEqual(TOL);
    expect(geo.inlineBottom).toBe('');
    expect(geo.inlineHeight).toBe('');

    // و آینِ دیالوگ/شیت بعدی هم از همان متغیرها تغذیه می‌کند.
    await page.keyboard.press('Escape');
    await expect(drawer).toBeHidden();
  });

  test('۱۴: Drawerهای بلندتر از صفحه — سر و بدنه و فوتر داخل کادر می‌مانند', async ({
    page,
    context,
  }) => {
    await signIn(context);
    const drawer = await openBookingDrawer(page);
    await installViewportSim(page, VIEWPORT.height);
    await page.locator('#fullName').focus();
    await openKeyboard(page);

    const parts = await page.evaluate(() => {
      const sheet = document.querySelector('[data-slot="drawer-content"]');
      const body = document.querySelector('[data-slot="drawer-body"]');
      if (!sheet || !body) throw new Error('missing');
      const s = sheet.getBoundingClientRect();
      const b = body.getBoundingClientRect();
      const first = sheet.querySelector('[data-slot="drawer-header"]');
      const footerButton = Array.from(
        sheet.querySelectorAll('[data-slot="drawer-body"] button'),
      ).find(btn => btn.textContent?.includes('ثبت نوبت و ارسال'));
      const r = (el: Element | null | undefined) =>
        el ? el.getBoundingClientRect() : null;
      const h = r(first);
      const f = r(footerButton);
      return {
        sheet: { top: s.top, bottom: s.bottom },
        body: { top: b.top, bottom: b.bottom },
        header: h ? { top: h.top, bottom: h.bottom } : null,
        submit: f ? { top: f.top, bottom: f.bottom } : null,
      };
    });

    // `DrawerHeader` در این پروژه اولین فرزندِ ناحیهٔ اسکرول است (نه یک
    // کادر ثابت بیرونی)، پس با اسکرول می‌تواند بالا برود؛ آنچه باید داخل
    // کادر بماند، خودِ شیت و دکمهٔ فوتر است.
    expect(parts.header).not.toBeNull();
    // دکمهٔ ثبت (فوتر) داخل کادر و بالای کیبورد است.
    expect(parts.submit).not.toBeNull();
    expect(parts.submit!.bottom).toBeLessThanOrEqual(parts.sheet.bottom + TOL);
    expect(parts.submit!.top).toBeGreaterThanOrEqual(parts.sheet.top);

    // و اسکرول شیت مستقل است، نه صفحه.
    const scroller = drawer.locator('[data-slot="drawer-body"]');
    await expect(scroller).toHaveJSProperty('scrollTop', 0);
  });

  test('۱۵: Landscape — شیت کوتاه‌تر از کیبورد هم با حفظ min-height درست می‌ماند', async ({
    page,
    context,
  }) => {
    await signIn(context);
    await page.setViewportSize({ width: 844, height: 390 });
    await openBookingDrawer(page);
    await installViewportSim(page, 390);

    const landscapeKb = 160;
    await page.locator('#fullName').focus();
    await setViewport(page, { height: 390 - landscapeKb });

    const geo = await drawerGeometry(page);
    expect(geo.kb).toBe(landscapeKb);
    expect(
      Math.abs(geo.bottom - (geo.innerHeight - geo.kb)),
    ).toBeLessThanOrEqual(TOL);
    expect(geo.top).toBeGreaterThanOrEqual(-TOL);
    expect(geo.height).toBeLessThanOrEqual(390 - landscapeKb + 1);

    // با فضای دید کوچک، حداقل ارتفاع مفید برای دیدن/تایپ فیلد باقی می‌ماند.
    const scroller = await scrollerBox(page);
    expect(scroller.clientHeight).toBeGreaterThan(40);
  });
});

test.describe('تشخیص درست کیبورد — موارد خطای قبلی', () => {
  test('نوار آدرس مرورگر (بدون فوکوس) کیبورد حساب نمی‌شود', async ({
    page,
    context,
  }) => {
    await signIn(context);
    await openBookingDrawer(page);
    await installViewportSim(page, VIEWPORT.height);

    // فوکوس داخل شیت نیست؛ نوار آدرس/ابزار می‌تواند ارتفاع را کم کند.
    for (const shrink of [40, 80, 110]) {
      await setViewport(page, { height: VIEWPORT.height - shrink });
      const geo = await drawerGeometry(page);

      // نوار آدرس «کیبورد» نیست: نه آفست، نه پدینگ، نه فضای خالی.
      // (این همان چیزی است که در راه‌حل‌های قبلی باعث پرش شیت در هر اسکرول
      // می‌شد.)
      expect(geo.kb, `shrink=${shrink}`).toBe(0);
      expect(geo.paddingBottom).toBe(0);

      // و شیت همچنان پایین‌ترین لبه است — نه بالاتر، نه پایین‌تر از دید.
      expect(geo.bottom).toBeLessThanOrEqual(geo.innerHeight + TOL);
      expect(geo.height).toBeLessThanOrEqual(geo.innerHeight + TOL);
    }

    await closeKeyboard(page);
    const closed = await drawerGeometry(page);
    expect(closed.kb).toBe(0);
    expect(Math.abs(closed.bottom - closed.innerHeight)).toBeLessThanOrEqual(
      TOL,
    );
  });

  test('pinch-zoom و auto-zoom شیت را نیمه نمی‌کنند', async ({
    page,
    context,
  }) => {
    await signIn(context);
    await openBookingDrawer(page);
    await installViewportSim(page, VIEWPORT.height);
    await page.locator('#fullName').focus();

    // pinch-zoom 2x: height نصف می‌شود (422) ولی فضای CSS همان 844 است.
    await setViewport(page, { height: VIEWPORT.height / 2, scale: 2 });
    let geo = await drawerGeometry(page);
    expect(geo.kb).toBe(0);
    // سقف overlay-fit نزدیک ارتفاع پنجره است، نه نصف آن.
    expect(geo.height).toBeGreaterThan(VIEWPORT.height * 0.8);

    // auto-zoom 1.3x (فونت کوچک) همان مشکل را داشت.
    await setViewport(page, { height: Math.round(VIEWPORT.height / 1.3), scale: 1.3 });
    geo = await drawerGeometry(page);
    expect(geo.kb).toBe(0);
    expect(geo.height).toBeGreaterThan(VIEWPORT.height * 0.8);
  });

  test('اندروید resizes-content: هیچ فضای خالی/کیبورد دوبلی ساخته نمی‌شود', async ({
  page,
  context,
}) => {
  await signIn(context);
  await page.goto('/dashboard/appointments');
  await page.getByRole('button', { name: 'ثبت نوبت دستی' }).click();
  const drawer = page.locator('[data-slot="drawer-content"]');
  await expect(drawer).toBeVisible();
  await drawer.getByRole('button', { name: 'مشتری جدید' }).click();
  await expect(page.locator('#fullName')).toBeVisible();
  await installViewportSim(page, VIEWPORT.height);
  await page.locator('#fullName').focus();
  await settleTransition(page);

  // شبیه‌سازی Chrome اندروید با `interactive-widget=resizes-content`:
  // layout viewport و viewport بصری **هر دو** کوچک می‌شوند (۸۴۴ → ۵۴۴).
  await page.evaluate(() => {
    const w = window as unknown as {
      __androidHeight: number;
    };
    w.__androidHeight = 544;
    Object.defineProperty(window, 'innerHeight', {
      configurable: true,
      get: () => w.__androidHeight,
    });
    (window as unknown as { __viewport: (n: object) => void }).__viewport({
      height: 544,
    });
    window.dispatchEvent(new Event('resize'));
  });
  await settle(page);

  const geo = await drawerGeometry(page);
  // قرارداد در حالت `resizes-content`: مرورگر خودش کادر چیدمان را کوچک
  // می‌کند، پس اپ **نباید** دوباره جبران کند. مقدار `--kb` باید صفر بماند
  // (همان «کیبورد دوبلی» که راه‌حل‌های قبلی می‌ساختند).
  expect(geo.inset).toBe(0);
  expect(geo.kb).toBe(0);
  // ارتفاعِ در دسترس هم با ناحیهٔ دید هم‌اندازه است، نه با پنجرهٔ قدیمی.
  expect(geo.vvh).toBe(544);
  expect(geo.height).toBeLessThanOrEqual(544 + 1);
  // هیچ آفست/پدینگ/فضای خالی رزروشده‌ای در بدنه نیست.
  expect(geo.paddingBottom).toBe(0);

  // محدودیت شبیه‌سازی: JS نمی‌تواند کادر چیدمان واقعی را کوچک کند، بنابراین
  // لبهٔ پایین شیت هنوز روی ۸۴۴ است. چیزی که *می‌توانیم* اثبات کنیم این است
  // که اپ هیچ آفست دوبلی اضافه نکرده و شیت از پنجره بیرون نزده.
  expect(geo.bottom).toBeLessThanOrEqual(geo.layoutHeight + TOL);

  // در این حالت «فیلد بالای کیبورد» کار مرورگر است (او کادر چیدمان را
  // کوچک می‌کند)، نه اسکریپت ما. چون شبیه‌سازی نمی‌تواند کادر چیدمان را
  // واقعاً کوچک کند، اینجا نمی‌توانیم assert کنیم فیلد زیر ۵۴۴ است — این
  // محدودیت ابزار است، نه باگ اپ. *وظیفهٔ اپ* (و چیزی که اینجا
  // تأیید شد) این است که هیچ آفست دوبلی اضافه نکند و شیت از پنجره بیرون نزند.
  expect(geo.vvh).toBe(544);
  });
});

test.describe('Sheet و Dialog هم همین لایهٔ مشترک را دارند', () => {
  test('دیالوگ (city picker) با کیبورد داخل دید می‌ماند', async ({
    page,
    context,
  }) => {
    await signIn(context);
    await page.goto('/panel/explore');
    await page.getByRole('button', { name: 'انتخاب شهر' }).click();
    await expect(
      page.getByRole('dialog', { name: 'انتخاب استان و شهر' }),
    ).toBeVisible();
    await installViewportSim(page, VIEWPORT.height);
    await page.getByPlaceholder('جستجوی استان یا شهر...').focus();
    await openKeyboard(page);

    const geo = await page.evaluate(() => {
      const el = document.querySelector('[data-slot="dialog-content"]');
      const input = document.querySelector(
        'input[placeholder="جستجوی استان یا شهر..."]',
      );
      if (!el || !input) throw new Error('dialog/input پیدا نشد');
      const r = el.getBoundingClientRect();
      const i = input.getBoundingClientRect();
      const vv = window.visualViewport!;
      return {
        top: r.top,
        bottom: r.bottom,
        height: r.height,
        inputTop: i.top,
        inputBottom: i.bottom,
        vvTop: vv.offsetTop,
        vvBottom: vv.offsetTop + vv.height,
      };
    });
    expect(geo.top).toBeGreaterThanOrEqual(geo.vvTop - TOL);
    expect(geo.bottom).toBeLessThanOrEqual(geo.vvBottom + TOL);
    expect(geo.height).toBeLessThanOrEqual(geo.vvBottom - geo.vvTop + 1);
    // فیلد جستجو (بالای دیالوگ) هم باید کامل دیده شود.
    expect(geo.inputBottom).toBeLessThanOrEqual(geo.vvBottom + TOL);

    // بستن دیالوگ با کیبورد باز (Escape) باید صفحه را به حالت طبیعی برگرداند.
    await page.keyboard.press('Escape');
    await closeKeyboard(page);
    await settle(page);
    await expect(
      page.getByPlaceholder('جستجوی استان و شهر...'),
    ).toBeHidden();
    expect(await page.evaluate(() => Math.round(window.scrollY))).toBe(0);
  });

  test('Drawer «بیشتر» (بدون فیلد) تیرگی و انیمیشن خودش را حفظ می‌کند', async ({
    page,
    context,
  }) => {
    await signIn(context);
    await page.goto('/dashboard/appointments');
    await page.getByRole('button', { name: 'بیشتر' }).click();
    const drawer = page.locator('[data-slot="drawer-content"]');
    await expect(drawer).toBeVisible();
    await expect(page.getByRole('dialog', { name: 'بیشتر' })).toBeVisible();

    // بستن با کلیک روی Backdrop (رفتار قبلی حفظ شود).
    await page.mouse.click(VIEWPORT.width / 2, 40);
    await expect(drawer).toBeHidden();
  });
});

/**
 * ماتریس دستگاه: همان قرارداد باید روی گوشی کوچک، گوشی بزرگ و تبلت هم
 * برقرار باشد. عرض‌ها تقریباً معادل ۳۶۰×۶۴۰ (اندروید کوچک)، ۴۳۰×۹۳۲
 * (iPhone Pro Max) و ۷۶۸×۱۰۲۴ (iPad) انتخاب شده‌اند.
 *
 * نکته: اینجا فقط «هندسهٔ شیت» بررسی می‌شود، نه رفتار بومی WebKit؛ پس این
 * تست جای تست دستی روی دستگاه واقعی را نمی‌گیرد.
 */
for (const device of [
  { name: 'گوشی کوچک', width: 360, height: 640 },
  { name: 'گوشی بزرگ', width: 430, height: 932 },
  { name: 'تبلت', width: 768, height: 1024 },
]) {
  test.describe(`ماتریس دستگاه — ${device.name}`, () => {
    test('کیبورد شیت را روی لبهٔ پایین دید می‌نشاند و فیلد قابل‌دسترس است', async ({
      page,
      context,
    }) => {
      await page.setViewportSize({ width: device.width, height: device.height });
      await signIn(context);
      await page.goto('/dashboard/appointments');
      await page.getByRole('button', { name: 'ثبت نوبت دستی' }).click();
      const drawer = page.locator('[data-slot="drawer-content"]');
      await expect(drawer).toBeVisible();
      await drawer.getByRole('button', { name: 'مشتری جدید' }).click();
      await settleTransition(page);

      // بدون کیبورد: شیت کامل پایین، بدون آفست.
      const closed = await drawerGeometry(page);
      expect(closed.kb).toBe(0);
      expect(Math.abs(closed.bottom - device.height)).toBeLessThanOrEqual(TOL);

      // کیبورد ≈ ۳۸٪ ارتفاع صفحه (نسبت واقعی کیبوردهای موبایل).
      const kbHeight = Math.round(device.height * 0.38);
      await installViewportSim(page, device.height);
      await page.locator('#fullName').focus();
      await setViewport(page, { height: device.height - kbHeight });
      await settleTransition(page);

      const open = await drawerGeometry(page);
      expect(open.kb).toBe(kbHeight);
      expect(open.bottom).toBeLessThanOrEqual(
        device.height - kbHeight + TOL,
      );
      // شیت هرگز بلندتر از فضای دید باقی‌مانده نیست.
      expect(open.height).toBeLessThanOrEqual(device.height - kbHeight + TOL);
      // فیلد فوکوس‌شده داخل ناحیهٔ دید است.
      await expectFieldVisible(page, '#fullName');
      // و هیچ پدینگ/فضای خالیِ رزروشده‌ای نیست.
      expect(open.paddingBottom).toBe(0);

      // بستن کیبورد → بازگشت کامل به ارتفاع اولیه.
      // ⚠️ اینجا عمداً `closeKeyboard()` سراسری استفاده نمی‌شود: آن تابع با
      // ثابتِ `VIEWPORT.height` (۸۴۴) برمی‌گردد، اما این تست ارتفاع دستگاه
      // خودش را دارد؛ استفاده از آن یک «کیبورد جعلی» ۸۸/۱۸۰px می‌ساخت.
      await setViewport(page, { height: device.height, top: 0 });
      await settleTransition(page);
      const restored = await drawerGeometry(page);
      expect(restored.kb).toBe(0);
      expect(Math.abs(restored.bottom - device.height)).toBeLessThanOrEqual(TOL);
      expect(Math.abs(restored.height - closed.height)).toBeLessThanOrEqual(TOL);
    });
  });
}
