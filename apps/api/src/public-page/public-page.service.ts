import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { BarberService } from 'src/barber/barber.service';
import { BarberProfile } from 'src/barber/entities/barber.entity';
import {
  ACTIVE_BOOKING_STATUSES,
  Booking,
} from 'src/booking/entities/booking.entity';
import { isRuntimeFlagEnabled } from 'src/common/config/runtime-flags';
import { isDuplicateEntryError } from 'src/common/utils/db-error.util';
import {
  DEFAULT_FRONT_ORIGIN,
  resolvePublicOrigin,
} from 'src/common/utils/public-url.util';
import {
  Payment,
  PaymentPurpose,
  PaymentStatus,
} from 'src/payment/entities/payment.entity';
import {
  NOT_REFUNDED_PARAMS,
  notRefundedCondition,
} from 'src/payment/payment-ledger';
import { Referral } from 'src/referral/entities/referral.entity';
import {
  PUBLIC_PAGE_PLAN_TYPE,
  PUBLIC_PAGE_PURCHASE_PLAN_KEYS,
  SMS_PLAN_TYPE,
} from 'src/subscription/constants';
import { SubscriptionPlan } from 'src/subscription/entities/subscription-plan.entity';
import { UserSubscription } from 'src/subscription/entities/user-subscription.entity';
import {
  PublicPageSubscriptionSummary,
  summarizePublicPageSubscriptions,
} from 'src/subscription/public-page-subscription-summary';
import { UserSubscriptionService } from 'src/subscription/user-subscription.service';
import { Brackets, In, IsNull, Repository, SelectQueryBuilder } from 'typeorm';

import {
  DiscountApplicableTo,
  DiscountTarget,
  PUBLIC_PAGE_DISCOUNT_BASE_PRICE_TOMANS,
  PublicPageActivationReason,
  REFERRAL_PUBLIC_PAGE_DISCOUNT_PERCENT,
} from './constants';
import {
  assertDiscountPlansValid,
  isPlanAllowedByDiscount,
  normalizeApplicablePlanIds,
  planMismatchMessage,
} from './discount-plan-scope.util';
import {
  assertDiscountDateRange,
  parseDiscountDate,
} from './discount-validity.util';
import { CreatePublicPageDiscountDto } from './dto/create-public-page-discount.dto';
import { UpdatePublicPageDiscountDto } from './dto/update-public-page-discount.dto';
import { BarberPublicPagePurchase } from './entities/barber-public-page-purchase.entity';
import { PublicPageDiscount } from './entities/public-page-discount.entity';
import { PublicPageDiscountUsage } from './entities/public-page-discount-usage.entity';
import { validatePublicPageSlug } from './slug.util';

export interface PublicPageStatus {
  isActive: boolean;
  reason: PublicPageActivationReason | null;
  /** اسلاگ یکتای انتخاب‌شده توسط آرایشگر */
  slug: string | null;
  /**
   * آیا اسلاگ قفل شده است؟ (اسلاگ فقط **یک بار** قابل ثبت است و پس از ثبت
   * به‌دلیل حفظ آدرس و رتبهٔ سئو قابل تغییر نیست)
   */
  isSlugLocked: boolean;
  /** آدرس صفحهٔ عمومی آرایشگر در سایت؛ فقط پس از فعال‌سازی و ثبت اسلاگ مقدار دارد */
  publicUrl: string | null;
  /**
   * آیا پروفایل آرایشگر تایید شده است؟ صفحهٔ عمومی حتی با خرید پکیج هم تا
   * زمانی که پروفایل تایید نشده باشد در دسترس عموم نیست (۴۰۴ می‌دهد).
   */
  isApproved: boolean;
  /** وضعیت نمایش عمومی مستقل از خرید صفحه و تأیید پروفایل است. */
  isPubliclyVisible: boolean;
  /** آیا خرید صفحه برای این آرایشگر مشمول تخفیف ویژهٔ ثبت‌نام با کد معرف است؟ */
  hasReferralDiscount: boolean;
  /**
   * اشتراک فعال «پروفایل اختصاصی» (دورهٔ رایگان، مهلت انتقالی یا پلن تمدید
   * پولی). تنها مسیر فعال‌سازی صفحه همین است.
   *
   * `endDate` پایان **همین** دوره است؛ برای تاریخ انقضای نمایشی (مجموع
   * زنجیرهٔ تمدیدها) از `stackedEndDate` استفاده کنید.
   */
  subscription: PublicPageSubscriptionSummary | null;
  /**
   * آخرین اشتراک پروفایل اختصاصیِ کاربر (هر وضعیت) — فقط وقتی اشتراک فعالی
   * وجود ندارد پر می‌شود؛ داشبورد با آن «منقضی‌شده + تاریخ پایان» را نشان
   * می‌دهد به‌جای یک وضعیت خالی. وقتی اشتراک فعال هست `null` است.
   */
  lastSubscription: PublicPageSubscriptionSummary | null;
}

export interface SlugAvailabilityResult {
  slug: string;
  valid: boolean;
  available: boolean;
  isCurrentUser: boolean;
  reason: string;
}

interface ActivationState {
  isActive: boolean;
  reason: PublicPageActivationReason | null;
  subscription: UserSubscription | null;
}

interface DirectoryRow {
  barberProfileId: string;
  updatedAt: Date | string | null;
}

/**
 * پیام خطای مشترکِ «اسلاگ فقط یک بار» — هم در API و هم در متن خطای فرانت
 * استفاده می‌شود تا پیام یکسان بماند.
 */
export const PUBLIC_PAGE_SLUG_LOCKED_MESSAGE =
  'آدرس اختصاصی (اسلاگ) صفحهٔ شما قبلاً ثبت شده و قابل تغییر نیست؛ اسلاگ فقط یک بار قابل انتخاب است و تغییر آن به رتبهٔ سئوی صفحه آسیب می‌زند. در صورت نیاز به اصلاح، با پشتیبانی تماس بگیرید.';

type PublicPageProfileRow = Pick<
  BarberProfile,
  'id' | 'userId' | 'isApproved' | 'isPubliclyVisible' | 'salonName' | 'slug'
>;

function toDate(value: unknown): Date | null {
  if (!value) return null;
  if (value instanceof Date) return value;
  if (typeof value === 'number' || typeof value === 'string') {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
  }
  return null;
}

@Injectable()
export class PublicPageService implements OnModuleInit {
  private readonly logger = new Logger(PublicPageService.name);

  constructor(
    @InjectRepository(BarberPublicPagePurchase)
    private readonly purchaseRepo: Repository<BarberPublicPagePurchase>,

    @InjectRepository(PublicPageDiscount)
    private readonly discountRepo: Repository<PublicPageDiscount>,

    @InjectRepository(BarberProfile)
    private readonly profileRepo: Repository<BarberProfile>,

    @InjectRepository(Booking)
    private readonly bookingRepo: Repository<Booking>,

    @InjectRepository(Referral)
    private readonly referralRepo: Repository<Referral>,

    private readonly barberService: BarberService,
    private readonly configService: ConfigService,
    private readonly userSubscriptionService: UserSubscriptionService,

    /** پلن‌های اشتراک — قیمتِ واقعیِ پلن برای استعلام/اعتبارسنجی کد تخفیف. */
    @InjectRepository(SubscriptionPlan)
    private readonly planRepo: Repository<SubscriptionPlan>,

    /** ردیف‌های مصرف موفق کدها (سهمیهٔ کل/هر کاربر). */
    @InjectRepository(PublicPageDiscountUsage)
    private readonly discountUsageRepo: Repository<PublicPageDiscountUsage>,
  ) {}

  /**
   * هنگام بوت، کاربران قبلی بدون ردیف اشتراک را تکمیل می‌کنیم. انتقال
   * خریداران قدیمی طبق فلگ startup و backfill دورهٔ رایگان مستقل از آن است.
   * هر دو مسیر idempotent هستند؛ در صورت خطای گذرا، بوت بعدی دوباره تلاش می‌کند.
   */
  async onModuleInit() {
    /**
     * انتقال خریداران قدیمی، مانند سایر داده‌سازی‌های راه‌اندازی، فقط با
     * ENABLE_STARTUP_DATA_TASKS اجرا می‌شود.
     */
    if (isRuntimeFlagEnabled('ENABLE_STARTUP_DATA_TASKS')) {
      try {
        await this.grantLegacyPublicPageAccess();
      } catch (error) {
        this.logger.error(
          `انتقال خریداران قبلی صفحهٔ اختصاصی انجام نشد: ${String(error)}`,
        );
      }
    }

    /**
     * تکمیل دورهٔ رایگان برای کاربران قدیمی یک کارِ ضروری و idempotent است،
     * نه seed اختیاری. مستقل از فلگ seed اجرا می‌شود؛ اگر پلن trial موجود
     * نباشد، UserSubscriptionService آن را با کلید یکتا ایجاد می‌کند.
     */
    try {
      await this.userSubscriptionService.backfillFreePublicPageTrialForExistingBarbers();
    } catch (error) {
      this.logger.error(
        `تکمیل دورهٔ رایگان صفحهٔ اختصاصی برای آرایشگرهای قبلی انجام نشد: ${String(
          error,
        )}`,
      );
    }
  }

  /**
   * تکمیل دستیِ دورهٔ رایگان صفحهٔ اختصاصی برای آرایشگرهای ثبت‌نام‌کردهٔ قبلی
   * (همان کاری که هنگام بوت خودکار انجام می‌شود). برای ادمین تا بتواند
   * بدون ری‌استارت، اول بشمارد (`dryRun=true`) و بعد اجرا کند.
   */
  async backfillFreePublicPageTrial(options?: { dryRun?: boolean }) {
    return this.userSubscriptionService.backfillFreePublicPageTrialForExistingBarbers(
      options,
    );
  }

  private publicUrl(slug: string) {
    // فقط origin استفاده می‌شود تا مقدار اضافه‌ای مثل `/panel` در FRONTEND_URL
    // باعث تولید لینک اشتباه نشود.
    const frontUrl = resolvePublicOrigin({
      configured: this.configService.get<string>('FRONT_URL'),
      fallback: DEFAULT_FRONT_ORIGIN,
      isProduction: process.env.NODE_ENV === 'production',
    }).origin;

    // آدرس **کانونیکال** صفحهٔ عمومی آرایشگر: `/provider/[slug]`.
    //
    // پیش‌تر اینجا `/barber/{slug}` ساخته می‌شد؛ مسیرِ بازنشسته‌ای که
    // `proxy.ts` در فرانت با ۳۰۱ به `/provider` می‌فرستد. یعنی همان لینکی که
    // آرایشگر از داشبورد کپی می‌کرد (و طبق آموزش سایت در بایوی اینستاگرام
    // می‌گذاشت) یک ریدایرکت بود، نه آدرس کانونیکال. اکنون رشتهٔ تولیدشده
    // با canonical و sitemap یکی است.
    return `${frontUrl}/provider/${encodeURIComponent(slug)}`;
  }

  /** پروفایل آرایشگر را بر اساس شناسهٔ کاربری پیدا می‌کند. */
  private async findProfileByUserId(
    userId: number,
  ): Promise<PublicPageProfileRow | null> {
    return this.profileRepo.findOne({
      where: { userId },
      select: {
        id: true,
        userId: true,
        isApproved: true,
        isPubliclyVisible: true,
        salonName: true,
        slug: true,
      },
    });
  }

  /** پروفایل آرایشگر را بر اساس اسلاگ پیدا می‌کند. */
  private async findProfileBySlug(
    slug: string,
  ): Promise<PublicPageProfileRow | null> {
    return this.profileRepo.findOne({
      where: { slug },
      select: {
        id: true,
        userId: true,
        isApproved: true,
        isPubliclyVisible: true,
        salonName: true,
        slug: true,
      },
    });
  }

  /**
   * شرط واحد «رزرو موفقِ پرداخت‌شده در درگاه» (هم‌راستا با امور مالی):
   *  ۱. وضعیت نوبت لغو یا رد نشده باشد (`ACTIVE_BOOKING_STATUSES`)؛
   *  ۲. پرداخت آنلاین یا بیعانه روی نوبت ثبت شده باشد؛
   *  ۳. یک رکورد `Payment` موفق (`PAID`) و برگشت‌نخورده برای این نوبت در درگاه
   *     ثبت شده باشد (`notRefundedCondition`).
   */
  private applySuccessfulGatewayPaidBookingsFilter(
    qb: SelectQueryBuilder<Booking>,
  ): SelectQueryBuilder<Booking> {
    const paidGatewaySubQuery = qb
      .subQuery()
      .select('1')
      .from(Payment, 'gatewayPayment')
      .where('gatewayPayment.purpose = :bookingPaymentPurpose')
      .andWhere('gatewayPayment.status = :paidPaymentStatus')
      .andWhere(
        "(gatewayPayment.purposeId = booking.id OR gatewayPayment.metadata LIKE CONCAT('%', booking.id, '%'))",
      )
      .andWhere(
        notRefundedCondition('gatewayPayment.id', 'gatewayPayment.metadata'),
      )
      .getQuery();

    return qb
      .andWhere('booking.status IN (:...activeBookingStatuses)', {
        activeBookingStatuses: ACTIVE_BOOKING_STATUSES,
      })
      .andWhere(
        new Brackets(paidQb => {
          paidQb
            .where('booking.depositPaidAt IS NOT NULL')
            .orWhere('booking.onlinePaidAt IS NOT NULL');
        }),
      )
      .andWhere(`EXISTS ${paidGatewaySubQuery}`, {
        bookingPaymentPurpose: PaymentPurpose.BOOKING,
        paidPaymentStatus: PaymentStatus.PAID,
        ...NOT_REFUNDED_PARAMS,
      });
  }

  /** تعداد رزروهای موفقِ پرداخت‌شده در درگاه برای یک آرایشگر (تجمعی). */
  /** تعداد رزروهای موفقِ پرداخت‌شده برای مصرف در منطق پاداش معرف نیز استفاده می‌شود. */
  async countSuccessfulPaidBookings(barberProfileId: string) {
    const qb = this.bookingRepo
      .createQueryBuilder('booking')
      .where('booking.barberId = :barberProfileId', { barberProfileId });

    return this.applySuccessfulGatewayPaidBookingsFilter(qb).getCount();
  }

  /**
   * آیا کاربر پیش‌تر «پروفایل اختصاصی» را خریده است؟
   *
   * فقط برای پاداش دعوت‌های قبلی استفاده می‌شود (پکیج یک‌باره دیگر فروخته
   * نمی‌شود). رکوردهای خرید قبلی دست‌نخورده باقی می‌مانند.
   */
  async hasPurchasedPackageByUserId(userId: number): Promise<boolean> {
    const profile = await this.profileRepo.findOne({
      where: { userId },
      select: { id: true },
    });
    if (!profile) return false;

    return Boolean(
      await this.purchaseRepo.findOne({
        where: { barberProfileId: profile.id },
        select: { id: true },
      }),
    );
  }

  /**
   * تخفیف ۵۰٪ی خرید صفحهٔ اختصاصی برای کاربران دعوت‌شده.
   *
   * این تخفیف به‌صورت موقت غیرفعال است و فقط با feature flag
   * `ENABLE_REFERRAL_PUBLIC_PAGE_DISCOUNT` می‌تواند روشن شود. حتی در حالت
   * روشن هم فقط حساب‌هایی که واقعاً با کد معرف ثبت شده‌اند مشمول تخفیف
   * هستند.
   */
  async hasReferralDiscount(userId: number): Promise<boolean> {
    if (!isRuntimeFlagEnabled('ENABLE_REFERRAL_PUBLIC_PAGE_DISCOUNT', false)) {
      return false;
    }

    return (
      (await this.referralRepo.count({ where: { referredUserId: userId } })) > 0
    );
  }

  async getReferralDiscountQuote(userId: number) {
    if (!(await this.hasReferralDiscount(userId))) return null;

    const discountAmount = Math.round(
      (PUBLIC_PAGE_DISCOUNT_BASE_PRICE_TOMANS *
        REFERRAL_PUBLIC_PAGE_DISCOUNT_PERCENT) /
        100,
    );
    return {
      code: null,
      percentOff: REFERRAL_PUBLIC_PAGE_DISCOUNT_PERCENT,
      originalAmount: PUBLIC_PAGE_DISCOUNT_BASE_PRICE_TOMANS,
      discountAmount,
      amount: PUBLIC_PAGE_DISCOUNT_BASE_PRICE_TOMANS - discountAmount,
    };
  }

  /**
   * شرط فعال‌بودن صفحه: **فقط** اشتراک فعال «پروفایل اختصاصی».
   *
   * مسیرهای دائمی قبلی (خرید پکیج یک‌باره و ۳۰۰ رزرو موفق) حذف شده‌اند؛
   * خریداران قبلی با مهلت انتقالی ۶ ماهه به همین مدل اشتراک منتقل می‌شوند.
   */
  private async computeState(userId: number): Promise<ActivationState> {
    const subscription =
      await this.userSubscriptionService.getCurrentPublicPageSubscription(
        userId,
      );

    return {
      isActive: Boolean(subscription),
      reason: subscription ? 'SUBSCRIPTION' : null,
      subscription,
    };
  }

  /** وضعیت صفحهٔ عمومی برای آرایشگرِ جاری (از روی شناسهٔ کاربری). */
  async getStatusByUserId(userId: number): Promise<PublicPageStatus> {
    const profile = await this.findProfileByUserId(userId);
    return this.buildStatus(profile);
  }

  /** پلن‌های قابل انتخاب برای خرید/تمدید پروفایل اختصاصی. */
  getPublicPagePlans() {
    return this.userSubscriptionService.getPublicPagePlans();
  }

  private async buildStatus(
    profile: PublicPageProfileRow | null,
    precomputedState?: ActivationState,
  ): Promise<PublicPageStatus> {
    const base: PublicPageStatus = {
      isActive: false,
      reason: null,
      slug: null,
      isSlugLocked: false,
      publicUrl: null,
      isApproved: false,
      isPubliclyVisible: true,
      hasReferralDiscount: false,
      subscription: null,
      lastSubscription: null,
    };

    if (!profile) return base;

    const [state, hasReferralDiscount] = await Promise.all([
      precomputedState ?? this.computeState(profile.userId),
      this.hasReferralDiscount(profile.userId),
    ]);
    const slug = profile.slug?.trim() || null;
    const subscription = state.subscription;

    /*
     * «مجموع اعتبار» باید از زنجیرهٔ تمدیدها محاسبه شود، نه فقط ردیف جاری.
     *
     * هر خریدِ پلن روی اشتراک موجود یک ردیف تازه با `startDate = endDate`
     * دورهٔ قبل می‌سازد (دیتابیس درست جمع می‌زند). اما `getCurrent` فقط ردیفی
     * را می‌دهد که همین حالا فعال است؛ اگر فقط همان را خلاصه کنیم، کاربری که
     * یک ماه از اشتراکش مانده و پلن سه‌ماهه خریده «۱ ماه» می‌بیند نه «۴ ماه».
     * پس ردیف‌های هم‌نوع را می‌خوانیم و زنجیرهٔ پیوسته را جمع می‌زنیم.
     *
     * همین یک کوئری هم «آخرین اشتراک» را می‌دهد، پس در حالت غیرفعال هزینهٔ
     * اضافه‌ای نسبت به قبل ندارد.
     */
    const allRows =
      await this.userSubscriptionService.findPublicPageSubscriptionsForUsers([
        profile.userId,
      ]);
    const activeSummary = subscription
      ? summarizePublicPageSubscriptions(
          allRows.length > 0 ? allRows : [subscription],
        )
      : null;

    // فقط وقتی اشتراک فعالی نیست دنبال آخرین رکورد می‌گردیم (در حالت عادی
    // همان نتیجهٔ `allRows` بالا کافی است و داشبورد هزینهٔ اضافه نمی‌دهد).
    // خروجی برای هر دو حالت همان شکل `PublicPageSubscriptionSummary` است.
    let lastSubscription: PublicPageStatus['lastSubscription'] = null;
    if (!activeSummary) {
      lastSubscription = summarizePublicPageSubscriptions(allRows);
    }

    return {
      ...base,
      isActive: state.isActive,
      reason: state.reason,
      slug,
      isSlugLocked: Boolean(slug),
      publicUrl: state.isActive && slug ? this.publicUrl(slug) : null,
      isApproved: Boolean(profile.isApproved),
      isPubliclyVisible: profile.isPubliclyVisible !== false,
      hasReferralDiscount,
      subscription: activeSummary,
      lastSubscription,
    };
  }

  /** بررسی آزاد و معتبر بودن اسلاگ پیشنهادی برای آرایشگر جاری. */
  async checkSlugAvailability(
    userId: number,
    rawSlug: string,
  ): Promise<SlugAvailabilityResult> {
    const validation = validatePublicPageSlug(rawSlug);
    if (!validation.valid) {
      return {
        slug: validation.slug,
        valid: false,
        available: false,
        isCurrentUser: false,
        reason: validation.reason,
      };
    }

    const [myProfile, existing] = await Promise.all([
      this.findProfileByUserId(userId),
      this.profileRepo.findOne({
        where: { slug: validation.slug },
        select: { id: true, userId: true },
      }),
    ]);

    // آرایشگری که اسلاگش را ثبت کرده دیگر نمی‌تواند اسلاگ دیگری بردارد.
    const myCurrentSlug = myProfile?.slug?.trim() || null;
    if (myCurrentSlug && myCurrentSlug !== validation.slug) {
      return {
        slug: validation.slug,
        valid: true,
        available: false,
        isCurrentUser: false,
        reason: PUBLIC_PAGE_SLUG_LOCKED_MESSAGE,
      };
    }

    if (existing) {
      if (myProfile && existing.id === myProfile.id) {
        return {
          slug: validation.slug,
          valid: true,
          available: true,
          isCurrentUser: true,
          reason: 'این اسلاگ هم‌اکنون برای سالن شما ثبت شده است',
        };
      }

      return {
        slug: validation.slug,
        valid: true,
        available: false,
        isCurrentUser: false,
        reason: 'این اسلاگ قبلاً توسط سالن دیگری انتخاب شده است',
      };
    }

    return {
      slug: validation.slug,
      valid: true,
      available: true,
      isCurrentUser: false,
      reason: 'این اسلاگ آزاد و قابل ثبت است',
    };
  }

  /**
   * ثبت **یک‌بارهٔ** اسلاگ یکتا پس از فعال‌سازی صفحهٔ اختصاصی آرایشگر.
   *
   * چرا یک‌باره؟ آدرس عمومی `/provider/[slug]` مبنای ایندکس گوگل و لینک‌های
   * خارجی است؛ تغییر آن باعث از دست رفتن رتبهٔ سئو و ۴۰۴ شدن لینک‌های قبلی
   * می‌شود. بنابراین بعد از ثبت، تغییر اسلاگ از مسیر پنل ممکن نیست.
   * ثبت دوبارهٔ همان اسلاگ، عملیات بی‌اثر (idempotent) است.
   */
  async updateSlugByUserId(
    userId: number,
    rawSlug: string,
  ): Promise<PublicPageStatus> {
    const profile = await this.findProfileByUserId(userId);
    if (!profile) {
      throw new NotFoundException('پروفایل آرایشگر یافت نشد');
    }

    const state = await this.computeState(profile.userId);
    if (!state.isActive) {
      throw new BadRequestException(
        'صفحهٔ اختصاصی شما هنوز فعال نشده است؛ پس از فعال‌سازی می‌توانید اسلاگ ثبت کنید',
      );
    }

    const validation = validatePublicPageSlug(rawSlug);
    if (!validation.valid) {
      throw new BadRequestException(validation.reason);
    }

    const currentSlug = profile.slug?.trim() || null;

    // اسلاگ قبلاً ثبت شده است: فقط همان مقدار پذیرفته می‌شود (no-op) و هر
    // مقدار دیگری با خطای صریح رد می‌شود.
    if (currentSlug) {
      if (currentSlug === validation.slug) {
        return this.buildStatus(profile, state);
      }

      this.logger.warn(
        `Rejected public page slug change for barber user ${userId} ("${currentSlug}" -> "${validation.slug}")`,
      );
      throw new ConflictException(PUBLIC_PAGE_SLUG_LOCKED_MESSAGE);
    }

    const existing = await this.profileRepo.findOne({
      where: { slug: validation.slug },
      select: { id: true },
    });
    if (existing && existing.id !== profile.id) {
      throw new ConflictException(
        'این اسلاگ تکراری است و قبلاً توسط آرایشگر دیگری انتخاب شده است',
      );
    }

    try {
      // شرط `slug IS NULL` تضمین می‌کند حتی در درخواست‌های هم‌زمان هم اسلاگ
      // فقط یک بار نوشته شود (نوشتن دوم هیچ ردیفی را تغییر نمی‌دهد).
      const result = await this.profileRepo.update(
        { id: profile.id, slug: IsNull() },
        { slug: validation.slug },
      );

      if (result?.affected === 0) {
        throw new ConflictException(PUBLIC_PAGE_SLUG_LOCKED_MESSAGE);
      }
    } catch (error) {
      if (error instanceof ConflictException) {
        throw error;
      }
      if (isDuplicateEntryError(error)) {
        throw new ConflictException(
          'این اسلاگ تکراری است و قبلاً توسط آرایشگر دیگری انتخاب شده است',
        );
      }
      throw error;
    }

    profile.slug = validation.slug;
    this.logger.log(
      `Public page slug set to "${validation.slug}" (one-time) for barber user ${userId}`,
    );

    return this.buildStatus(profile, state);
  }

  private async resolveActivePublicPage(profile: PublicPageProfileRow) {
    const slug = profile.slug?.trim();
    if (!slug) {
      throw new NotFoundException('صفحهٔ اختصاصی این آرایشگاه فعال نیست');
    }

    // `findPublicOne` خودش شرط‌های تأیید/فعال‌بودن/نمایش عمومی را اعمال
    // می‌کند و در صورت عدم احراز، ۴۰۴ پرتاب می‌کند.
    const barber = await this.barberService.findPublicOne(profile.userId);

    // هم‌راستا با `getPublicDirectory()` (مبنای sitemap و صفحهٔ `/providers`):
    // صفحهٔ عمومی فقط وقتی ۲۰۰ می‌دهد که حداقل یک خدمت فعال داشته باشد.
    // `findPublicOne` این شرط را اعمال نمی‌کند (چون مسیر رزرو `/panel` هم
    // از همان متد استفاده می‌کند و نباید به‌خاطر نبود خدمت ۴۰۴ بدهد)، پس
    // اینجا بررسی می‌شود تا صفحهٔ «یتیم» ساخته نشود — صفحه‌ای که ایندکس‌پذیر
    // است ولی نه در sitemap هست و نه در فهرست، و محتوای نازکی (بدون بخش
    // خدمات) به گوگل ارائه می‌دهد.
    if (!Array.isArray(barber.services) || barber.services.length === 0) {
      throw new NotFoundException('صفحهٔ اختصاصی این آرایشگاه فعال نیست');
    }

    // تنها مسیر فعال‌سازی، اشتراک فعال «پروفایل اختصاصی» است.
    const subscription =
      await this.userSubscriptionService.getCurrentPublicPageSubscription(
        profile.userId,
      );

    if (!subscription) {
      throw new NotFoundException('صفحهٔ اختصاصی این آرایشگاه فعال نیست');
    }

    const reason: PublicPageActivationReason = 'SUBSCRIPTION';

    return {
      ...barber,
      slug,
      publicPage: {
        isActive: true,
        reason,
        slug,
        url: this.publicUrl(slug),
      },
    };
  }

  /**
   * پروفایل عمومی آرایشگر بر اساس اسلاگ (یا شناسهٔ عددی برای ریدایرکت به اسلاگ)؛
   * فقط در صورتی که هم واجد شرایطِ نمایش عمومی باشد، هم صفحهٔ عمومی‌اش فعال
   * شده باشد و هم آرایشگر اسلاگ ثبت کرده باشد. در غیر این صورت ۴۰۴ می‌دهد.
   */
  async getPublicBarberPage(identifier: string) {
    const trimmed = String(identifier ?? '').trim();
    if (!trimmed) {
      throw new NotFoundException('آرایشگاه یافت نشد');
    }

    if (/^\d+$/.test(trimmed)) {
      const numericId = Number(trimmed);
      if (!Number.isSafeInteger(numericId) || numericId < 1) {
        throw new NotFoundException('آرایشگاه یافت نشد');
      }
      const profile = await this.findProfileByUserId(numericId);
      if (!profile) {
        throw new NotFoundException('آرایشگاه یافت نشد');
      }
      return this.resolveActivePublicPage(profile);
    }

    const validation = validatePublicPageSlug(trimmed);
    if (!validation.valid) {
      throw new NotFoundException('آرایشگاه یافت نشد');
    }

    const profile = await this.findProfileBySlug(validation.slug);
    if (!profile) {
      throw new NotFoundException('آرایشگاه یافت نشد');
    }

    return this.resolveActivePublicPage(profile);
  }

  /**
   * فهرست اسلاگِ آرایشگرهایی که صفحهٔ عمومی‌شان فعال است و اسلاگ ثبت کرده‌اند
   * (مبنای sitemap و صفحهٔ `/providers`). خروجی با فهرستِ آرایشگرهای واجد
   * شرایطِ نمایش عمومی تلاقی می‌خورد تا صفحه‌ای که قرار است ۴۰۴ بدهد وارد
   * sitemap نشود.
   *
   * `updatedAt` = تاریخ آخرین تغییر محتوای پروفایل (`barber_profile.updated_at`،
   * با fallback به `createdAt`). پیش‌تر این مقدار از
   * `MAX(purchase.createdAt)`/`MAX(booking.updatedAt)` می‌آمد که فعالیت رزرو
   * بود، نه تغییر محتوا.
   */
  async getActiveDirectory(): Promise<
    {
      id: number;
      slug: string;
      updatedAt: string | null;
      /**
       * سیگنال‌های «کامل‌بودنِ محتوا» برای سیاستِ کیفیتِ ایندکس در فرانت
       * (`apps/web/lib/profile-quality.ts`). فقط طولِ بیو و تعداد
       * نمونه‌کارها لازم است؛ «حداقل یک خدمت فعال» از قبل در
       * `getPublicDirectory()` تضمین شده است.
       */
      quality: { bioLength: number; portfolioCount: number };
    }[]
  > {
    const { barbers } = await this.barberService.getPublicDirectory();
    const eligibleUserIds = [
      ...new Set(barbers.map(item => Number(item.id)).filter(Number.isInteger)),
    ];
    if (eligibleUserIds.length === 0) return [];

    const profiles = await this.profileRepo.find({
      where: { userId: In(eligibleUserIds) },
      select: {
        id: true,
        userId: true,
        slug: true,
        bio: true,
        portfolioImages: true,
        // مبنای `lastmod`: آخرین تغییر محتوای پروفایل. `createdAt` فقط
        // fallbackِ ردیف‌های قدیمی است (پیش از اجرای
        // sql/barber-profile-updated-at.sql).
        updatedAt: true,
        createdAt: true,
      },
    });
    if (profiles.length === 0) return [];

    const profileMetaById = new Map<
      string,
      {
        userId: number;
        slug: string;
        contentUpdatedAt: Date | null;
        quality: { bioLength: number; portfolioCount: number };
      }
    >();
    for (const profile of profiles) {
      const slug = profile.slug?.trim();
      if (!slug) continue;
      profileMetaById.set(profile.id, {
        userId: profile.userId,
        slug,
        contentUpdatedAt: profile.updatedAt ?? profile.createdAt ?? null,
        quality: {
          bioLength: (profile.bio ?? '').trim().length,
          portfolioCount: Array.isArray(profile.portfolioImages)
            ? profile.portfolioImages.filter(Boolean).length
            : 0,
        },
      });
    }
    const profileIds = [...profileMetaById.keys()];
    if (profileIds.length === 0) return [];

    // اشتراک فعال پروفایل اختصاصی (دورهٔ رایگان، مهلت انتقالی یا پلن تمدید
    // پولی) تنها شرط نمایش است. `userId` را به `barberProfileId` نگاشت
    // می‌کنیم تا همان `updatedAtByProfileId` مشترک باقی بماند.
    const profileIdByUserId = new Map<number, string>();
    for (const profile of profiles) {
      profileIdByUserId.set(profile.userId, profile.id);
    }

    const subscriptions =
      await this.userSubscriptionService.findActivePublicPageSubscriptionsForUsers(
        eligibleUserIds,
      );
    const subscriptionRows: DirectoryRow[] = subscriptions.flatMap(
      subscription => {
        const barberProfileId = profileIdByUserId.get(subscription.userId);

        return barberProfileId
          ? [
              {
                barberProfileId,
                updatedAt: subscription.endDate,
              },
            ]
          : [];
      },
    );

    const updatedAtByProfileId = new Map<string, Date | null>();
    const register = (rows: DirectoryRow[]) => {
      for (const row of rows) {
        if (!row?.barberProfileId) continue;
        if (!profileMetaById.has(row.barberProfileId)) continue;
        const date = toDate(row.updatedAt);
        const current = updatedAtByProfileId.get(row.barberProfileId) ?? null;
        if (date && (!current || date > current)) {
          updatedAtByProfileId.set(row.barberProfileId, date);
        } else if (!updatedAtByProfileId.has(row.barberProfileId)) {
          updatedAtByProfileId.set(row.barberProfileId, null);
        }
      }
    };
    register(subscriptionRows);

    // توجه: `updatedAtByProfileId` فقط برای تعیین **واجد شرایط بودن** (اشتراک
    // فعال پروفایل اختصاصی) استفاده می‌شود، نه برای `lastmod`.
    // `lastmod` را از `contentUpdatedAt` می‌گیریم تا رزروهای جدید باعث
    // «تازه‌شدن» بی‌دلیل صفحه در sitemap نشوند.
    return [...updatedAtByProfileId.entries()]
      .map(([barberProfileId]) => {
        const meta = profileMetaById.get(barberProfileId)!;
        // ممکن است mock/درایور رشته برگرداند؛ `toDate` هر دو حالت را پوشش می‌دهد.
        const lastModified = toDate(meta.contentUpdatedAt);
        return {
          id: meta.userId,
          slug: meta.slug,
          updatedAt: lastModified ? lastModified.toISOString() : null,
          quality: meta.quality,
        };
      })
      .filter(
        entry =>
          Number.isInteger(entry.id) && entry.id > 0 && Boolean(entry.slug),
      )
      .sort((a, b) => a.id - b.id);
  }

  /**
   * یک صفحه از فهرست عمومی آرایشگاه‌ها برای صفحهٔ `/providers`.
   *
   * منبعِ «چه کسی واجد شرایط است» عمداً همان `getActiveDirectory()` است که
   * sitemap هم از آن می‌خورد. اگر این دو از هم جدا می‌شدند، ممکن بود فهرست
   * به پروفایلی لینک بدهد که ۴۰۴ می‌دهد (و sitemap هم آن را اعلام کند) —
   * یعنی دقیقاً همان ناسازگاری‌ای که باید از آن پرهیز کنیم.
   *
   * ترتیب پایدار است (شناسهٔ کاربر صعودی) تا شمارهٔ صفحه‌ها بین درخواست‌ها
   * جابه‌جا نشود؛ صفحه‌بندیِ ناپایدار باعث می‌شود یک پروفایل در دو صفحه تکرار
   * یا از هر دو حذف شود.
   */
  async getDirectoryPage(
    page = 1,
    perPage = 12,
    province?: string,
    city?: string,
  ): Promise<{
    data: Awaited<ReturnType<BarberService['findPublicCards']>>;
    pagination: {
      page: number;
      perPage: number;
      total: number;
      totalPages: number;
    };
  }> {
    const safePerPage = Math.min(Math.max(Math.trunc(perPage) || 12, 1), 48);
    let entries = await this.getActiveDirectory();
    if (province || city) {
      const cards = await this.barberService.findPublicCards(
        entries.map(entry => entry.id),
      );
      const matchingIds = new Set(
        cards
          .filter(
            card =>
              (!province || card.province?.slug === province) &&
              (!city || card.city?.slug === city),
          )
          .map(card => card.id),
      );
      entries = entries.filter(entry => matchingIds.has(entry.id));
    }
    const total = entries.length;
    const totalPages = Math.max(1, Math.ceil(total / safePerPage));
    const safePage = Math.min(Math.max(Math.trunc(page) || 1, 1), totalPages);

    const slice = entries.slice(
      (safePage - 1) * safePerPage,
      safePage * safePerPage,
    );
    if (slice.length === 0) {
      return {
        data: [],
        pagination: { page: safePage, perPage: safePerPage, total, totalPages },
      };
    }

    const cards = await this.barberService.findPublicCards(
      slice.map(entry => entry.id),
    );
    const cardsById = new Map(cards.map(card => [card.id, card]));

    // ترتیب را از `entries` نگه می‌داریم، نه از خروجی کوئری.
    const data = slice
      .map(entry => {
        const card = cardsById.get(entry.id);
        return card ? { ...card, slug: entry.slug } : null;
      })
      .filter((card): card is NonNullable<typeof card> => card !== null);

    return {
      data,
      pagination: { page: safePage, perPage: safePerPage, total, totalPages },
    };
  }

  /** مناطق دارای سالن واجد شرایط، برای کشف صفحات در sitemap. */
  async getDirectoryLocations() {
    const entries = await this.getActiveDirectory();
    if (!entries.length) return [];
    const cards = await this.barberService.findPublicCards(
      entries.map(entry => entry.id),
    );
    const locations = new Map<
      string,
      {
        province: { name: string; slug: string };
        city: { name: string; slug: string } | null;
      }
    >();
    for (const card of cards) {
      if (!card.province?.slug) continue;
      const province = card.province;
      locations.set(`${province.slug}/`, { province, city: null });
      if (card.city?.slug)
        locations.set(`${province.slug}/${card.city.slug}`, {
          province,
          city: card.city,
        });
    }
    return [...locations.values()];
  }

  private normalizeDiscountCode(code: string) {
    return code.trim().toUpperCase();
  }

  async listDiscountCodes() {
    return this.discountRepo.find({ order: { createdAt: 'DESC' } });
  }

  /**
   * بررسی تکراری نبودن کد تخفیف **پیش از** نوشتن در پایگاه داده.
   *
   * این بررسی باعث می‌شود پاسخِ «کد تکراری» همیشه یک ۴۰۹ با پیام فارسی باشد،
   * حتی اگر ایندکس یکتای `code` در پایگاه داده وجود نداشته باشد (جدولی که دستی
   * و بدون آن فایل SQL ساخته شده باشد). قفل یکتایی دیتابیس هم سر جایش می‌ماند
   * تا شرط رقابتی (race) پوشش داده شود.
   */
  private async assertDiscountCodeIsFree(
    code: string,
    ignoreId?: string,
  ): Promise<void> {
    const existing = await this.discountRepo.findOne({
      where: { code },
      select: { id: true },
    });
    if (existing && existing.id !== ignoreId) {
      throw new ConflictException('این کد تخفیف از قبل ثبت شده است');
    }
  }

  /**
   * خواندن پلن‌های انتخاب‌شده و اعتبارسنجی‌شان.
   *
   * `null` (یعنی «همهٔ پلن‌ها») بدون کوئری برمی‌گردد تا مسیر رایج هزینهٔ
   * اضافی نده. اگر پلنی پیدا نشود یا نوعش با `applicableTo` نخواند،
   * `assertDiscountPlansValid` خطای ۴۰۰ با پیام فارسی می‌دهد.
   */
  private async resolveApplicablePlanIds(
    planIds: string[] | null,
    applicableTo: DiscountApplicableTo,
  ): Promise<string[] | null> {
    if (planIds === null) return null;

    const plans = await this.planRepo.find({
      where: { id: In(planIds) },
      select: { id: true, name: true, planType: true, isActive: true },
    });

    return assertDiscountPlansValid(planIds, plans, applicableTo);
  }

  async createDiscountCode(dto: CreatePublicPageDiscountDto) {
    const code = this.normalizeDiscountCode(dto.code);
    await this.assertDiscountCodeIsFree(code);

    const startsAt = parseDiscountDate(dto.startsAt ?? null, 'start');
    const expiresAt = parseDiscountDate(dto.expiresAt ?? null, 'end');
    assertDiscountDateRange(startsAt, expiresAt);

    const applicableTo = dto.applicableTo ?? 'PUBLIC_PAGE';
    const applicablePlanIds = await this.resolveApplicablePlanIds(
      normalizeApplicablePlanIds(dto.applicablePlanIds),
      applicableTo,
    );

    const discount = this.discountRepo.create({
      code,
      percentOff: dto.percentOff,
      isActive: true,
      applicableTo,
      applicablePlanIds,
      maxTotalUses: dto.maxTotalUses ?? null,
      maxUsesPerUser: dto.maxUsesPerUser ?? null,
      usedCount: 0,
      startsAt,
      expiresAt,
    });
    try {
      return await this.discountRepo.save(discount);
    } catch (error) {
      if (isDuplicateEntryError(error)) {
        throw new ConflictException('این کد تخفیف از قبل ثبت شده است');
      }
      throw error;
    }
  }

  async updateDiscountCode(id: string, dto: UpdatePublicPageDiscountDto) {
    const discount = await this.discountRepo.findOne({ where: { id } });
    if (!discount) throw new NotFoundException('کد تخفیف یافت نشد');
    const startsAt =
      dto.startsAt === undefined
        ? (discount.startsAt ?? null)
        : parseDiscountDate(dto.startsAt, 'start');
    const expiresAt =
      dto.expiresAt === undefined
        ? (discount.expiresAt ?? null)
        : parseDiscountDate(dto.expiresAt, 'end');
    assertDiscountDateRange(startsAt, expiresAt);
    if (dto.code !== undefined) {
      const code = this.normalizeDiscountCode(dto.code);
      if (code !== discount.code) {
        await this.assertDiscountCodeIsFree(code, discount.id);
      }
      discount.code = code;
    }
    if (dto.percentOff !== undefined) discount.percentOff = dto.percentOff;
    if (dto.isActive !== undefined) discount.isActive = dto.isActive;
    if (dto.applicableTo !== undefined)
      discount.applicableTo = dto.applicableTo;

    /*
     * فهرست پلن‌ها باید با `applicableTo` **نهایی** بخواند؛ نه با مقدار
     * قدیمی ردیف. اگر ادمین هم‌زمان کاربرد را عوض کند و پلن‌ها را بفرستد،
     * اعتبارسنجی با کاربرد جدید انجام می‌شود — وگرنه کدی می‌شد که پلن
     * پیامکی دارد ولی کاربردش «صفحهٔ اختصاصی» است.
     */
    if (dto.applicablePlanIds !== undefined) {
      discount.applicablePlanIds = await this.resolveApplicablePlanIds(
        normalizeApplicablePlanIds(dto.applicablePlanIds),
        discount.applicableTo,
      );
    } else if (dto.applicableTo !== undefined) {
      /*
       * کاربرد عوض شده ولی فهرست پلن‌ها نه. اگر پلن‌های قبلی با کاربرد
       * جدید سازگار نباشند، کد بی‌سر‌و‌صدا می‌شکند؛ پس دوباره اعتبارسنجی
       * می‌کنیم. اگر تناقض داشت، ادمین باید صریحاً پلن‌ها را هم بفرستد.
       */
      discount.applicablePlanIds = await this.resolveApplicablePlanIds(
        normalizeApplicablePlanIds(discount.applicablePlanIds),
        discount.applicableTo,
      );
    }
    if (dto.maxTotalUses !== undefined)
      discount.maxTotalUses = dto.maxTotalUses;
    if (dto.maxUsesPerUser !== undefined)
      discount.maxUsesPerUser = dto.maxUsesPerUser;
    discount.startsAt = startsAt;
    discount.expiresAt = expiresAt;
    try {
      return await this.discountRepo.save(discount);
    } catch (error) {
      if (isDuplicateEntryError(error)) {
        throw new ConflictException('این کد تخفیف از قبل ثبت شده است');
      }
      throw error;
    }
  }

  async deleteDiscountCode(id: string) {
    const result = await this.discountRepo.delete(id);
    if (!result.affected) throw new NotFoundException('کد تخفیف یافت نشد');
    return { id };
  }

  /**
   * پلنِ هدفِ کد تخفیف را **از دیتابیس** پیدا می‌کند؛ قیمت هرگز از فرانت
   * نمی‌آید. برای `SUBSCRIPTION` فقط پلن فعالِ پیامکی و برای `PUBLIC_PAGE`
   * فقط پلن فعالِ خرید صفحهٔ اختصاصی پذیرفته می‌شود.
   */
  /**
   * نام قابل‌نمایش پلن‌های مجاز کد — برای پیام خطای کاربر نهایی.
   *
   * فقط وقتی صدا زده می‌شود که کد مخصوص پلن دیگری باشد، پس هزینهٔ کوئری
   * در مسیر موفق وجود ندارد. حداکثر سه نام نمایش داده می‌شود تا پیام
   * با پانزده پلن، غیرقابل‌خواندن نشود.
   */
  private async describeDiscountPlanScope(
    discount: PublicPageDiscount,
  ): Promise<string | null> {
    const ids = discount.applicablePlanIds;
    if (!ids || ids.length === 0) return null;

    const plans = await this.planRepo.find({
      where: { id: In(ids) },
      select: { id: true, name: true },
    });
    const names = ids
      .map(id => plans.find(plan => plan.id === id)?.name)
      .filter((name): name is string => Boolean(name));

    if (names.length === 0) return null;
    if (names.length <= 3) return names.join('، ');
    return `${names.slice(0, 3).join('، ')} و ${names.length - 3} پلن دیگر`;
  }

  private async findDiscountTargetPlan(
    target: DiscountTarget,
    planId: string,
  ): Promise<SubscriptionPlan | null> {
    if (target === 'SUBSCRIPTION') {
      return this.planRepo.findOne({
        where: { id: planId, isActive: true, planType: SMS_PLAN_TYPE },
      });
    }

    return this.planRepo.findOne({
      where: {
        id: planId,
        isActive: true,
        planType: PUBLIC_PAGE_PLAN_TYPE,
        planKey: In([...PUBLIC_PAGE_PURCHASE_PLAN_KEYS]),
      },
    });
  }

  /**
   * استعلام و اعتبارسنجی کد تخفیف برای یک پلنِ مشخص.
   *
   * همهٔ محاسبات (قیمت اصلی، مبلغ تخفیف، مبلغ نهایی) از پلنِ دیتابیس
   * انجام می‌شود؛ فرانت فقط `code`/`target`/`planId` می‌فرستد. چک‌های
   * اعتبارسنجی:
   *   ۱. کد فعال و منقضی‌نشده باشد؛
   *   ۲. `applicable_to` با هدفِ پرداخت بخواند؛
   *   ۳. سقف کلِ استفاده‌های موفق تمام نشده باشد؛
   *   ۴. سقف استفادهٔ همین کاربر تمام نشده باشد.
   *
   * نکته: اینجا فقط **خوانده** می‌شود؛ ثبت مصرف و افزایش شمارنده هنگام
   * «پرداخت موفق» (`recordDiscountUsage`) انجام می‌شود تا رفتن به درگاه
   * (PENDING) سهمیه نسوزاند.
   */
  async getDiscountQuote(params: {
    userId: number;
    code: string;
    target: DiscountTarget;
    planId: string;
  }) {
    const code = this.normalizeDiscountCode(params.code);
    const discount = await this.discountRepo.findOne({
      where: { code, isActive: true },
    });
    if (!discount)
      throw new BadRequestException('کد تخفیف نامعتبر یا غیرفعال است');

    const now = Date.now();
    if (discount.startsAt && discount.startsAt.getTime() > now) {
      throw new BadRequestException(
        'زمان استفاده از این کد تخفیف هنوز شروع نشده است',
      );
    }
    if (discount.expiresAt && discount.expiresAt.getTime() < now) {
      throw new BadRequestException(
        'مهلت استفاده از این کد تخفیف به پایان رسیده است',
      );
    }

    if (
      discount.applicableTo !== 'BOTH' &&
      discount.applicableTo !== params.target
    ) {
      throw new BadRequestException(
        params.target === 'SUBSCRIPTION'
          ? 'این کد تخفیف برای خرید اشتراک پیامکی معتبر نیست'
          : 'این کد تخفیف برای خرید صفحهٔ اختصاصی معتبر نیست',
      );
    }

    if (discount.maxTotalUses != null) {
      const used = await this.discountUsageRepo.count({
        where: { discountId: discount.id },
      });
      if (used >= discount.maxTotalUses) {
        throw new BadRequestException(
          'سقف استفاده از این کد تخفیف تکمیل شده است',
        );
      }
    }

    if (discount.maxUsesPerUser != null) {
      const usedByUser = await this.discountUsageRepo.count({
        where: { discountId: discount.id, userId: params.userId },
      });
      if (usedByUser >= discount.maxUsesPerUser) {
        throw new BadRequestException(
          'سقف استفاده شما از این کد تخفیف تکمیل شده است',
        );
      }
    }

    const plan = await this.findDiscountTargetPlan(
      params.target,
      params.planId,
    );
    if (!plan) {
      throw new BadRequestException('پلن انتخاب‌شده معتبر نیست');
    }

    /*
     * محدودیت پلن — آخرین چک و بعد از خواندن پلن، چون پیام خطا نام پلن را
     * دارد و «این کد مخصوص پلن آغاز است» برای کاربر بسیار گویاتر از
     * «کد معتبر نیست» است.
     *
     * ⚠️ عمداً **بعد** از چک‌های انقضا/سقف نیست و را در پرانتز: ترتیبشان
     * مهم نیست چون همه ۴۰۰ برمی‌گردانند، ولی باید قطعاً قبل از محاسبهٔ
     * مبلغ باشد تا هیچ مسیری با پلن نامجاز به محاسبه نرسد.
     */
    if (!isPlanAllowedByDiscount(discount.applicablePlanIds, plan.id)) {
      const allowedPlanName = await this.describeDiscountPlanScope(discount);
      throw new BadRequestException(planMismatchMessage(allowedPlanName));
    }

    const originalAmount = Math.round(Number(plan.price));
    const discountAmount = Math.round(
      (originalAmount * discount.percentOff) / 100,
    );

    return {
      discountId: discount.id,
      code: discount.code,
      percentOff: discount.percentOff,
      applicableTo: discount.applicableTo,
      planId: plan.id,
      target: params.target,
      originalAmount,
      discountAmount,
      amount: originalAmount - discountAmount,
    };
  }

  /**
   * ثبت نهاییِ مصرف یک کد تخفیف — فقط هنگام «پرداخت موفق».
   *
   * در یک تراکنش و با قفل `FOR UPDATE` روی ردیف کد:
   *   • سقف کل/سقف هر کاربر دوباره (رقابتی) سنجیده می‌شود؛
   *   • ردیف `discount_usages` با `payment_id` یکتا درج می‌شود (idempotent
   *     در برابر تسویهٔ تکراری یک پرداخت)؛
   *   • `used_count` کد افزایش می‌یابد.
   *
   * اگر بین «آغاز پرداخت» و «تسویه»، سقف تمام شده باشد (دو پرداخت هم‌زمان)،
   * مصرف ثبت **نمی‌شود** و خطا فقط log می‌شود؛ فعال‌سازی اشتراکِ پرداختِ
   * موفق متوقف نمی‌شود. `false` یعنی مصرفی ثبت نشد.
   */
  async recordDiscountUsage(params: {
    discountId: string;
    userId: number;
    paymentId: string | null;
    purpose: DiscountTarget;
    discountAmount: number;
  }): Promise<boolean> {
    try {
      return await this.discountUsageRepo.manager.transaction(async manager => {
        // قفل ردیف کد تا شمارش + درج + افزایش شمارنده اتمی بماند.
        const discount = await manager.findOne(PublicPageDiscount, {
          where: { id: params.discountId },
          lock: { mode: 'pessimistic_write' },
        });

        // تسویهٔ تکراریِ یک پرداخت نباید دوباره مصرف بسازد.
        if (params.paymentId) {
          const existing = await manager.findOne(PublicPageDiscountUsage, {
            where: { paymentId: params.paymentId },
          });
          if (existing) return true;
        }

        if (discount) {
          if (discount.maxTotalUses != null) {
            const used = await manager.count(PublicPageDiscountUsage, {
              where: { discountId: params.discountId },
            });
            if (used >= discount.maxTotalUses) {
              this.logger.warn(
                `مصرف کد «${discount.code}» ثبت نشد: سقف کل تکمیل است (${used}/${discount.maxTotalUses})`,
              );
              return false;
            }
          }
          if (discount.maxUsesPerUser != null) {
            const usedByUser = await manager.count(PublicPageDiscountUsage, {
              where: { discountId: params.discountId, userId: params.userId },
            });
            if (usedByUser >= discount.maxUsesPerUser) {
              this.logger.warn(
                `مصرف کد «${discount.code}» توسط کاربر ${params.userId} ثبت نشد: سقف هر کاربر تکمیل است (${usedByUser}/${discount.maxUsesPerUser})`,
              );
              return false;
            }
          }
        }

        await manager.insert(PublicPageDiscountUsage, {
          discountId: params.discountId,
          userId: params.userId,
          paymentId: params.paymentId,
          purpose: params.purpose,
          discountAmount: params.discountAmount,
        });

        if (discount) {
          await manager.update(
            PublicPageDiscount,
            { id: params.discountId },
            { usedCount: () => 'used_count + 1' },
          );
        }

        return true;
      });
    } catch (error) {
      // شکستِ ثبت مصرف نباید تسویه/فعال‌سازی پرداختِ موفق را از کار بیندازد؛
      // فقط برای اپراتور روشن می‌شود که شمارنده عقب افتاده است.
      this.logger.error(
        `ثبت مصرف کد تخفیف (پرداخت ${params.paymentId ?? '-'}) ناموفق بود: ${String(error)}`,
      );
      return false;
    }
  }

  /**
   * انتقال خریداران قبلی پکیج به مدل اشتراک — یک‌بار و خودکار هنگام بوت.
   *
   * هر خریدار پکیجٔ یک‌بارهٔ سابق ۶ ماه (۱۸۰ روز) اعتبار «پروفایل اختصاصی»
   * می‌گیرد. متد idempotent است: اگر کاربر هر اشتراک `public_page` داشته
   * باشد (حتی دورهٔ رایگان یا پلن پولی) چیزی ساخته نمی‌شود. رکوردهای خرید
   * قبلی دست‌نخورده باقی می‌مانند.
   */
  async grantLegacyPublicPageAccess(): Promise<{
    buyers: number;
    granted: number;
    failed: number;
  }> {
    const purchases = await this.purchaseRepo.find({
      select: { userId: true },
    });
    const userIds = [...new Set(purchases.map(row => row.userId))];

    if (userIds.length === 0) {
      return { buyers: 0, granted: 0, failed: 0 };
    }

    let granted = 0;
    let failed = 0;

    for (const [index, userId] of userIds.entries()) {
      const result =
        await this.userSubscriptionService.grantLegacyPublicPageAccess(userId);

      if (result === null) {
        // پلن مهلت انتقالی seed نشده؛ ادامه‌دادن فقط لاگ تکراری تولید می‌کند.
        failed = userIds.length - index;
        break;
      }

      if (result.created) granted += 1;
    }

    if (granted > 0) {
      this.logger.log(
        `مهلت انتقالی ۶ ماههٔ پروفایل اختصاصی برای ${granted} خریدار قبلی فعال شد`,
      );
    }

    if (failed > 0) {
      this.logger.warn(
        'پلن «مهلت انتقالی خریداران قبلی» یافت نشد؛ انتقال خریداران قبلی انجام نشد. ' +
          'پلن‌ها را seed کنید (ENABLE_STARTUP_DATA_TASKS) و بک‌اند را دوباره بالا بیاورید.',
      );
    }

    return { buyers: userIds.length, granted, failed };
  }
}
