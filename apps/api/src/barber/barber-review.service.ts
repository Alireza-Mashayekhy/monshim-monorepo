// src/barber/barber-review.service.ts

import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { BaleNotificationService } from 'src/bale/bale-notification.service';
import { Booking, BookingStatus } from 'src/booking/entities/booking.entity';
import { isRuntimeFlagEnabled } from 'src/common/config/runtime-flags';
import { getPagination, QueryDto } from 'src/common/database/query';
import { toEnglishDigits } from 'src/common/utils/digits.util';
import { In, Repository } from 'typeorm';

import { CreateBarberReviewDto } from './dto/create-barber-review.dto';
import { ModerateBarberReviewDto } from './dto/moderate-barber-review.dto';
import { BarberProfile } from './entities/barber.entity';
import {
  BarberReview,
  BarberReviewStatus,
} from './entities/barber-review.entity';

/**
 * فقط نوبتی که واقعاً انجام شده حق ثبت نظر می‌دهد.
 *
 * پیش از این رزروهای `pending` و `confirmed` هم پذیرفته می‌شدند، در حالی که
 * رابط کاربری دکمهٔ نظر را فقط برای `completed` نشان می‌دهد. یعنی با درخواست
 * مستقیم می‌شد پیش از دریافت خدمت هم نظر و امتیاز ثبت کرد.
 */
const BOOKING_STATUSES_ELIGIBLE_FOR_REVIEW: BookingStatus[] = [
  BookingStatus.COMPLETED,
];

@Injectable()
export class BarberReviewService implements OnModuleInit {
  private readonly logger = new Logger(BarberReviewService.name);

  constructor(
    @InjectRepository(BarberReview)
    private reviewRepo: Repository<BarberReview>,

    @InjectRepository(BarberProfile)
    private profileRepo: Repository<BarberProfile>,

    @InjectRepository(Booking)
    private bookingRepo: Repository<Booking>,

    /**
     * اعلان بله برای ادمین هنگام ثبت نظر «در انتظار تأیید».
     *
     * `@Optional()` عمدی است: تست‌های موجود این سرویس را با سه آرگومان
     * می‌سازند و ماژول بله `@Global` است. اعلان قابلیت جانبی است و نباید
     * ثبت نظر مشتری را وابسته به پیکربندی بله کند.
     */
    @Optional()
    private readonly baleNotificationService?: BaleNotificationService,
  ) {}

  // با راه‌اندازی سرور، میانگین امتیاز همه آرایشگرها از روی نظرات تاییدشده محاسبه می‌شود
  // (مقادیر استاتیک قبلی هم اینجا اصلاح می‌شوند)
  async onModuleInit() {
    if (!isRuntimeFlagEnabled('ENABLE_STARTUP_DATA_TASKS')) {
      return;
    }

    try {
      await this.recalcAllRatings();
    } catch (error) {
      this.logger.warn('محاسبه مجدد امتیاز آرایشگرها ناموفق بود', error);
    }
  }

  // پیدا کردن پروفایل آرایشگر با User.id یا BarberProfile.id
  private async resolveBarberProfile(barberIdParam: string | number) {
    const raw = String(barberIdParam ?? '').trim();
    if (!raw) {
      throw new BadRequestException('شناسه آرایشگر نامعتبر است');
    }

    const asNumber = Number(raw);
    const where = Number.isInteger(asNumber)
      ? [{ userId: asNumber }, { id: raw }]
      : [{ id: raw }];

    const profile = await this.profileRepo.findOne({ where });
    if (!profile) {
      throw new NotFoundException('آرایشگر یافت نشد');
    }
    return profile;
  }

  // =========================================================
  // CREATE REVIEW (مشتری)
  // =========================================================
  async create(
    customerId: number,
    barberIdParam: string | number,
    dto: CreateBarberReviewDto,
  ) {
    const profile = await this.resolveBarberProfile(barberIdParam);

    if (profile.userId === customerId) {
      throw new BadRequestException(
        'امکان ثبت نظر برای پروفایل خودتان وجود ندارد',
      );
    }

    // فقط کاربرانی که قبلاً از این آرایشگر نوبت رزرو کرده‌اند
    const bookingCount = await this.bookingRepo.count({
      where: {
        customerId,
        barberId: profile.id,
        status: In(BOOKING_STATUSES_ELIGIBLE_FOR_REVIEW),
      },
    });

    if (bookingCount === 0) {
      throw new ForbiddenException(
        'فقط کاربرانی که نوبتشان با این آرایشگر انجام شده می‌توانند نظر ثبت کنند',
      );
    }

    const existing = await this.reviewRepo.findOne({
      where: { barberId: profile.id, customerId },
    });

    if (existing) {
      throw new BadRequestException(
        'شما قبلاً برای این آرایشگر نظر ثبت کرده‌اید',
      );
    }

    const review = this.reviewRepo.create({
      barberId: profile.id,
      customerId,
      rating: dto.rating,
      comment: dto.comment?.trim() || null,
      status: BarberReviewStatus.PENDING,
    });

    const saved = await this.reviewRepo.save(review);

    /*
     * اعلان ادمین در بله: نظر با `pending` ذخیره شده و تا تأیید در صفحهٔ
     * عمومی دیده نمی‌شود. بدون این اعلان، صف «نظرات» بی‌صدا پر می‌شد.
     * `void` + `catch` تا کندی/خطای بله ثبت نظر مشتری را نشکند (نظر همین
     * حالا ذخیره شده است).
     */
    try {
      void this.baleNotificationService
        ?.notifyReviewPendingApproval?.({
          reviewId: saved.id,
          // ⚠️ روی این entity، `barberId` شناسهٔ **پروفایل** است نه userId.
          barberProfileId: saved.barberId,
          customerUserId: saved.customerId,
          rating: saved.rating,
          comment: saved.comment,
        })
        ?.catch?.(() => undefined);
    } catch {
      // شکست اعلان نباید پاسخ موفق ثبت نظر را به خطا تبدیل کند.
    }

    return {
      message: 'نظر شما با موفقیت ثبت شد و پس از تایید ادمین نمایش داده می‌شود',
      data: this.sanitize(saved),
    };
  }

  // =========================================================
  // LIST APPROVED REVIEWS (عمومی برای صفحه آرایشگر)
  // =========================================================
  async listApprovedForBarber(barberIdParam: string | number, query: QueryDto) {
    const profile = await this.resolveBarberProfile(barberIdParam);
    const publicProfile = await this.profileRepo
      .createQueryBuilder('profile')
      .innerJoin('profile.user', 'user', 'user.isActive = :userActive', {
        userActive: true,
      })
      .where('profile.id = :profileId', { profileId: profile.id })
      .andWhere('profile.isApproved = :isApproved', { isApproved: true })
      .andWhere('profile.isPubliclyVisible = :isPubliclyVisible', {
        isPubliclyVisible: true,
      })
      .getOne();

    if (!publicProfile) {
      throw new NotFoundException('آرایشگاه یافت نشد');
    }

    const page = query.page ?? 1;
    const limit = query.limit ?? 10;

    /*
     * ⚠️ `leftJoin` + `addSelect` عمداً جای `leftJoinAndSelect` را گرفته است.
     *
     * ستون `password` در `User` با `select: false` علامت نخورده، پس
     * `leftJoinAndSelect` تمام ستون‌های کاربر — از جمله هش رمز، کد ملی و
     * ایمیل — را از دیتابیس می‌کشد. این‌جا فقط مسیر **عمومی** است و به
     * نام و شناسهٔ عددی نیاز دارد؛ هر ستون اضافه، سطح حمله و پهنای باند
     * بی‌دلیل است. (همین استدلال در `ClubService.listCustomers` هم هست.)
     */
    const qb = this.reviewRepo
      .createQueryBuilder('review')
      .leftJoin('review.customer', 'customer')
      .addSelect(['customer.id', 'customer.fullName'])
      .where('review.barberId = :barberId', { barberId: profile.id })
      .andWhere('review.status = :status', {
        status: BarberReviewStatus.APPROVED,
      })
      .orderBy('review.createdAt', 'DESC');

    const { skip, take } = getPagination(page, limit);
    qb.skip(skip).take(take);

    const [data, total] = await qb.getManyAndCount();

    return {
      data: data.map(review => this.sanitizePublic(review)),
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  // =========================================================
  // LIST OWN REVIEWS (برای دراور «نظرها» در داشبورد آرایشگر)
  // =========================================================
  /**
   * نظرهای تاییدشدهٔ آرایشگری که **خودش** لاگین کرده است.
   *
   * چرا از `listApprovedForBarber` استفاده نمی‌کنیم؟ آن مسیر عمومی است و
   * قبل از هر چیز پرچم‌های `isApproved` و `isPubliclyVisible` را چک می‌کند.
   * نتیجه: آرایشگری که پروفایلش هنوز تایید یا عمومی نشده، در داشبورد خودش
   * عدد امتیاز را می‌دید (از منبع دیگری) ولی با باز کردن دراور
   * «آرایشگاه یافت نشد» می‌گرفت. این‌جا صاحب‌حساب مستقیم از روی
   * `req.user.id` پیدا می‌شود؛ هیچ شناسه‌ای از بیرون پذیرفته نمی‌شود، پس
   * نمی‌شود با آن نظرهای آرایشگر دیگری را خواند.
   *
   * فقط نظرهای `APPROVED` برگردانده می‌شوند — همان چیزی که مشتریها روی
   * صفحهٔ عمومی می‌بینند. نظرهای `pending`/`rejected` عمداً این‌جا نیستند
   * تا داشبورد با صفحهٔ عمومی ناهم‌خوان نشود.
   */
  async listOwnReviews(ownerUserId: number, query: QueryDto) {
    const profile = await this.profileRepo.findOne({
      where: { userId: ownerUserId },
    });

    /*
     * پروفایل نداشتن برای کاربر عادی طبیعی است (نه خطا): داشبورد برای هر
     * کاربرِ لاگین‌شده رندر می‌شود. به‌جای ۴۰۴، لیست خالی می‌دهیم تا
     * دراور حالت «هنوز نظری ندارید» را نشان دهد، نه پیام خطا.
     */
    if (!profile) {
      /*
       * `totalPages: 1` عمدی است (نه ۰): مسیر عادی هم برای صفر نتیجه
       * `Math.ceil(0/limit) = 0` می‌داد و دراور با «صفحهٔ ۱ از ۰» رندر
       * می‌شد. یک صفحهٔ خالی، صفحه‌بندیِ بی‌معنا نشان نمی‌دهد.
       */
      return {
        data: [],
        pagination: {
          page: 1,
          limit: query.limit ?? 10,
          total: 0,
          totalPages: 1,
        },
      };
    }

    const page = query.page ?? 1;
    const limit = query.limit ?? 10;

    // همان محدودسازی ستون‌ها به نام و شناسه — نه هش رمز و کد ملی.
    const qb = this.reviewRepo
      .createQueryBuilder('review')
      .leftJoin('review.customer', 'customer')
      .addSelect(['customer.id', 'customer.fullName'])
      .where('review.barberId = :barberId', { barberId: profile.id })
      .andWhere('review.status = :status', {
        status: BarberReviewStatus.APPROVED,
      })
      .orderBy('review.createdAt', 'DESC');

    const { skip, take } = getPagination(page, limit);
    qb.skip(skip).take(take);

    const [data, total] = await qb.getManyAndCount();

    return {
      data: data.map(review => this.sanitizePublic(review)),
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  // =========================================================
  // MY REVIEW + ELIGIBILITY (برای صفحه آرایشگر)
  // =========================================================
  async getMyReviewForBarber(
    customerId: number,
    barberIdParam: string | number,
  ) {
    const profile = await this.resolveBarberProfile(barberIdParam);

    const myReview = await this.reviewRepo.findOne({
      where: { barberId: profile.id, customerId },
    });

    let eligibilityReason:
      | 'ELIGIBLE'
      | 'ALREADY_REVIEWED'
      | 'NO_BOOKING'
      | 'BOOKING_NOT_COMPLETED_YET'
      | 'OWN_PROFILE';

    if (profile.userId === customerId) {
      eligibilityReason = 'OWN_PROFILE';
    } else if (myReview) {
      eligibilityReason = 'ALREADY_REVIEWED';
    } else {
      const bookingCount = await this.bookingRepo.count({
        where: {
          customerId,
          barberId: profile.id,
          status: In(BOOKING_STATUSES_ELIGIBLE_FOR_REVIEW),
        },
      });
      if (bookingCount > 0) {
        eligibilityReason = 'ELIGIBLE';
      } else {
        const pendingCount = await this.bookingRepo.count({
          where: {
            customerId,
            barberId: profile.id,
            status: In([BookingStatus.PENDING, BookingStatus.CONFIRMED]),
          },
        });
        eligibilityReason =
          pendingCount > 0 ? 'BOOKING_NOT_COMPLETED_YET' : 'NO_BOOKING';
      }
    }

    return {
      data: {
        myReview: myReview
          ? this.sanitize(myReview, {
              includeAdminNote: myReview.status === BarberReviewStatus.REJECTED,
            })
          : null,
        canReview: eligibilityReason === 'ELIGIBLE',
        eligibilityReason,
      },
    };
  }

  // =========================================================
  // ALL MY REVIEWS (برای صفحه نوبت‌های کاربر)
  // =========================================================
  async listMyReviews(customerId: number) {
    const data = await this.reviewRepo.find({
      where: { customerId },
      order: { createdAt: 'DESC' },
    });

    return {
      data: data.map(review => this.sanitize(review)),
    };
  }

  // =========================================================
  // ADMIN: LIST + MODERATE
  // =========================================================
  async listForAdmin(query: QueryDto & { status?: BarberReviewStatus }) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 10;

    const qb = this.reviewRepo
      .createQueryBuilder('review')
      .leftJoinAndSelect('review.customer', 'customer')
      .leftJoinAndSelect('review.barber', 'barber')
      .leftJoinAndSelect('barber.user', 'barberUser')
      .orderBy('review.createdAt', 'DESC');

    if (query.status) {
      qb.andWhere('review.status = :status', { status: query.status });
    }

    if (query.search?.trim()) {
      const rawSearch = query.search.trim();
      const normalizedSearch = toEnglishDigits(rawSearch);
      if (normalizedSearch !== rawSearch) {
        qb.andWhere(
          '(review.comment LIKE :search OR review.comment LIKE :rawSearch OR customer.fullName LIKE :search OR customer.fullName LIKE :rawSearch OR barber.salonName LIKE :search OR barber.salonName LIKE :rawSearch OR barberUser.fullName LIKE :search OR barberUser.fullName LIKE :rawSearch)',
          { search: `%${normalizedSearch}%`, rawSearch: `%${rawSearch}%` },
        );
      } else {
        qb.andWhere(
          '(review.comment LIKE :search OR customer.fullName LIKE :search OR barber.salonName LIKE :search OR barberUser.fullName LIKE :search)',
          { search: `%${normalizedSearch}%` },
        );
      }
    }

    const { skip, take } = getPagination(page, limit);
    qb.skip(skip).take(take);

    const [data, total] = await qb.getManyAndCount();

    return {
      data: data.map(review =>
        this.sanitize(review, {
          includeAdminNote: true,
          includeBarber: true,
        }),
      ),
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  async moderate(id: string, dto: ModerateBarberReviewDto) {
    const review = await this.reviewRepo.findOne({ where: { id } });

    if (!review) {
      throw new NotFoundException('نظر مورد نظر یافت نشد');
    }

    review.status = dto.status;
    review.adminNote =
      dto.status === BarberReviewStatus.REJECTED
        ? dto.adminNote?.trim() || null
        : null;
    review.reviewedAt = new Date();

    const saved = await this.reviewRepo.save(review);
    await this.recalcBarberRating(saved.barberId);

    return {
      message:
        dto.status === BarberReviewStatus.APPROVED
          ? 'نظر با موفقیت تایید شد'
          : 'نظر رد شد',
      data: this.sanitize(saved, { includeAdminNote: true }),
    };
  }

  // =========================================================
  // RATING AGGREGATION (میانگین امتیاز واقعی از نظرات تاییدشده)
  // =========================================================
  async recalcBarberRating(barberId: string) {
    const raw: { avg: string | null; cnt: string | null } | undefined =
      await this.reviewRepo
        .createQueryBuilder('review')
        .select('AVG(review.rating)', 'avg')
        .addSelect('COUNT(review.id)', 'cnt')
        .where('review.barberId = :barberId', { barberId })
        .andWhere('review.status = :status', {
          status: BarberReviewStatus.APPROVED,
        })
        .getRawOne();

    const count = Number(raw?.cnt ?? 0);
    const avg = count > 0 ? Math.round(Number(raw?.avg ?? 0) * 10) / 10 : 0;

    await this.profileRepo.update(
      { id: barberId },
      { rating: avg, reviewCount: count },
    );

    return { rating: avg, reviewCount: count };
  }

  async recalcAllRatings() {
    const rows: { barberId: string }[] = await this.reviewRepo
      .createQueryBuilder('review')
      .select('DISTINCT review.barberId', 'barberId')
      .getRawMany();

    // ابتدا همه مقادیر (از جمله مقادیر استاتیک قدیمی) صفر می‌شوند
    await this.profileRepo
      .createQueryBuilder()
      .update()
      .set({ rating: 0, reviewCount: 0 })
      .execute();

    for (const row of rows) {
      await this.recalcBarberRating(row.barberId);
    }
  }

  /**
   * خروجی عمومی یک نظر تاییدشده (صفحهٔ رزرو آرایشگر + نوار نظرات).
   *
   * فقط نظرات تاییدشده و فقط فیلدهای عمومی: فیلدهای مدیریتی (`adminNote`،
   * `status`، `reviewedAt`) بیرون نمی‌روند.
   *
   * ⚠️ پیش از این `customer` اصلاً برگردانده نمی‌شد و رابط کاربری به‌ناچار
   * «کاربر منشیم» نشان می‌داد — یعنی هیچ‌کس نمی‌فهمید نظر از طرف کیست.
   * حالا نام واقعیِ ثبت‌نام برمی‌گردد، ولی **فقط همین دو فیلد**: نام و
   * شناسهٔ عددی. شمارهٔ موبایل، کد ملی، ایمیل، هش رمز و بقیهٔ ستون‌های
   * `User` در این مسیر عمومی بیرون نمی‌روند.
   *
   * نام ممکن است خالی باشد (کاربران قدیمی‌تر یا رکوردهایی که از باشگاه
   * ساخته شده‌اند). این‌جا خالی را «کاربر منشیم» نمی‌کنیم؛ تصمیمِ نمایش
   * دست رابط کاربری می‌ماند تا لایهٔ API ادعای نام نکند.
   */
  private sanitizePublic(review: BarberReview) {
    const customerName = review.customer?.fullName?.trim();

    return {
      id: review.id,
      rating: review.rating,
      comment: review.comment,
      createdAt: review.createdAt,
      customer: customerName
        ? {
            id: review.customer?.id,
            fullName: customerName,
          }
        : undefined,
    };
  }

  // =========================================================
  // SANITIZE OUTPUT
  // =========================================================
  private sanitize(
    review: BarberReview,
    options?: { includeAdminNote?: boolean; includeBarber?: boolean },
  ) {
    return {
      id: review.id,
      barberId: review.barberId,
      customerId: review.customerId,
      rating: review.rating,
      comment: review.comment,
      status: review.status,
      adminNote: options?.includeAdminNote ? review.adminNote : undefined,
      reviewedAt: review.reviewedAt,
      createdAt: review.createdAt,
      customer: review.customer
        ? {
            id: review.customer.id,
            fullName: review.customer.fullName,
          }
        : undefined,
      barber:
        options?.includeBarber && review.barber
          ? {
              id: review.barber.id,
              userId: review.barber.userId,
              salonName: review.barber.salonName,
            }
          : undefined,
    };
  }
}
