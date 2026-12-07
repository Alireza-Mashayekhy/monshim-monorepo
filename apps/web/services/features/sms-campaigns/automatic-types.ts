/**
 * انواع «پیامک خودکار» باشگاه مشتریان (تولد و ترمیم).
 *
 * عمداً در همان پوشهٔ `sms-campaigns` است چون هر دو از یک دراور و یک
 * سهمیه استفاده می‌کنند و جدا کردنشان یعنی دو منبع حقیقت برای پیامک.
 */

export type AutomaticSmsKind = 'birthday' | 'winback';

/** جای‌نگهدارهای مجاز — باید با `sms-template.util.ts` بک‌اند یکی باشد. */
export const AUTOMATIC_SMS_PLACEHOLDERS: Record<
  AutomaticSmsKind,
  { key: string; label: string; hint: string }[]
> = {
  birthday: [
    { key: 'customerName', label: 'نام مشتری', hint: 'سارا' },
    { key: 'salonName', label: 'نام سالن', hint: 'سالن آرامش' },
  ],
  winback: [
    { key: 'customerName', label: 'نام مشتری', hint: 'سارا' },
    { key: 'salonName', label: 'نام سالن', hint: 'سالن آرامش' },
    { key: 'lastVisit', label: 'آخرین مراجعه', hint: '۱۴۰۴/۰۵/۱۲' },
  ],
};

export interface AutomaticSmsSettings {
  birthdayEnabled: boolean;
  birthdayMessage: string;
  birthdayPlaceholders: string[];
  winbackEnabled: boolean;
  winbackMessage: string;
  winbackDayOfMonth: number;
  winbackMinDays: number;
  dailyCap: number;
  sendHour: number;
  lastBirthdayRunOn: string | null;
  lastWinbackRunOn: string | null;
}

export interface AutomaticSmsInsights {
  totalCustomers: number;
  customersWithBirthDate: number;
  customersWithoutBirthDate: number;
  birthdaysToday: number;
  winbackEligible: number;
  smsRemaining: number | null;
  todayIso: string;
  sendHour: number;
  sendTimeReached: boolean;
}

export interface AutomaticSmsRecipient {
  customerId: string;
  fullName: string;
  phone: string;
  message: string;
  lastVisitIso: string | null;
  exclusionReason: string | null;
}

export interface AutomaticSmsPreview {
  kind: AutomaticSmsKind;
  totalCustomers: number;
  eligibleCount: number;
  excludedCount: number;
  segmentsPerMessage: number;
  smsCost: number;
  smsRemaining: number | null;
  recipients: AutomaticSmsRecipient[];
}

export interface AutomaticSmsLog {
  id: string;
  kind: AutomaticSmsKind;
  status: 'scheduled' | 'sending' | 'sent' | 'failed' | 'skipped';
  scheduledOn: string | null;
  customerName: string;
  phone: string;
  message: string;
  errorMessage: string | null;
  createdAt: string;
}

export interface CreateWinbackSmsDto extends PreviewWinbackDto {
  /** روز ارسال `YYYY-MM-DD` (تقویم میلادی — همان چیزی که `<input type=date>` می‌دهد) */
  scheduledOn: string;
}

export interface UpdateAutomaticSmsSettingsDto {
  birthdayEnabled?: boolean;
  birthdayMessage?: string;
  winbackEnabled?: boolean;
  winbackMessage?: string;
  winbackDayOfMonth?: number;
  winbackMinDays?: number;
}

export interface PreviewWinbackDto {
  customerIds: string[];
  minDaysSinceLastVisit?: number;
  message?: string;
}

/** برچسب و رنگ وضعیت لاگ — هم‌جا با بقیهٔ برچسب‌های پیامک. */
export const AUTOMATIC_SMS_STATUS_META: Record<
  AutomaticSmsLog['status'],
  { label: string; className: string }
> = {
  scheduled: {
    label: 'زمان‌بندی‌شده',
    className: 'bg-sky-50 text-sky-700 ring-sky-200',
  },
  sending: { label: 'در حال ارسال', className: 'bg-amber-50 text-amber-700 ring-amber-200' },
  sent: { label: 'ارسال شد', className: 'bg-emerald-50 text-emerald-700 ring-emerald-200' },
  failed: { label: 'ناموفق', className: 'bg-rose-50 text-rose-700 ring-rose-200' },
  skipped: { label: 'رد شد', className: 'bg-gray-100 text-gray-600 ring-gray-200' },
};

export const AUTOMATIC_SMS_KIND_META: Record<
  AutomaticSmsKind,
  { label: string; emoji: string }
> = {
  birthday: { label: 'تولد', emoji: '🎂' },
  winback: { label: 'ترمیم', emoji: '💌' },
};

/**
 * جداسازی جای‌نگهدارهای یک متن برای پیش‌نمایش «چه چیزی جایگزین می‌شود».
 * همان الگوی بک‌اند — اگر یکی تغییر کرد، این هم باید هم‌زمان تغییر کند.
 */
export function extractPlaceholders(text: string): string[] {
  const found = new Set<string>();
  for (const match of text.matchAll(/\{\{\s*([^{}\s]+)\s*\}\}/g)) {
    found.add(match[1]);
  }
  return [...found];
}

/** رندر پیش‌نمایش سمت کلاینت — فقط برای نمایش، ارسال واقعی سرویس‌سمت است. */
export function renderPreview(
  text: string,
  values: Record<string, string>,
): string {
  return text.replace(
    /\{\{\s*([^{}\s]+)\s*\}\}/g,
    (whole, key: string) => values[key] ?? whole,
  );
}
