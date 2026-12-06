/** وضعیت کمپین ارسال گروهی پیامک — معادل status در `club_sms_campaigns`. */
export type SmsCampaignStatus =
  | 'pending'
  | 'sending'
  | 'sent'
  | 'rejected'
  | 'failed';

export interface SmsCampaignRecipient {
  fullName: string;
  phone: string;
}

/** نمای کمپین از نگاه آرایشگر (GET /club/campaigns). */
export interface SmsCampaign {
  id: string;
  status: SmsCampaignStatus;
  message: string;
  recipientCount: number;
  sentCount: number;
  recipients: SmsCampaignRecipient[];
  reviewNote: string | null;
  reviewedAt: string | null;
  sentAt: string | null;
  sendError: string | null;
  createdAt: string;
}

/** نمای کمپین از نگاه ادمین — با هویت آرایشگر و جزئیات ارسال. */
export interface SmsCampaignAdmin extends SmsCampaign {
  salonName: string | null;
  barberFullName: string | null;
  barberPhone: string | null;
  packId: string | null;
  cost: number | null;
}

export interface CreateSmsCampaignDto {
  message: string;
  customerIds: string[];
}

export interface AdminSmsCampaignQuery {
  status?: SmsCampaignStatus;
  page?: number;
  limit?: number;
}

/** برچسب و رنگ badge هر وضعیت — بین دراور آرایشگر و صفحهٔ ادمین مشترک. */
export const SMS_STATUS_META: Record<
  SmsCampaignStatus,
  { label: string; badgeClass: string; dotClass: string }
> = {
  pending: {
    label: 'در انتظار تأیید',
    badgeClass: 'bg-amber-50 text-amber-700 ring-amber-200',
    dotClass: 'bg-amber-500',
  },
  sending: {
    label: 'در حال ارسال',
    badgeClass: 'bg-sky-50 text-sky-700 ring-sky-200',
    dotClass: 'bg-sky-500',
  },
  sent: {
    label: 'ارسال شد',
    badgeClass: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
    dotClass: 'bg-emerald-500',
  },
  rejected: {
    label: 'رد شده',
    badgeClass: 'bg-rose-50 text-rose-700 ring-rose-200',
    dotClass: 'bg-rose-500',
  },
  failed: {
    label: 'ناموفق',
    badgeClass: 'bg-red-50 text-red-700 ring-red-200',
    dotClass: 'bg-red-500',
  },
};

export const SMS_CAMPAIGN_MAX_RECIPIENTS = 100;
export const SMS_CAMPAIGN_MAX_MESSAGE_LENGTH = 1000;

/** کاراکترهای extension (دو واحدی) در الفبای GSM-7. */
const GSM7_EXTENDED = new Set(['^', '{', '}', '\\', '[', '~', ']', '|', '€']);

/** الفبای پیش‌فرض GSM-7 (ETSI GSM 03.38) شامل LF/CR. */
const GSM7_BASIC = new Set([
  ...'@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !"#¤%&\'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà',
]);

/**
 * تعداد پیامک لازم برای متن — دقیقاً با همان قاعده‌ای که SMS.ir حساب
 * می‌کند (نسخهٔ بک‌اند: `apps/api/src/common/utils/sms-segments.ts`):
 *
 *  • کاملاً GSM-7 (لاتین): ۱۶۰ کاراکتر برای پیامک تک‌بخش، وگرنه ۱۵۳
 *    کاراکتر برای هر بخش (کاراکترهای extension مانند `[ ] ^` دوتایی).
 *  • وجود حتی یک کاراکتر خارج از GSM-7 (فارسی/ایموجی): کل متن UCS-2 →
 *    ۷۰ واحد برای تک‌بخش و ۶۷ واحد برای هر بخش بعدی (واحد UTF-16؛
 *    ایموجی دو واحد).
 *
 * متن مانند ارسال واقعی trim می‌شود.
 */
export function countSmsSegments(message: string): number {
  const text = message.trim();
  if (!text) return 0;

  let gsmLength = 0;
  let isGsm = true;
  for (const char of text) {
    if (GSM7_EXTENDED.has(char)) gsmLength += 2;
    else if (GSM7_BASIC.has(char)) gsmLength += 1;
    else {
      isGsm = false;
      break;
    }
  }

  if (isGsm) {
    return gsmLength <= 160 ? 1 : Math.ceil(gsmLength / 153);
  }

  const length = text.length;
  return length <= 70 ? 1 : Math.ceil(length / 67);
}
