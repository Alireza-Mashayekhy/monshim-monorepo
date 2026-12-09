/**
 * بازهٔ «حداقل بی‌خبری» پیامک ترمیم — منطق خالص و قابل‌تست.
 *
 * چرا فایل جدا؟ این عدد تعیین می‌کند چه کسی واجد شرایط ترمیم است و مستقیماً
 * روی صورتحساب پیامک آرایشگر اثر دارد. منطقش باید مستقل از کامپوننت تست
 * شود، نه اینکه فقط با کلیک در مرورگر سنجیده شود.
 *
 * ⚠️ قبلاً در رابط کاربری یک `<select>` با گزینه‌های ثابت
 * (۳۰/۴۵/۶۰/۹۰/۱۲۰/۱۸۰/۳۶۵) بود. آرایشگری که می‌خواست «۱۰ روز» یا
 * «۱۴ روز» را انتخاب کند هیچ راهی نداشت، در حالی که بک‌اند از ابتدا هر
 * عدد صحیح `0..365` را می‌پذیرفت.
 */

/** حداقل مجاز — صفر یعنی «بدون شرط» (همهٔ مشتریان). */
export const WINBACK_MIN_DAYS_MIN = 0;

/** حداکثر مجاز — هم‌راستا با `WINBACK_MIN_DAYS_MAX` در بک‌اند. */
export const WINBACK_MIN_DAYS_MAX = 365;

/** مقدار پیش‌فرض سرور (وقتی آرایشگر هیچ‌وقت تنظیم نکرده باشد). */
export const WINBACK_MIN_DAYS_DEFAULT = 60;

/**
 * میان‌برهای پیشنهادی زیر فیلد عددی.
 *
 * عمداً گزینهٔ «۶۰» اول است تا کاربری که نمی‌داند چه بگذارد، پیش‌فرض منطقی
 * را ببیند. بقیه، دامنه‌هایی هستند که در عمل بیشتر استفاده می‌شوند.
 */
export const WINBACK_MIN_DAYS_PRESETS: readonly number[] = [
  10, 14, 21, 30, 60, 90,
] as const;

/**
 * ورودی کاربر را به یک عدد معتبر در بازهٔ مجاز تبدیل می‌کند.
 *
 * رفتارها:
 *  • رشتهٔ خالی → `null` (یعنی «کاربر چیزی وارد نکرده»؛ نه صفر!)
 *  • رقم فارسی/عربی → انگلیسی (کاربر موبایل معمولاً فارسی تایپ می‌کند)
 *  • مقدار بزرگ‌تر از سقف → به سقف بسته می‌شود (نه اینکه خطا بدهد؛
 *    `max` روی input از تایپ بیشتر جلوگیری می‌کند، ولی paste راه دارد)
 *  • عدد منفی → صفر
 */
export function parseWinbackMinDays(raw: string | number | null): number | null {
  if (raw === null || raw === undefined) return null;

  const normalized = String(raw)
    // ارقام فارسی (۰-۹) و عربی (٠-٩) → انگلیسی
    .replace(/[۰-۹٠-٩]/g, digit => String(digit.charCodeAt(0) & 0xf))
    // فقط ارقام: «۱۰ روز» یا «14,5» نباید باعث مقدار عجیب شود
    .replace(/[^0-9]/g, '');

  if (!normalized) return null;

  const value = Number(normalized);
  if (!Number.isFinite(value)) return null;

  return Math.min(WINBACK_MIN_DAYS_MAX, Math.max(WINBACK_MIN_DAYS_MIN, value));
}

/**
 * آیا این مقدار با تنظیم ذخیره‌شده فرق دارد و باید دکمهٔ «ذخیره» بدهد؟
 *
 * `null` (ورودی خالی) عمداً «تغییری نیست» حساب می‌شود تا دکمهٔ ذخیره با
 * فیلد خالی ظاهر نشود و کاربر با کلیک روی آن مقدار نامعتبر نفرستد.
 */
export function winbackMinDaysChanged(
  draft: number | null,
  saved: number | null | undefined,
): boolean {
  if (draft === null) return false;
  return draft !== (saved ?? WINBACK_MIN_DAYS_DEFAULT);
}

/**
 * متن توضیح انسانی برای بازهٔ انتخاب‌شده.
 *
 * چرا لازم است؟ «۱۴ روز» برای کاربر تازه‌وارد می‌تواند مبهم باشد؛ با یک
 * جملهٔ کوتاه معلوم می‌شود دقیقاً چه کسی پیامک می‌گیرد.
 */
export function describeWinbackMinDays(days: number): string {
  if (days <= 0) {
    return 'بدون شرط — برای همهٔ مشتریانِ دارای سابقهٔ مراجعه';
  }
  return `برای مشتریانی که حداقل ${days.toLocaleString('fa-IR')} روز است نیامده‌اند`;
}
