/**
 * منطق زمانی «پیامک‌های خودکار» باشگاه مشتریان.
 *
 * این فایل عمداً **خالص** است (بدون پایگاه داده، بدون Nest، بدون
 * `new Date()` پنهان) تا با تست واحد بتوان کل تقویم را اثبات کرد. همهٔ
 * توابع پارامتر `now` می‌گیرند.
 */

export const CLUB_TIME_ZONE = 'Asia/Tehran';
/** ساعت ارسال خودکار — ساعتِ محلی سالن (Asia/Tehran). */
export const DEFAULT_SEND_HOUR = 9;

/**
 * آیا دو تاریخ (سال/ماه/روز میلادی) سالگرد یک‌اند؟
 *
 * ⚠️ ۲۹ فوریه: کسی که در ۲۹ فوریه به دنیا آمده در سال‌های غیرکبیسه
 * هیچ روزی در تقویم ندارد. با «برابر بودن دقیق» چنین مشتری‌ای هر چهار سال
 * یک‌بار پیامک می‌گرفت — یک شکاف نامرئی. اینجا ۲۹ فوریه در سال غیرکبیسه
 * با ۱ مارس هم‌سالگرد حساب می‌شود (رفتار رایج تقویم‌های تماس).
 */
export function isSameAnniversary(
  birthMonth: number,
  birthDay: number,
  today: { month: number; day: number },
): boolean {
  if (birthMonth === today.month && birthDay === today.day) return true;
  // ۲۹ فوریه در ۱ مارسِ سال غیرکبیسه
  if (birthMonth === 2 && birthDay === 29) {
    return today.month === 3 && today.day === 1;
  }
  return false;
}

/**
 * تاریخ تقویمی امروز در منطقهٔ زمانی سالن، مستقل از TZ سرور.
 *
 * چرا `Intl` و نه `getDate()`؟ چون production روی UTC اجرا می‌شود و
 * ساعت ۹ صبح تهران = ۰۵:۳۰ UTC. اگر با `getDate()` حساب کنیم، نزدیک
 * نیمه‌شب، «امروز» یک روز جابه‌جا می‌شود و پیامک تولد برای فردا/دیروز
 * می‌رود — باگی که فقط روی سرور UTC دیده می‌شود و روی لپ‌تاپ توسعه‌دهنده
 * (Tehran) بی‌اثر است.
 */
export function tehranDateParts(now: Date): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  /** `YYYY-MM-DD` به وقت تهران */
  isoDate: string;
} {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: CLUB_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });

  const parts = formatter.formatToParts(now);
  const get = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find(part => part.type === type)?.value ?? '0');

  const year = get('year');
  const month = get('month');
  const day = get('day');
  // `en-CA` عدد ساعت را بدون صفر پیشرو می‌دهد؛ ۲۴ هم در بعضی موتورها
  // به‌جای ۰۰ می‌آید، پس نرمال می‌شود.
  const rawHour = get('hour');
  const hour = rawHour === 24 ? 0 : rawHour;

  return {
    year,
    month,
    day,
    hour,
    minute: get('minute'),
    isoDate: `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
  };
}

/** «ساعت ارسال گذشته است؟» — برای بازه‌ای که کاربر انتخاب کرده. */
export function isSendTimeReached(
  now: Date,
  sendHour = DEFAULT_SEND_HOUR,
): boolean {
  return tehranDateParts(now).hour >= sendHour;
}

/**
 * فاصلهٔ روزها بین دو تاریخ `YYYY-MM-DD` (b − a).
 * `NaN` برای ورودی نامعتبر — فراخوان باید بررسی کند.
 */
export function daysBetweenIso(a: string, b: string): number {
  const parse = (value: string) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
    const [y, m, d] = value.split('-').map(Number);
    return Date.UTC(y, m - 1, d);
  };
  const start = parse(a);
  const end = parse(b);
  if (start === null || end === null) return Number.NaN;
  return Math.round((end - start) / 86_400_000);
}

/**
 * تاریخ شمسی `YYYY-MM-DD` میلادی → رشتهٔ فارسی برای متن پیامک.
 * خطای تبدیل، همان ورودی را (به‌صورت امن) برمی‌گرداند.
 */
export function toPersianDateText(
  isoDate: string | null | undefined,
  toJalaali: (
    gy: number,
    gm: number,
    gd: number,
  ) => { jy: number; jm: number; jd: number },
): string {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return '—';
  const [gy, gm, gd] = isoDate.split('-').map(Number);
  try {
    const { jy, jm, jd } = toJalaali(gy, gm, gd);
    return `${jy}/${String(jm).padStart(2, '0')}/${String(jd).padStart(2, '0')}`;
  } catch {
    return isoDate;
  }
}

/**
 * بازهٔ پیشنهادی «فرصت» ترمیم: مشتری‌ای که آخرین مراجعه‌اش **قبل از**
 * این تاریخ بوده، واجد شرایط است.
 *
 * چرا فقط «قدیمی‌تر از X روز»؟ چون پیامک ترمیم یعنی «مدتی نیامده‌ای»؛
 * اگر همان هفتهٔ پیش آمده باشد، پیامک مضحک/مزاحم است. خودِ تاریخِ ارسال
 * را کاربر انتخاب می‌کند؛ این فقط شرط واجد بودن است.
 */
export function isEligibleForWinback(input: {
  lastVisitIso: string | null;
  referenceDateIso: string;
  /** حداقل فاصله از آخرین مراجعه (روز). صفر = بدون شرط. */
  minDaysSinceLastVisit: number;
}): boolean {
  const { lastVisitIso, referenceDateIso, minDaysSinceLastVisit } = input;
  if (!lastVisitIso) return false;
  if (minDaysSinceLastVisit <= 0) return true;
  const gap = daysBetweenIso(lastVisitIso, referenceDateIso);
  if (Number.isNaN(gap)) return false;
  return gap >= minDaysSinceLastVisit;
}

/**
 * کلید یکتای «ضد ارسال تکراری» برای هر گیرنده.
 *
 * سرویس پیش از ارسال، کلید را به‌صورت یکتای پایگاه داده درج می‌کند؛ اگر
 * درج شکست بخورد یعنی همان پیامک قبلاً برای همان مشتری رفته و دوباره
 * نمی‌رود. این همان guaranteesی است که جلوی «دو پیامک تولد در یک سال»
 * را می‌گیرد حتی وقتی دو نمونهٔ سرویس هم‌زمان cron را اجرا کنند.
 */
export function automaticSmsDedupeKey(input: {
  kind: 'birthday' | 'winback';
  customerId: string;
  /** برای تولد: `YYYY-MM-DD` روز تولد؛ برای ترمیم: شناسهٔ یادآور. */
  cycleKey: string;
}): string {
  return `${input.kind}:${input.customerId}:${input.cycleKey}`;
}
