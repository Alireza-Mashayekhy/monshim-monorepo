import { toPersianDigits } from './utils.ts';

/**
 * متنِ بدج «نوبت‌های در انتظار تایید».
 *
 * جدا از کامپوننت است تا قاعده‌اش (سقف ۹۹ برای اینکه بدج از آیتم منو بیرون
 * نزند، و ارقام فارسی) با تست خالص قفل شود؛ رگرسیون این عدد = کاربری که
 * عدد را نمی‌بیند یا عدد بی‌معنا («+۹۹» برای ۵ نوبت) می‌خواند.
 */
export const PENDING_BADGE_CAP = 99;

export interface PendingBadgeLabel {
  /** متنِ داخل بدج؛ برای تعداد صفر رشتهٔ خالی (بدج رندر نمی‌شود). */
  label: string;
  /** متن کامل برای صفحه‌خوان. */
  description: string;
}

export function pendingBadgeLabel(count: number): PendingBadgeLabel {
  const safe = Number.isFinite(count) ? Math.max(0, Math.trunc(count)) : 0;

  if (safe === 0) return { label: '', description: '' };

  const description =
    safe > PENDING_BADGE_CAP
      ? `بیش از ${toPersianDigits(PENDING_BADGE_CAP)} نوبت در انتظار تایید`
      : `${toPersianDigits(safe)} نوبت در انتظار تایید`;

  return {
    label: safe > PENDING_BADGE_CAP ? `+${toPersianDigits(PENDING_BADGE_CAP)}` : toPersianDigits(safe),
    description,
  };
}
