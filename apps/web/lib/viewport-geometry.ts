'use client';

/**
 * محاسبهٔ «هندسهٔ فضای واقعاً قابل‌مشاهده» برای Overlay های موبایل.
 *
 * ## مشکل ریشه‌ای
 * `visualViewport.height` در موبایل به **هر دلیلی** کوچک می‌شود: باز شدن
 * کیبورد مجازی، ظاهر/مخفی شدن نوار آدرس و نوار ابزار مرورگر، و حتی
 * pinch-zoom یا auto-zoom (وقتی فونت ورودی کمتر از ۱۶px است). اگر همهٔ
 * این‌ها را «کیبورد» فرض کنیم:
 *
 *   • با هر اسکرول صفحه (که نوار آدرس را جمع می‌کند) لبهٔ پایین شیت‌ها
 *     بالا/پایین می‌پرد؛
 *   • با pinch-zoom ارتفاع شیت نصف می‌شود (چون `visualViewport.height` بین
 *     دو گوشهٔ دید و **تحت تأثیر zoom** است) و شیت تا بالای صفحه «پرواز»
 *     می‌کند؛
 *   • با auto-zoom پس از فوکوس، `--kb` مقدار ساختگی می‌گیرد.
 *
 * ## سه ستون راه‌حل
 *  ۱. **مستقل از zoom:** ارتفاع به CSS-px مقیاس ۱ = `height × scale`. طبق
 *     مشخصات، `visualViewport.height` ارتفاع ناحیهٔ دید بین دو گوشهٔ چپ/راست
 *     است؛ یعنی با zoom کوچک می‌شود. ضرب در `scale` آن را به واحد layout
 *     برمی‌گرداند.
 *  ۲. **تفکیک «کیبورد» از «نوار مرورگر»:** نوار آدرس/ابزار حداکثر ~۱۳۰px
 *     ارتفاع را کم می‌کند. اگر همان لحظه فیلدی فوکوس ندارد، فاصلهٔ کمتر از
 *     `CHROME_DEAD_ZONE_MAX_PX` نادیده گرفته می‌شود تا شیت در هر اسکرول
 *     صفحه بالا/پایین نپرد. با فوکوس روی فیلد متنی، همان فاصله قطعاً کیبورد
 *     است و بدون آستانه اعمال می‌شود.
 *  ۳. **جبران در layout viewport:** `bottom: 0` روی `position: fixed` به لبهٔ
 *     پایین layout viewport می‌چسبد، نه ناحیهٔ دید. `inset` این فاصله را
 *     می‌دهد و `--kb` می‌شود؛ پس حتی اگر مرورگر کادر چیدمان را کوچک نکند،
 *     شیت بالای کیبورد می‌نشیند (`interactive-widget=resizes-content` هم همین
 *     کوچک‌شدن را برای اندروید Chrome درخواست می‌کند تا از جبرانِ دوگانه
 *     جلوگیری شود).
 *
 * نتیجه: نوار آدرس و zoom هرگز کیبورد حساب نمی‌شوند، شیت‌ها فقط با کیبورد
 * واقعی بالا می‌آیند، و در هر دو مدل `resizes-content`/`resizes-visual`
 * درست می‌نشینند.
 */

/** نام متغیرهای CSS که روی `<html>` نوشته می‌شوند. */
export const VIEWPORT_VAR_HEIGHT = '--vvh';
export const VIEWPORT_VAR_TOP = '--vv-top';
export const VIEWPORT_VAR_KEYBOARD = '--kb';

/**
 * منطقهٔ مردهٔ نوار مرورگر (px).
 *
 * تغییرات کوچک‌تر از این مقدار (ظاهر/مخفی شدن نوار آدرس و ابزار) با
 * «پدینگ/آفست» جبران نمی‌شوند تا شیت در هر اسکرول بالا/پایین نپرد؛ ولی شیت
 * همیشه داخل دید می‌ماند چون ارتفاعش با `overlay-fit` (`--vvh`) سقف دارد.
 * حداقل ارتفاع نوار ابزار در iOS ~۳۹–۵۰px و در بقیه ~۴۸–۱۰۰px است؛ ۱۲۰px
 * انتخاب شده تا همهٔ نوارها (در همهٔ دستگاه‌ها) پوشش داده شوند بدون اینکه
 * گوشهٔ مفیدی از دید را هدر بدهد.
 */
export const CHROME_DEAD_ZONE_MAX_PX = 120;

export type ViewportGeometry = {
  /** ارتفاع فضای قابل‌مشاهده به CSS-px مقیاس ۱ (مستقل از zoom). */
  height: number;
  /** فاصلهٔ بالای فضای قابل‌مشاهده از بالای layout viewport. */
  top: number;
  /** مقیاس zoom فعلی (۱ = بدون zoom). */
  scale: number;
  /** ارتفاع layout viewport (پنجره) — برای تشخیص حالت content-resize. */
  layoutHeight: number;
  /**
   * چقدر ناحیهٔ دید از پایینِ layout viewport بالاتر است
   * (`layoutHeight − (top + height)`، هرگز منفی) — همان چیزی که `--kb`
   * می‌شود تا شیت بالای کیبورد بنشیند.
   *
   * چرا لازم است؟ چون `bottom: 0` روی `position: fixed` همیشه به لبهٔ پایین
   * **layout viewport** می‌چسبد و اگر مرورگر با باز شدن کیبورد کادر چیدمان
   * را کوچک نکند، لبهٔ پایین شیت زیر کیبورد می‌ماند.
   */
  inset: number;
};

type VisualViewportLike = Pick<
  VisualViewport,
  'height' | 'offsetTop' | 'scale'
>;

/**
 * آیا عنصر، یک فیلد متنی است که کیبورد مجازی را باز می‌کند؟
 *
 * `inputMode="none"` و `readOnly` کیبورد باز نمی‌کنند؛ در غیر این صورت
 * انواع غیرمتنی (`checkbox`, `range`, `file`, ...) هم کنار گذاشته می‌شوند.
 */
export function isTextEntryElement(element: Element | null): boolean {
  if (!element) return false;

  if ((element as HTMLElement).isContentEditable) return true;

  const tag = element.tagName;

  if (tag === 'TEXTAREA') {
    return !(element as HTMLTextAreaElement).readOnly;
  }

  if (tag !== 'INPUT') return false;

  const input = element as HTMLInputElement;
  if (input.readOnly) return false;
  if (input.getAttribute('inputmode') === 'none') return false;

  return ![
    'checkbox',
    'radio',
    'range',
    'color',
    'file',
    'image',
    'submit',
    'reset',
    'button',
  ].includes(input.type);
}

/**
 * «ناحیهٔ پوشیده» = پایین layout viewport منهای پایین viewport بصری:
 *
 *   inset = layoutHeight − (offsetTop + visualHeight)
 *
 * تابع **خالص** است تا هم در هوک و هم در تست قابل استفاده باشد.
 *
 * نکات رفتاری که این فرمول عمداً لحاظ می‌کند:
 *  • **iOS:** هنگام فوکوس، viewport بصری می‌تواند **پن** شود
 *    (`offsetTop > 0`)؛ آوردن `offsetTop` در فرمول این حالت را هم درست
 *    حساب می‌کند.
 *  • **zoom:** با pinch/auto-zoom ناحیهٔ دید فقط بزرگ‌نمایی می‌شود، نه
 *    پوشیده؛ پس صفر برمی‌گردد (وگرنه شیت تا بالای صفحه «پرواز» می‌کرد).
 *  • **نوار آدرس/ابزار:** بدون فوکوس، تا `CHROME_DEAD_ZONE_MAX_PX` نادیده
 *    گرفته می‌شود تا شیت با هر اسکرول صفحه نپرد؛ با فوکوس روی فیلد متنی
 *    قطعاً کیبورد است و بدون آستانه اعمال می‌شود.
 *  • **اندروید `resizes-content`:** مرورگر کادر چیدمان را کوچک می‌کند، پس
 *    inset ≈ ۰ می‌شود و شیت به‌طور طبیعی روی `bottom: 0` بالای کیبورد
 *    می‌نشیند؛ هیچ جبران دوگانه/فضای خالی ساخته نمی‌شود.
 */
export function estimateViewportInset(input: {
  viewport: VisualViewportLike;
  layoutHeight: number;
  textFieldFocused: boolean;
}): number {
  const { viewport, layoutHeight, textFieldFocused } = input;

  const scale =
    Number.isFinite(viewport.scale) && viewport.scale > 0 ? viewport.scale : 1;

  // zoom (pinch یا auto-zoom) ناحیهٔ دید را «می‌پوشاند»؟ نه؛ فقط بزرگ‌نمایی
  // می‌کند. اگر اینجا عدد بدهیم شیت با هر zoom تا بالای صفحه پرواز می‌کند.
  if (scale > 1.01) return 0;

  const visualBottom = viewport.offsetTop + viewport.height;
  const inset = Math.max(0, Math.round(layoutHeight - visualBottom));

  // وقتی فیلد متنی فوکوس دارد، این کوچک‌شدن قطعاً کیبورد است: همان لحظه
  // باید چسباند (بدون منطقهٔ مرده) تا شیت در طول انیمیشنِ باز شدن کیبورد
  // با آن بالا بیاید و یک «پاپ» نیمه‌راه نداشته باشیم.
  if (textFieldFocused) return inset;

  // در غیر این صورت ممکن است نوار آدرس/ابزار باشد: تا ۱۲۰px «منطقهٔ مرده»
  // است و آفست نمی‌گیرد، چون با هر اسکرول صفحه نوار جابه‌جا می‌شود و شیت
  // بالا/پایین می‌پرید (همان چیزی که در تلاش‌های قبلی دیده شد). ارتفاع شیت
  // همچنان با `overlay-fit` (`--vvh`) داخل دید می‌ماند.
  if (inset <= CHROME_DEAD_ZONE_MAX_PX) return 0;

  return inset;
}

/**
 * خواندن هندسه از `window` (برای استفاده در هوک‌ها).
 *
 * پارامترهای اختیاری، تست را ساده می‌کنند؛ در زمان اجرا از مقادیر واقعی
 * `window.visualViewport`/`window.innerHeight` استفاده می‌شود.
 */
export function readViewportGeometry(
  textFieldFocused: boolean,
  viewport: VisualViewport | null = typeof window === 'undefined'
    ? null
    : window.visualViewport,
  layoutHeight: number = typeof window === 'undefined'
    ? 0
    : window.innerHeight,
): ViewportGeometry {
  if (!viewport) {
    return {
      height: layoutHeight,
      top: 0,
      scale: 1,
      layoutHeight,
      inset: 0,
    };
  }

  const scale =
    Number.isFinite(viewport.scale) && viewport.scale > 0 ? viewport.scale : 1;

  return {
    height: Math.round(viewport.height * scale),
    top: Math.round(viewport.offsetTop),
    scale,
    layoutHeight,
    inset: estimateViewportInset({ viewport, layoutHeight, textFieldFocused }),
  };
}
