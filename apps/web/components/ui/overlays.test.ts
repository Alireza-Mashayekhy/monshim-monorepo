import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';

/**
 * تست‌های قراردادِ لایهٔ مشترک Overlay ها (Drawer / Sheet / Dialog /
 * AlertDialog) برای موبایل.
 *
 * ریشهٔ باگی که این تست‌ها نگه می‌دارند: مدیریت کیبورد موبایل باید **فقط**
 * از طریق متغیرهای CSS روی `<html>` (`--vvh` / `--vv-top` / `--kb` که
 * `useViewportVars` می‌نویسد) انجام شود:
 *
 *   • لبهٔ پایین شیت‌های پایینی = `var(--kb)` (بالای کیبورد)؛
 *   • لبهٔ بالای شیت‌های بالایی = `var(--vv-top)` (زیر سرصفحهٔ بصری)؛
 *   • ارتفاع از utility `overlay-fit` (مبتنی بر `--vvh`) بیاید؛
 *   • رفتار اینلاین داخلی vaul (`repositionInputs`) خاموش بماند.
 *
 * منطق «تشخیص کیبورد» در `lib/viewport-geometry.ts` تست واحد جداگانه دارد
 * (`viewport-geometry.test.ts`)؛ اینجا فقط قرارداد لایهٔ UI بررسی می‌شود.
 */

function readSource(relative: string): string {
  return readFileSync(new URL(relative, import.meta.url), 'utf8');
}

const drawer = readSource('./drawer.tsx');
const sheet = readSource('./sheet.tsx');
const dialog = readSource('./dialog.tsx');
const alertDialog = readSource('./alert-dialog.tsx');
const globalsCss = readSource('../../app/globals.css');
const viewportVars = readSource('../../hooks/use-viewport-vars.ts');
const geometry = readSource('../../lib/viewport-geometry.ts');

describe('متغیرهای viewport بصری', () => {
  it('پیش‌فرض هر سه متغیر در globals.css تعریف شده است', () => {
    assert.match(globalsCss, /--vvh:\s*100dvh/);
    assert.match(globalsCss, /--vv-top:\s*0px/);
    assert.match(globalsCss, /--kb:\s*0px/);
  });

  it('utility های overlay از همین متغیرها استفاده می‌کنند', () => {
    assert.match(
      globalsCss,
      /@utility overlay-fit[\s\S]*?var\(--vvh,\s*100dvh\)/,
      'overlay-fit باید از --vvh استفاده کند',
    );
    assert.match(
      globalsCss,
      /@utility overlay-center[\s\S]*?var\(--vv-top,\s*0px\)[\s\S]*?var\(--vvh,\s*100dvh\)/,
      'overlay-center باید از --vv-top و --vvh استفاده کند',
    );
  });

  it('useViewportVars هر سه متغیر را روی <html> می‌نویسد', () => {
    assert.match(viewportVars, /VIEWPORT_VAR_HEIGHT/);
    assert.match(viewportVars, /VIEWPORT_VAR_TOP/);
    assert.match(viewportVars, /VIEWPORT_VAR_KEYBOARD/);
    // نام‌ها در ماژول هندسه تعریف شده‌اند و باید دقیقاً همین سه متغیر باشند.
    assert.match(geometry, /VIEWPORT_VAR_HEIGHT = '--vvh'/);
    assert.match(geometry, /VIEWPORT_VAR_TOP = '--vv-top'/);
    assert.match(geometry, /VIEWPORT_VAR_KEYBOARD = '--kb'/);
  });
});

describe('Drawer (vaul)', () => {
  it('repositionInputs به‌صورت پیش‌فرض خاموش است', () => {
    assert.match(
      drawer,
      /<DrawerPrimitive\.Root[\s\S]*?repositionInputs=\{false\}/,
      'مدیریت اینلاین کیبورد vaul باید خاموش بماند تا با --kb رقابت نکند',
    );
  });

  it('لبهٔ پایین به --kb و ارتفاع به overlay-fit قلاب شده است', () => {
    assert.ok(
      drawer.includes(
        'data-[vaul-drawer-direction=bottom]:bottom-[var(--kb,0px)]',
      ),
      'bottom باید var(--kb) باشد نه bottom-0 ساده',
    );
    assert.ok(
      drawer.includes('data-[vaul-drawer-direction=bottom]:overlay-fit'),
      'ارتفاع شیت پایینی باید از overlay-fit بیاید',
    );
    assert.ok(
      !drawer.includes('data-[vaul-drawer-direction=bottom]:bottom-0'),
      'bottom-0 ساده نباید برگردد (کیبورد را نمی‌بیند)',
    );
  });

  it('لبهٔ بالایی به --vv-top قلاب شده است', () => {
    assert.ok(
      drawer.includes('data-[vaul-drawer-direction=top]:top-[var(--vv-top,0px)]'),
    );
  });

  it('هیچ پدینگ/فضای خالی به اندازهٔ کیبورد در بدنه رزرو نمی‌شود', () => {
    // Anti-pattern قبلی: پدینگ به اندازهٔ `--kb` ناحیهٔ اسکرول را کوتاه
    // می‌کند و محتوای فیلدهای پایین غیرقابل‌استفاده می‌شود.
    assert.ok(
      !/drawer-body[\s\S]{0,600}var\(--kb/.test(drawer),
      'DrawerBody نباید پدینگ وابسته به --kb بگیرد',
    );
    assert.match(
      drawer,
      /data-slot="drawer-body"[\s\S]*?pb-\[env\(safe-area-inset-bottom\)\]/,
      'بدنه فقط ناحیهٔ امن دستگاه را رزرو می‌کند',
    );
  });

  it('ناحیهٔ اسکرول مستقل با min-h-0 و overscroll-contain تعریف شده است', () => {
    assert.match(drawer, /flex min-h-0 flex-auto flex-col/);
    assert.match(drawer, /overscroll-contain/);
  });

  it('هوک مدیریت‌کنندهٔ قبلی (useKeyboardCloseFix) حذف شده است', () => {
    // این هوک `window.scrollTo` می‌زد و منطق «کیبورد» را جداگانه و متفاوت
    // از `useViewportVars` تشخیص می‌داد؛ همان رقابت دو‌مسیره‌ای که باگ را
    // ایجاد می‌کرد.
    assert.ok(!drawer.includes('useKeyboardCloseFix'));
    assert.ok(!sheet.includes('useKeyboardCloseFix'));
    assert.ok(!dialog.includes('useKeyboardCloseFix'));
    assert.ok(!viewportVars.includes('window.scrollTo'));
  });
});

describe('Sheet (radix)', () => {
  it('لبهٔ پایین به --kb و لبهٔ بالا به --vv-top قلاب شده است', () => {
    assert.ok(sheet.includes('data-[side=bottom]:bottom-[var(--kb,0px)]'));
    assert.ok(sheet.includes('data-[side=top]:top-[var(--vv-top,0px)]'));
    assert.ok(!sheet.includes('data-[side=bottom]:bottom-0'));
  });

  it('شیت پایینی/بالایی overlay-fit دارد', () => {
    assert.ok(sheet.includes('data-[side=bottom]:overlay-fit'));
    assert.ok(sheet.includes('data-[side=top]:overlay-fit'));
  });

  it('شیت‌های جانبی هم با viewport بصری هم‌گام‌اند (نه h-full/inset-y-0)', () => {
    assert.ok(sheet.includes('data-[side=left]:bottom-[var(--kb,0px)]'));
    assert.ok(sheet.includes('data-[side=right]:bottom-[var(--kb,0px)]'));
    assert.ok(!sheet.includes('data-[side=left]:inset-y-0'));
    assert.ok(!sheet.includes('data-[side=right]:inset-y-0'));
  });
});

describe('Dialog (radix)', () => {
  it('در viewport بصری center/fit می‌شود', () => {
    assert.ok(dialog.includes('overlay-center'));
    assert.ok(dialog.includes('overlay-fit'));
  });
});

describe('جلوگیری از auto-zoom هنگام فوکوس (موبایل)', () => {
  it('ورودی‌ها در iOS و همهٔ دستگاه‌های لمسی ۱۶px می‌شوند', () => {
    // iOS: همان قاعدهٔ قبلی.
    assert.match(
      globalsCss,
      /@supports \(-webkit-touch-callout: none\)[\s\S]*?font-size:\s*16px/,
      'قاعدهٔ iOS (auto-zoom) نباید حذف شود',
    );
    // Android/بقیهٔ لمسی‌ها: pointer: coarse — بدون این، Textareaها/جستجوها با
    // `text-xs` (12px) موقع فوکوس در Android Chrome zoom می‌کنند و لی‌آوت
    // (و محل فیلد فوکوس‌شده) می‌پرد.
    assert.match(
      globalsCss,
      /@media \(pointer: coarse\)[\s\S]*?font-size:\s*16px/,
      'قاعدهٔ ضد-zoom برای دستگاه‌های لمسی (pointer: coarse) لازم است',
    );
  });
});

describe('AlertDialog', () => {
  it('در viewport بصری center/fit می‌شود و اسکرول محتوا دارد', () => {
    assert.ok(alertDialog.includes('overlay-center'));
    assert.ok(alertDialog.includes('overlay-fit'));
    assert.ok(alertDialog.includes('overflow-y-auto'));
    assert.ok(
      !alertDialog.includes('top-1/2'),
      'top-1/2 با viewport بصری جابه‌جا نمی‌شود؛ باید overlay-center باشد',
    );
  });
});
