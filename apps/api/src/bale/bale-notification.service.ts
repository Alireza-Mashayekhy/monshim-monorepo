import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { BarberProfile } from 'src/barber/entities/barber.entity';
import { Booking } from 'src/booking/entities/booking.entity';
import { Payment } from 'src/payment/entities/payment.entity';
import { SubscriptionPlan } from 'src/subscription/entities/subscription-plan.entity';
import { User } from 'src/users/entities/user.entity';
import { BankCard } from 'src/wallet/entities/bank-card.entity';
import { Transaction } from 'src/wallet/entities/transaction.entity';
import { In, Repository } from 'typeorm';

import { BaleClientService } from './bale-client.service';
import {
  formatCount,
  formatJalaliDateVerbose,
  formatTehranDateTime,
  formatToman,
  toFaDigits,
} from './bale-time.util';

const DIVIDER = '━━━━━━━━━━━━━━━━━━';

const ACTIVITY_TYPE_LABELS: Record<string, string> = {
  men: 'مردانه',
  women: 'زنانه',
  both: 'مردانه و زنانه',
};

const TICKET_DEPARTMENT_LABELS: Record<string, string> = {
  GENERAL: 'عمومی',
  PAYMENT: 'مالی و پرداخت',
  TECHNICAL: 'فنی',
  COMPLAINT: 'شکایت',
  SUGGESTION: 'پیشنهاد',
};

const TICKET_PRIORITY_LABELS: Record<string, string> = {
  LOW: 'کم',
  NORMAL: 'معمولی',
  HIGH: 'زیاد',
  URGENT: 'فوری',
};

/** حداکثر طول متن پیام تیکت که در اعلان بله نمایش داده می‌شود */
const TICKET_MESSAGE_PREVIEW_LENGTH = 1_000;

/** حداکثر طول متن کمپین پیامک در اعلان بله (متن مجاز کمپین ۱۰۰۰ کاراکتر است). */
const SMS_CAMPAIGN_MESSAGE_PREVIEW_LENGTH = 1_000;

/** حداکثر طول متن نظر مشتری در اعلان بله (متن مجاز نظر ۱۰۰۰ کاراکتر است). */
const REVIEW_COMMENT_PREVIEW_LENGTH = 700;

/** دادهٔ اعلان «بازپرداخت مشتری در انتظار واریز دستی» — بین سرویس‌های پرداخت مشترک است. */
export interface CustomerRefundQueuedPayload {
  customerUserId: number;
  barberUserId?: number;
  bookingId: string;
  paymentId?: string;
  amount: number;
}

/**
 * دادهٔ اعلان «کمپین پیامک گروهی در انتظار تأیید».
 *
 * ⚠️ چرا فقط شناسه و چند عدد و نه خودِ رکورد؟ اعلان باید حتی وقتی
 * سرویس پیامک/دیتابیس کند است، مسیر ثبت کمپین را قفل نکند؛ خواندن
 * جزئیات مسئولیت `BaleNotificationService` است و اگر آن شکست بخورد
 * کاربر هیچ خطایی نمی‌بیند (کمپین ثبت شده).
 */
export interface SmsCampaignPendingApprovalPayload {
  campaignId: string;
  barberUserId: number;
  /** تعداد گیرنده‌های اسنپ‌شات‌شده (بدون تکراری) */
  recipientCount: number;
  /** تعداد سگمنت هر پیامکِ متن (با قاعدهٔ SMS.ir) */
  segmentsPerMessage: number;
  /** متن دلخواه آرایشگر (قبل از برش برای نمایش) */
  message: string;
}

/** دادهٔ اعلان «نظر مشتری در انتظار تأیید». */
export interface BarberReviewPendingApprovalPayload {
  reviewId: string;
  /** نکته: `barberId` در این entity شناسهٔ پروفایل است، نه userId */
  barberProfileId: string;
  customerUserId: number;
  rating: number;
  comment?: string | null;
}

@Injectable()
export class BaleNotificationService {
  private readonly logger = new Logger(BaleNotificationService.name);

  constructor(
    private readonly baleClient: BaleClientService,
    @InjectRepository(User)
    private readonly userRepo: Repository<User>,
    @InjectRepository(BarberProfile)
    private readonly barberProfileRepo: Repository<BarberProfile>,
    @InjectRepository(Booking)
    private readonly bookingRepo: Repository<Booking>,
    @InjectRepository(SubscriptionPlan)
    private readonly planRepo: Repository<SubscriptionPlan>,
  ) {}

  /**
   * ۱) اعلان ثبت درخواست برداشت توسط آرایشگر
   */
  async notifyWithdrawalRequested(params: {
    userId: number;
    transaction: Transaction;
    card: BankCard;
    remainingBalance: number;
    note?: string | null;
  }): Promise<void> {
    if (!this.baleClient.isEnabled()) return;

    try {
      const user = await this.userRepo.findOne({
        where: { id: params.userId },
        relations: { barberProfile: true },
      });

      const barberName = user?.fullName?.trim() || `کاربر #${params.userId}`;
      const salonName = user?.barberProfile?.salonName?.trim() || '—';
      const phone = user?.phone || '—';
      const sheba = params.card.shebaNumber
        ? params.card.shebaNumber.startsWith('IR')
          ? params.card.shebaNumber
          : `IR${params.card.shebaNumber}`
        : '—';

      const lines = [
        '🏧 درخواست برداشت جدید آرایشگر',
        DIVIDER,
        `👤 آرایشگر: ${barberName}`,
        `💈 سالن: ${salonName}`,
        `📱 موبایل: ${phone}`,
        '',
        `💵 مبلغ درخواستی: ${formatToman(params.transaction.amount)}`,
        `💼 موجودی باقی‌مانده کیف پول: ${formatToman(params.remainingBalance)}`,
        '',
        `🏦 بانک مقصد: ${params.card.bankName || '—'}`,
        `🪪 صاحب حساب: ${params.card.ownerName || '—'}`,
        `💳 شماره کارت: ${params.card.cardNumber || '—'}`,
        `🔢 شبا: ${sheba}`,
        ...(params.note?.trim() ? [`📝 توضیحات: ${params.note.trim()}`] : []),
        '',
        `🆔 شناسه درخواست: ${params.transaction.id}`,
        `🕒 زمان ثبت: ${formatTehranDateTime(params.transaction.createdAt)}`,
      ];

      await this.baleClient.broadcastToAdmins(lines.join('\n'));
    } catch (error: unknown) {
      this.logger.warn(
        `ارسال اعلان درخواست برداشت به بله ناموفق بود: ${this.describeError(error)}`,
      );
    }
  }

  /**
   * ۲) اعلان پرداخت موفق رزرو آنلاین نوبت از طریق درگاه
   */
  async notifyOnlineBookingPaid(
    payment: Payment,
    bookingIds: string[],
  ): Promise<void> {
    if (!this.baleClient.isEnabled() || !bookingIds.length) return;

    try {
      const bookings = await this.bookingRepo.find({
        where: { id: In(bookingIds) },
        relations: {
          customer: true,
          service: true,
          barber: { user: true },
        },
        order: { time: 'ASC' },
      });

      if (!bookings.length) return;

      const primary = bookings[0];
      const meta = this.parseJson(payment.metadata);
      const serviceNames = bookings
        .map(b => b.service?.name)
        .filter(Boolean)
        .join('، ');
      const totalServicePrice =
        this.toPositiveNumber(meta?.totalPrice) ??
        bookings.reduce((sum, b) => sum + Number(b.price || 0), 0);
      const barberShare = this.toPositiveNumber(meta?.depositAmount);
      const commission = this.toNonNegativeNumber(meta?.commissionAmount);

      const lines = [
        '✅ پرداخت موفق جدید',
        DIVIDER,
        '📌 بابت پرداخت: رزرو آنلاین نوبت آرایشگاه',
        `💳 مبلغ پرداختی: ${formatToman(payment.amount)}`,
        `🏷 جمع مبلغ خدمات: ${formatToman(totalServicePrice)}`,
        ...(barberShare !== null
          ? [`💼 سهم کیف پول آرایشگر: ${formatToman(barberShare)}`]
          : []),
        ...(commission !== null
          ? [`🏛 کمیسیون سایت: ${formatToman(commission)}`]
          : []),
        '',
        `👤 مشتری: ${primary.customer?.fullName || 'مشتری'} (${primary.customer?.phone || '—'})`,
        `💈 سالن: ${primary.barber?.salonName || '—'}`,
        `✂️ آرایشگر: ${primary.barber?.user?.fullName || '—'} (${primary.barber?.user?.phone || '—'})`,
        `🧾 خدمات: ${serviceNames || '—'}`,
        `📆 تاریخ نوبت: ${formatJalaliDateVerbose(primary.date)}`,
        `⏰ ساعت شروع: ${toFaDigits(String(primary.time ?? '').slice(0, 5))}`,
        '',
        `🧾 شماره سفارش: ${payment.orderId}`,
        ...(payment.refNumber ? [`🔢 کد مرجع: ${payment.refNumber}`] : []),
        `🕒 زمان پرداخت: ${formatTehranDateTime(payment.paidAt ?? new Date())}`,
      ];

      await this.baleClient.broadcastToAdmins(lines.join('\n'));
    } catch (error: unknown) {
      this.logger.warn(
        `ارسال اعلان پرداخت رزرو آنلاین به بله ناموفق بود: ${this.describeError(error)}`,
      );
    }
  }

  /**
   * ۳) اعلان پرداخت موفق بیعانه از طریق لینک بیعانه
   */
  async notifyDepositPaid(
    payment: Payment,
    bookingIds: string[],
  ): Promise<void> {
    if (!this.baleClient.isEnabled() || !bookingIds.length) return;

    try {
      const bookings = await this.bookingRepo.find({
        where: { id: In(bookingIds) },
        relations: {
          customer: true,
          service: true,
          barber: { user: true },
        },
        order: { time: 'ASC' },
      });

      if (!bookings.length) return;

      const primary = bookings[0];
      const meta = this.parseJson(payment.metadata);
      const serviceNames = bookings
        .map(b => b.service?.name)
        .filter(Boolean)
        .join('، ');
      const barberShare = this.toPositiveNumber(meta?.depositAmount);
      const commission = this.toNonNegativeNumber(meta?.commissionAmount);

      const lines = [
        '✅ پرداخت موفق جدید',
        DIVIDER,
        '📌 بابت پرداخت: بیعانه نوبت (لینک پرداخت)',
        `💳 مبلغ پرداختی: ${formatToman(payment.amount)}`,
        ...(barberShare !== null
          ? [`💼 بیعانه واریزی به آرایشگر: ${formatToman(barberShare)}`]
          : []),
        ...(commission !== null
          ? [`🏛 کمیسیون سایت: ${formatToman(commission)}`]
          : []),
        '',
        `👤 مشتری: ${primary.customer?.fullName || 'مشتری'} (${primary.customer?.phone || '—'})`,
        `💈 سالن: ${primary.barber?.salonName || '—'}`,
        `✂️ آرایشگر: ${primary.barber?.user?.fullName || '—'} (${primary.barber?.user?.phone || '—'})`,
        `🧾 خدمات: ${serviceNames || '—'}`,
        `📆 تاریخ نوبت: ${formatJalaliDateVerbose(primary.date)}`,
        `⏰ ساعت شروع: ${toFaDigits(String(primary.time ?? '').slice(0, 5))}`,
        '',
        `🧾 شماره سفارش: ${payment.orderId}`,
        ...(payment.refNumber ? [`🔢 کد مرجع: ${payment.refNumber}`] : []),
        `🕒 زمان پرداخت: ${formatTehranDateTime(payment.paidAt ?? new Date())}`,
      ];

      await this.baleClient.broadcastToAdmins(lines.join('\n'));
    } catch (error: unknown) {
      this.logger.warn(
        `ارسال اعلان پرداخت بیعانه به بله ناموفق بود: ${this.describeError(error)}`,
      );
    }
  }

  /**
   * ۴) اعلان پرداخت موفق خرید اشتراک توسط آرایشگر
   */
  async notifySubscriptionPurchased(
    payment: Payment,
    planId: string,
  ): Promise<void> {
    if (!this.baleClient.isEnabled()) return;

    try {
      const [user, plan] = await Promise.all([
        this.userRepo.findOne({
          where: { id: payment.userId },
          relations: { barberProfile: true },
        }),
        this.planRepo.findOne({ where: { id: planId } }),
      ]);

      const planLabel = plan?.name || payment.description || 'اشتراک منشیم';

      const lines = [
        '✅ پرداخت موفق جدید',
        DIVIDER,
        `📌 بابت پرداخت: خرید اشتراک (${planLabel})`,
        `💳 مبلغ پرداختی: ${formatToman(payment.amount)}`,
        ...(plan
          ? [
              `⏳ مدت اعتبار: ${formatCount(plan.durationDays)} روز`,
              `✉️ اعتبار پیامک: ${formatCount(plan.smsCount)} پیامک`,
            ]
          : []),
        '',
        `👤 خریدار: ${user?.fullName || `کاربر #${payment.userId}`}`,
        `💈 سالن: ${user?.barberProfile?.salonName || '—'}`,
        `📱 موبایل: ${user?.phone || '—'}`,
        '',
        `🧾 شماره سفارش: ${payment.orderId}`,
        ...(payment.refNumber ? [`🔢 کد مرجع: ${payment.refNumber}`] : []),
        `🕒 زمان پرداخت: ${formatTehranDateTime(payment.paidAt ?? new Date())}`,
      ];

      await this.baleClient.broadcastToAdmins(lines.join('\n'));
    } catch (error: unknown) {
      this.logger.warn(
        `ارسال اعلان خرید اشتراک به بله ناموفق بود: ${this.describeError(error)}`,
      );
    }
  }

  /**
   * ۵) اعلان پرداخت موفق خرید پکیج صفحهٔ اختصاصی آرایشگاه (سئو)
   */
  async notifyPublicPagePurchased(payment: Payment): Promise<void> {
    if (!this.baleClient.isEnabled()) return;

    try {
      const user = await this.userRepo.findOne({
        where: { id: payment.userId },
        relations: { barberProfile: true },
      });
      const profile =
        user?.barberProfile ??
        (await this.barberProfileRepo.findOne({
          where: { userId: payment.userId },
        }));

      const lines = [
        '✅ پرداخت موفق جدید',
        DIVIDER,
        '📌 بابت پرداخت: خرید پکیج صفحه اختصاصی آرایشگاه',
        `💳 مبلغ پرداختی: ${formatToman(payment.amount)}`,
        '',
        `👤 آرایشگر: ${user?.fullName || `کاربر #${payment.userId}`}`,
        `💈 سالن: ${profile?.salonName || '—'}`,
        `📱 موبایل: ${user?.phone || '—'}`,
        '',
        `🧾 شماره سفارش: ${payment.orderId}`,
        ...(payment.refNumber ? [`🔢 کد مرجع: ${payment.refNumber}`] : []),
        `🕒 زمان پرداخت: ${formatTehranDateTime(payment.paidAt ?? new Date())}`,
      ];

      await this.baleClient.broadcastToAdmins(lines.join('\n'));
    } catch (error: unknown) {
      this.logger.warn(
        `ارسال اعلان خرید صفحه اختصاصی به بله ناموفق بود: ${this.describeError(error)}`,
      );
    }
  }

  /**
   * ۶) اعلان پرداخت موفق شارژ آنلاین کیف پول
   */
  async notifyWalletCharged(payment: Payment): Promise<void> {
    if (!this.baleClient.isEnabled()) return;

    try {
      const user = await this.userRepo.findOne({
        where: { id: payment.userId },
        relations: { barberProfile: true },
      });

      const lines = [
        '✅ پرداخت موفق جدید',
        DIVIDER,
        '📌 بابت پرداخت: شارژ آنلاین کیف پول',
        `💳 مبلغ پرداختی: ${formatToman(payment.amount)}`,
        '',
        `👤 کاربر: ${user?.fullName || `کاربر #${payment.userId}`}`,
        ...(user?.barberProfile?.salonName
          ? [`💈 سالن: ${user.barberProfile.salonName}`]
          : []),
        `📱 موبایل: ${user?.phone || '—'}`,
        '',
        `🧾 شماره سفارش: ${payment.orderId}`,
        ...(payment.refNumber ? [`🔢 کد مرجع: ${payment.refNumber}`] : []),
        `🕒 زمان پرداخت: ${formatTehranDateTime(payment.paidAt ?? new Date())}`,
      ];

      await this.baleClient.broadcastToAdmins(lines.join('\n'));
    } catch (error: unknown) {
      this.logger.warn(
        `ارسال اعلان شارژ کیف پول به بله ناموفق بود: ${this.describeError(error)}`,
      );
    }
  }

  /**
   * ۷) اعلان ثبت‌نام آرایشگر جدید (جهت بررسی و تایید در پنل مدیریت)
   */
  async notifyBarberRegistered(userId: number): Promise<void> {
    if (!this.baleClient.isEnabled() || !userId) return;

    try {
      const user = await this.userRepo.findOne({
        where: { id: userId },
        relations: {
          barberProfile: {
            city: true,
            province: true,
          },
        },
      });

      const profile =
        user?.barberProfile ??
        (await this.barberProfileRepo.findOne({
          where: { userId },
          relations: { city: true, province: true },
        }));

      if (!user && !profile) return;

      const barberName = user?.fullName?.trim() || `کاربر #${userId}`;
      const salonName = profile?.salonName?.trim() || '—';
      const phone = user?.phone || '—';
      const activityType = profile?.activityType
        ? ACTIVITY_TYPE_LABELS[profile.activityType] || profile.activityType
        : '—';
      const locationParts = [
        profile?.province?.name ? `استان ${profile.province.name}` : null,
        profile?.city?.name ? `شهر ${profile.city.name}` : null,
      ].filter(Boolean);

      const lines = [
        '🆕 ثبت‌نام آرایشگر جدید (در انتظار تایید)',
        DIVIDER,
        `👤 آرایشگر: ${barberName}`,
        `💈 نام سالن: ${salonName}`,
        `✂️ نوع فعالیت: ${activityType}`,
        `📱 موبایل: ${phone}`,
        ...(locationParts.length
          ? [`📍 موقعیت: ${locationParts.join('، ')}`]
          : []),
        ...(profile?.address?.trim()
          ? [`🏠 آدرس: ${profile.address.trim()}`]
          : []),
        `🕒 زمان ثبت‌نام: ${formatTehranDateTime(profile?.createdAt ?? new Date())}`,
        '',
        '⚠️ جهت بررسی و تایید پروفایل به پنل مدیریت مراجعه کنید.',
      ];

      await this.baleClient.broadcastToAdmins(lines.join('\n'));
    } catch (error: unknown) {
      this.logger.warn(
        `ارسال اعلان ثبت‌نام آرایشگر به بله ناموفق بود: ${this.describeError(error)}`,
      );
    }
  }

  /**
   * ۸) اعلان ویرایش پروفایل آرایشگر (جهت بررسی و تایید تغییرات در پنل مدیریت)
   */
  async notifyBarberProfileEdited(params: {
    userId: number;
    changedFields?: string[];
    isApprovedBarber?: boolean;
  }): Promise<void> {
    if (!this.baleClient.isEnabled() || !params.userId) return;

    try {
      const user = await this.userRepo.findOne({
        where: { id: params.userId },
        relations: {
          barberProfile: {
            city: true,
            province: true,
          },
        },
      });

      const profile =
        user?.barberProfile ??
        (await this.barberProfileRepo.findOne({
          where: { userId: params.userId },
          relations: { city: true, province: true },
        }));

      if (!user && !profile) return;

      const currentName = user?.fullName?.trim() || `کاربر #${params.userId}`;
      const pendingName = profile?.pendingChanges?.fullName?.trim();
      const barberLabel =
        pendingName && pendingName !== currentName
          ? `${currentName} (پیشنهادی: ${pendingName})`
          : currentName;

      const currentSalon = profile?.salonName?.trim() || '—';
      const pendingSalon = profile?.pendingChanges?.salonName?.trim();
      const salonLabel =
        pendingSalon && pendingSalon !== currentSalon
          ? `${currentSalon} (پیشنهادی: ${pendingSalon})`
          : currentSalon;

      const phone = user?.phone || '—';
      const changedSummary = params.changedFields?.length
        ? params.changedFields.join('، ')
        : 'اطلاعات پروفایل';

      const lines = [
        '✏️ ویرایش پروفایل آرایشگر (در انتظار تایید)',
        DIVIDER,
        `👤 آرایشگر: ${barberLabel}`,
        `💈 سالن: ${salonLabel}`,
        `📱 موبایل: ${phone}`,
        `📝 بخش‌های ویرایش‌شده: ${changedSummary}`,
        `🕒 زمان ثبت ویرایش: ${formatTehranDateTime(new Date())}`,
        '',
        ...(params.isApprovedBarber
          ? [
              'ℹ️ نسخهٔ تاییدشدهٔ قبلی همچنان برای کاربران فعال است و پس از تایید شما جایگزین می‌شود.',
            ]
          : []),
        '⚠️ جهت بررسی و تایید تغییرات به پنل مدیریت مراجعه کنید.',
      ];

      await this.baleClient.broadcastToAdmins(lines.join('\n'));
    } catch (error: unknown) {
      this.logger.warn(
        `ارسال اعلان ویرایش پروفایل آرایشگر به بله ناموفق بود: ${this.describeError(error)}`,
      );
    }
  }

  /**
   * ۹) اعلان ثبت تیکت پشتیبانی جدید توسط کاربر
   */
  async notifyTicketCreated(params: {
    ticketId: string;
    userId: number;
    subject: string;
    department?: string | null;
    priority?: string | null;
    message?: string | null;
    createdAt?: Date | string | null;
  }): Promise<void> {
    if (!this.baleClient.isEnabled() || !params?.ticketId) return;

    try {
      const user = params.userId
        ? await this.userRepo.findOne({
            where: { id: params.userId },
            relations: { barberProfile: true },
          })
        : null;

      const userName =
        user?.fullName?.trim() ||
        (params.userId ? `کاربر #${params.userId}` : 'کاربر مهمان');
      const phone = user?.phone || '—';
      const salonName = user?.barberProfile?.salonName?.trim() || '—';
      const department =
        TICKET_DEPARTMENT_LABELS[String(params.department ?? '')] || 'عمومی';
      const priority =
        TICKET_PRIORITY_LABELS[String(params.priority ?? '')] || 'معمولی';

      const rawMessage = String(params.message ?? '').trim();
      const messagePreview =
        rawMessage.length > TICKET_MESSAGE_PREVIEW_LENGTH
          ? `${rawMessage.slice(0, TICKET_MESSAGE_PREVIEW_LENGTH).trimEnd()}…`
          : rawMessage;

      const lines = [
        '🎫 تیکت پشتیبانی جدید ثبت شد',
        DIVIDER,
        `👤 کاربر: ${userName}`,
        `📱 موبایل: ${phone}`,
        `💈 سالن: ${salonName}`,
        '',
        `📌 موضوع: ${String(params.subject ?? '').trim() || '—'}`,
        `🗂 دپارتمان: ${department}`,
        `⚡ اولویت: ${priority}`,
        ...(messagePreview ? ['', `💬 متن پیام: ${messagePreview}`] : []),
        '',
        `🆔 شناسه تیکت: ${params.ticketId}`,
        `🕒 زمان ثبت: ${formatTehranDateTime(params.createdAt ?? new Date())}`,
        '',
        '⚠️ جهت بررسی و پاسخ به پنل مدیریت مراجعه کنید.',
      ];

      await this.baleClient.broadcastToAdmins(lines.join('\n'));
    } catch (error: unknown) {
      this.logger.warn(
        `ارسال اعلان تیکت جدید به بله ناموفق بود: ${this.describeError(error)}`,
      );
    }
  }

  /**
   * ۱۰) اعلان «بازپرداخت مشتری در انتظار واریز دستی»
   *
   * هر بار که با لغو/ردِ پرداخت، پولی در صف بازپرداخت دستی مشتری قرار
   * می‌گیرد، ادمین‌ها در بله خبردار می‌شوند تا بدانند «ما باید بپردازیم»
   * و واریز دستی را فراموش نکنند. (نمایش همین موارد در پنل ادمین:
   * کارت «پرداختی به مشتریان» در صفحهٔ تراکنش‌ها.)
   */
  async notifyCustomerRefundQueued(
    params: CustomerRefundQueuedPayload,
  ): Promise<void> {
    if (!this.baleClient.isEnabled()) return;

    try {
      const customer = await this.userRepo.findOne({
        where: { id: params.customerUserId },
      });
      const customerName =
        customer?.fullName?.trim() || `کاربر #${params.customerUserId}`;
      const phone = customer?.phone ? toFaDigits(customer.phone) : '—';

      let salonName = '—';
      if (params.barberUserId) {
        const barber = await this.barberProfileRepo.findOne({
          where: { userId: params.barberUserId },
        });
        salonName = barber?.salonName?.trim() || '—';
      }

      const lines = [
        '🔴 بازپرداخت مشتری در انتظار واریز دستی',
        DIVIDER,
        `👤 مشتری: ${customerName}`,
        `📱 موبایل: ${phone}`,
        `💈 سالن: ${salonName}`,
        '',
        `💵 مبلغ بازپرداخت: ${formatToman(params.amount)}`,
        `🎫 رزرو: ${params.bookingId}`,
        ...(params.paymentId ? [`💳 شناسه پرداخت: ${params.paymentId}`] : []),
        `🕒 زمان ثبت: ${formatTehranDateTime(new Date())}`,
        '',
        '⚠️ این مبلغ هنوز دستی واریز نشده است؛ در پنل ادمین ← تراکنش‌ها قابل پیگیری است.',
      ];

      await this.baleClient.broadcastToAdmins(lines.join('\n'));
    } catch (error: unknown) {
      this.logger.warn(
        `ارسال اعلان بازپرداخت مشتری به بله ناموفق بود: ${this.describeError(error)}`,
      );
    }
  }

  /**
   * ۱۱) اعلان «کمپین پیامک گروهی باشگاه در انتظار تأیید»
   *
   * جریان محصول: آرایشگر مشتریان و متن را انتخاب می‌کند و کمپین با
   * `status='pending'` ثبت می‌شود؛ **هیچ پیامکی** تا تأیید ادمین ارسال
   * نمی‌شود (`SmsCampaignsAdminController.approve`). تا امروز ادمین فقط
   * اگر اتفاقی صفحهٔ «ارسال پیامک» را باز می‌کرد می‌فهمید درخواستی مانده
   * است؛ یعنی درخواست کاربر می‌توانست روزها بی‌پاسخ بماند.
   *
   * ⚠️ هزینهٔ واقعی هم گزارش می‌شود (`segments × recipients`) چون همین عدد
   * است که در تأیید از سهمیهٔ آرایشگر کسر می‌شود و ادمین باید پیش از
   * تأیید بداند چه چیزی مصرف می‌شود.
   */
  async notifySmsCampaignPendingApproval(
    params: SmsCampaignPendingApprovalPayload,
  ): Promise<void> {
    if (!this.baleClient.isEnabled() || !params?.campaignId) return;

    try {
      /*
       * `SmsCampaignService` این متد را با `void` (بدون await) صدا می‌زند و
       * خطای تایپ‌اسکریپت را هم با `.catch` می‌گیرد؛ پس هر خطای شبکه/دیتابیس
       * فقط لاگ می‌شود و ثبت کمپین هرگز به‌خاطر شکست اعلان برنمی‌گردد.
       */
      const user = await this.userRepo.findOne({
        where: { id: params.barberUserId },
        relations: { barberProfile: true },
      });

      const barberName =
        user?.fullName?.trim() || `کاربر #${params.barberUserId}`;
      const salonName = user?.barberProfile?.salonName?.trim() || '—';
      const phone = user?.phone || '—';

      const segments = Math.max(1, Number(params.segmentsPerMessage) || 1);
      const recipients = Math.max(0, Number(params.recipientCount) || 0);
      const totalSms = segments * recipients;

      const rawMessage = String(params.message ?? '').trim();
      const messagePreview =
        rawMessage.length > SMS_CAMPAIGN_MESSAGE_PREVIEW_LENGTH
          ? `${rawMessage.slice(0, SMS_CAMPAIGN_MESSAGE_PREVIEW_LENGTH).trimEnd()}…`
          : rawMessage;

      const lines = [
        '📨 درخواست ارسال پیامک گروهی (در انتظار تأیید)',
        DIVIDER,
        `👤 آرایشگر: ${barberName}`,
        `💈 سالن: ${salonName}`,
        `📱 موبایل: ${phone}`,
        '',
        `👥 تعداد گیرنده: ${formatCount(recipients)} نفر`,
        `✂️ تعداد بخش هر پیامک: ${formatCount(segments)}`,
        `💳 مصرف سهمیه در صورت تأیید: ${formatCount(totalSms)} پیامک`,
        ...(messagePreview ? ['', `💬 متن پیامک: ${messagePreview}`] : []),
        '',
        `🆔 شناسه کمپین: ${params.campaignId}`,
        `🕒 زمان ثبت: ${formatTehranDateTime(new Date())}`,
        '',
        '⚠️ تا تأیید شما هیچ پیامکی ارسال نمی‌شود؛ جهت بررسی به پنل مدیریت ← ارسال پیامک مراجعه کنید.',
      ];

      await this.baleClient.broadcastToAdmins(lines.join('\n'));
    } catch (error: unknown) {
      this.logger.warn(
        `ارسال اعلان کمپین پیامک در انتظار تأیید به بله ناموفق بود: ${this.describeError(error)}`,
      );
    }
  }

  /**
   * ۱۲) اعلان «نظر مشتری در انتظار تأیید»
   *
   * نظرها با `status='pending'` ذخیره می‌شوند و تا تأیید ادمین در صفحهٔ
   * عمومی آرایشگاه دیده نمی‌شوند (`BarberReviewAdminController.moderate`).
   * بدون این اعلان، صف بررسی نظرات بی‌صدا پر می‌شد و مشتری‌ها فکر
   * می‌کردند نظرشان ثبت نشده است.
   */
  async notifyReviewPendingApproval(
    params: BarberReviewPendingApprovalPayload,
  ): Promise<void> {
    if (!this.baleClient.isEnabled() || !params?.reviewId) return;

    try {
      const customer = await this.userRepo.findOne({
        where: { id: params.customerUserId },
      });

      const customerName =
        customer?.fullName?.trim() || `کاربر #${params.customerUserId}`;
      const customerPhone = customer?.phone || '—';

      // ⚠️ `barberId` روی نظر، شناسهٔ **پروفایل** است نه userId؛ جست‌وجو با
      // userId هیچ‌وقت نتیجه نمی‌داد و نام سالن همیشه «—» می‌ماند.
      const profile = await this.barberProfileRepo.findOne({
        where: { id: params.barberProfileId },
        relations: { user: true },
      });
      const salonName = profile?.salonName?.trim() || '—';
      const barberName = profile?.user?.fullName?.trim() || '—';

      const rating = Math.max(1, Math.min(5, Number(params.rating) || 1));
      const rawComment = String(params.comment ?? '').trim();
      const commentPreview =
        rawComment.length > REVIEW_COMMENT_PREVIEW_LENGTH
          ? `${rawComment.slice(0, REVIEW_COMMENT_PREVIEW_LENGTH).trimEnd()}…`
          : rawComment;

      const lines = [
        '⭐ نظر جدید در انتظار تأیید',
        DIVIDER,
        `👤 مشتری: ${customerName}`,
        `📱 موبایل: ${customerPhone}`,
        '',
        `💈 سالن: ${salonName}`,
        `✂️ آرایشگر: ${barberName}`,
        `🌟 امتیاز: ${toFaDigits(String(rating))} از ۵`,
        ...(commentPreview ? ['', `💬 متن نظر: ${commentPreview}`] : []),
        '',
        `🆔 شناسه نظر: ${params.reviewId}`,
        `🕒 زمان ثبت: ${formatTehranDateTime(new Date())}`,
        '',
        '⚠️ تا تأیید شما این نظر در صفحهٔ عمومی نمایش داده نمی‌شود؛ پنل مدیریت ← نظرات.',
      ];

      await this.baleClient.broadcastToAdmins(lines.join('\n'));
    } catch (error: unknown) {
      this.logger.warn(
        `ارسال اعلان نظر در انتظار تأیید به بله ناموفق بود: ${this.describeError(error)}`,
      );
    }
  }

  private describeError(error: unknown): string {
    if (error instanceof Error) return error.message;
    return String(error);
  }

  private parseJson(raw?: string | null): Record<string, unknown> | null {
    if (!raw) return null;
    try {
      const parsed: unknown = JSON.parse(raw);
      return parsed && typeof parsed === 'object'
        ? (parsed as Record<string, unknown>)
        : null;
    } catch {
      return null;
    }
  }

  private toPositiveNumber(value: unknown): number | null {
    const num = Number(value);
    return Number.isFinite(num) && num > 0 ? num : null;
  }

  private toNonNegativeNumber(value: unknown): number | null {
    if (value === null || value === undefined || value === '') return null;
    const num = Number(value);
    return Number.isFinite(num) && num >= 0 ? num : null;
  }
}
