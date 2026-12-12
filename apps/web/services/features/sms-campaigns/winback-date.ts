/**
 * کمک‌تابع‌های انتخاب «روز ارسال» پیامک ترمیم.
 *
 * چرا فایل جدا و خالص؟ چون همهٔ ریاضیِ تاریخ اینجا انجام می‌شود و
 * `<input type="date">` همیشه `YYYY-MM-DD` میلادی می‌دهد. اگر تبدیل
 * شمسی/میلادی داخل کامپوننت پخش می‌شد، یک اشتباه یک‌روزه یعنی پیامک
 * یک روز زودتر/دیرتر می‌رفت و هیچ تستی هم آن را نمی‌گرفت.
 *
 * ⚠️ همه‌چیز روی UTC است. `new Date('2026-01-20T00:00:00Z')` در
 * تایم‌زون منفی (مثلاً آمریکا) یک روز عقب می‌افتد اگر بدون `Z` ساخته
 * شود؛ این الگو آن خطا را حذف می‌کند.
 *
 * تبدیل شمسی با کتابخانهٔ داخل مخزن (`lib/date-utils`) انجام می‌شود، نه
 * `Intl`: مرورگرهای قدیمی و Node نتایج `Intl` یکسانی نمی‌دهند و همین
 * می‌توانست باعث اختلاف بین تست و UI شود.
 */
import { isoToJalali } from '@/lib/date-utils';

const PERSIAN_MONTHS = [
  'فروردین',
  'اردیبهشت',
  'خرداد',
  'تیر',
  'مرداد',
  'شهریور',
  'مهر',
  'آبان',
  'آذر',
  'دی',
  'بهمن',
  'اسفند',
];

const PERSIAN_WEEKDAYS = [
  'یکشنبه',
  'دوشنبه',
  'سه‌شنبه',
  'چهارشنبه',
  'پنجشنبه',
  'جمعه',
  'شنبه',
];

const faDigits = (value: string | number) =>
  String(value).replace(/\d/g, digit => '۰۱۲۳۴۵۶۷۸۹'[Number(digit)]);

/** امروز به وقت تهران، به شکل `YYYY-MM-DD`. */
export function tehranTodayIso(now = new Date()): string {
  // en-CA دقیقاً قالب YYYY-MM-DD می‌دهد؛ از Intl فقط برای «چه روزی در
  // تهران است» استفاده می‌کنیم، نه برای نام ماه.
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Tehran',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

/** افزودن n روز به تاریخ ISO (روی UTC، بدون خطای ساعت تابستانی). */
export function addDaysIso(isoDate: string, days: number): string {
  const base = new Date(`${isoDate}T00:00:00Z`);
  base.setUTCDate(base.getUTCDate() + days);
  return base.toISOString().slice(0, 10);
}

/** ISO معتبر؟ (قالب + تاریخ واقعی، مثلاً ۲۰۲۵-۰۲-۳۰ رد می‌شود) */
export function isValidIsoDate(isoDate: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return false;
  const date = new Date(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return false;
  // برگشت به ISO برای رد کردن تاریخ‌های «غلتیده» مثل ۲۰۲۵-۰۲-۳۰
  return date.toISOString().slice(0, 10) === isoDate;
}

/** نمایش کوتاه شمسی: «۲۹ آذر» */
export function formatPersianShort(isoDate: string): string {
  if (!isValidIsoDate(isoDate)) return '—';
  const jalali = isoToJalali(isoDate); // YYYY/MM/DD
  if (!jalali) return '—';
  const [, month, day] = jalali.split('/').map(Number);
  const monthName = PERSIAN_MONTHS[month - 1];
  if (!monthName) return '—';
  return `${faDigits(day)} ${monthName}`;
}

/** نمایش کامل شمسی با روز هفته و سال: «شنبه ۲۹ آذر ۱۴۰۴» */
export function formatPersianLong(isoDate: string): string {
  if (!isValidIsoDate(isoDate)) return '—';
  const jalali = isoToJalali(isoDate);
  if (!jalali) return '—';
  const [year, month, day] = jalali.split('/').map(Number);
  const monthName = PERSIAN_MONTHS[month - 1];
  if (!monthName) return '—';
  const weekday =
    PERSIAN_WEEKDAYS[new Date(`${isoDate}T00:00:00Z`).getUTCDay()];
  return `${weekday} ${faDigits(day)} ${monthName} ${faDigits(year)}`;
}

/**
 * گزینه‌های میان‌بر تاریخ. «فردا» برای پیامکی که باید سریع برود و
 * «یک هفته بعد» برای وقتی که مشتری همین حالا مراجعه کرده و نباید فوری
 * پیام بگیرد.
 */
export const DATE_PRESETS: {
  id: string;
  label: string;
  build: (todayIso: string) => string;
}[] = [
  { id: 'tomorrow', label: 'فردا', build: today => addDaysIso(today, 1) },
  { id: 'in-3-days', label: '۳ روز بعد', build: today => addDaysIso(today, 3) },
  {
    id: 'in-1-week',
    label: 'یک هفته بعد',
    build: today => addDaysIso(today, 7),
  },
  {
    id: 'in-2-weeks',
    label: 'دو هفته بعد',
    build: today => addDaysIso(today, 14),
  },
];

/** سقف انتخاب تاریخ در تقویم (یک سال بعد) — هم‌راستا با اعتبارسنجی بک‌اند. */
export function maxScheduledIso(todayIso: string): string {
  return addDaysIso(todayIso, 366);
}

/**
 * آیا این روز داخل بازهٔ مجازِ ارسال است؟ (از امروز تهران تا سقف یک‌ساله)
 *
 * مقایسهٔ رشته‌ای امن است، چون هر دو طرف `YYYY-MM-DD` با صفرِ پیشوندی‌اند و
 * ترتیب الفبایی همان ترتیب زمانی است. روزهای بیرونِ بازه در تقویم باید
 * غیرفعال باشند، نه اینکه انتخاب شوند و بعد سرور رد کند.
 */
export function isWithinSchedulingRange(
  isoDate: string,
  todayIso: string,
  maxIso: string,
): boolean {
  if (!isValidIsoDate(isoDate)) return false;
  return isoDate >= todayIso && isoDate <= maxIso;
}

/**
 * جابه‌جایی تقویم به ماه شمسی قبل/بعد (delta = ±۱ و بیشتر).
 *
 * چرا تابع جدا: اگر جابه‌جایی ماه را با `setMonth` روی تاریخ میلادی انجام
 * می‌دادیم، در مرزهای ماه (مثلاً ۳۱ به ۳۰) تاریخ «غلت» می‌خورد و ماهِ
 * نمایش‌داده‌شده با ماهی که کاربر انتظار دارد یکی نبود. اینجا فقط شمارهٔ
 * ماه شمسی جابه‌جا می‌شود و همیشه در بازهٔ ۱..۱۲ می‌ماند.
 */
export function addJalaliMonths(
  jy: number,
  jm: number,
  delta: number,
): { jy: number; jm: number } {
  const total = jy * 12 + (jm - 1) + delta;
  return { jy: Math.floor(total / 12), jm: (total % 12) + 1 };
}
