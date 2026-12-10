import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { BaleNotificationService } from 'src/bale/bale-notification.service';
import { Booking } from 'src/booking/entities/booking.entity';
import {
  isAllowedSlotIntervalMinutes,
  normalizeSlotIntervalMinutes,
} from 'src/booking/slot-intervals';
import { ClubCustomer } from 'src/club/entities/club-customer.entity';
import { isRuntimeFlagEnabled } from 'src/common/config/runtime-flags';
import { getPagination, QueryDto } from 'src/common/database/query';
import { Role } from 'src/common/enum/role.enum';
import { FrontendRevalidationService } from 'src/common/services/frontend-revalidation.service';
import { isDuplicateEntryError } from 'src/common/utils/db-error.util';
import {
  isValidIranianNationalCode,
  normalizeNationalCode,
  toEnglishDigits,
} from 'src/common/utils/national-code.util';
import {
  DEFAULT_FRONT_ORIGIN,
  resolvePublicOrigin,
} from 'src/common/utils/public-url.util';
import { FilesService } from 'src/files/files.service';
import { City } from 'src/locations/entities/city.entity';
import { Province } from 'src/locations/entities/province.entity';
import { BookingSmsService } from 'src/notification/booking-sms.service';
import { Payment } from 'src/payment/entities/payment.entity';
import { BarberPublicPagePurchase } from 'src/public-page/entities/barber-public-page-purchase.entity';
import { validatePublicPageSlug } from 'src/public-page/slug.util';
import { Referral } from 'src/referral/entities/referral.entity';
import { Service } from 'src/services/entities/service.entity';
// نوع فقط برای annotation؛ import مرزی کلاس سرویس در این فایل باید حذف شود
// تا زنجیرهٔ @nestjs/schedule وارد این ماژول نشود (برخی تست‌ها آن را mock
// نمی‌کنند). توکنِ تزریق صریح است.
import type { PublicPageSubscriptionSummary } from 'src/subscription/public-page-subscription-summary';
import { summarizePublicPageSubscriptionsByUser } from 'src/subscription/public-page-subscription-summary';
import type { SmsSubscriptionSummary } from 'src/subscription/sms-subscription-summary';
import { summarizeSmsSubscriptionsByUser } from 'src/subscription/sms-subscription-summary';
import type { UserSubscriptionService } from 'src/subscription/user-subscription.service';
import { User } from 'src/users/entities/user.entity';
import { Transaction } from 'src/wallet/entities/transaction.entity';
import { Brackets, EntityManager, In, Repository } from 'typeorm';

import {
  ACTIVITY_TYPE_ERROR_MESSAGE,
  isActivityTypeValue,
} from './activity-types';
import { parseBarberSort } from './barber-sort';
import { BarberManagementQueryDto } from './dto/barber-management-query.dto';
import { ReviewBarberDto } from './dto/review-barber.dto';
import { UpdateBarberDto } from './dto/update-barber.dto';
import {
  BARBER_MODERATED_DIFF_KEYS,
  BARBER_MODERATED_FIELD_LABELS,
  BarberPendingChanges,
  BarberPendingStatus,
  BarberProfile,
  getBarberChangedFieldLabels,
} from './entities/barber.entity';

function stringArraysEqual(
  left: string[] | null | undefined,
  right: string[] | null | undefined,
): boolean {
  const a = left ?? [];
  const b = right ?? [];
  if (a.length !== b.length) return false;
  return a.every((item, index) => item === b[index]);
}

/**
 * نرمال‌سازی فیلتر جنسیت ورودی.
 *
 * خروجی فقط `male`، `female` یا `null` است. جدا کردن این منطق از کوئری،
 * تست‌پذیرش می‌کند و مانع می‌شود مقادیر ناشناخته (مثل «men» که نام
 * `activityType` است) به‌طور ناخواسته فیلتر اعمال کنند.
 */
export function normalizeGenderFilter(
  value: unknown,
): 'male' | 'female' | null {
  if (typeof value !== 'string') return null;
  const normalized = value.trim().toLowerCase();
  return normalized === 'male' || normalized === 'female' ? normalized : null;
}

/**
 * ستون‌های «راه‌های ارتباطی» و «موقعیت مکانی» پروفایل آرایشگر.
 *
 * همه nullable هستند تا رکوردهای موجود بدون این فیلدها سالم بمانند؛
 * `onModuleInit` آن‌ها را idempotent می‌سازد و معادل production همان
 * فایل `sql/barber-contact-location.sql` است. DDL همین‌جا و در فایل SQL
 * باید هم‌شکل نگه داشته شود.
 */
export function managementPageAvailability(input: {
  slug: string | null;
  isAccountActive: boolean;
  isApproved: boolean;
  isPubliclyVisible: boolean;
  hasActiveService: boolean;
  subscriptionKnown: boolean;
  hasActiveSubscription: boolean;
}) {
  if (!input.slug)
    return { status: 'NOT_SETUP' as const, reason: 'NO_SLUG' as const };
  if (!input.isAccountActive)
    return { status: 'INACTIVE' as const, reason: 'ACCOUNT_INACTIVE' as const };
  if (!input.isApproved)
    return { status: 'INACTIVE' as const, reason: 'NOT_APPROVED' as const };
  if (!input.isPubliclyVisible)
    return { status: 'INACTIVE' as const, reason: 'HIDDEN' as const };
  if (!input.hasActiveService)
    return {
      status: 'INACTIVE' as const,
      reason: 'NO_ACTIVE_SERVICE' as const,
    };
  if (!input.subscriptionKnown)
    return {
      status: 'UNKNOWN' as const,
      reason: 'SUBSCRIPTION_UNKNOWN' as const,
    };
  if (!input.hasActiveSubscription)
    return {
      status: 'INACTIVE' as const,
      reason: 'NO_ACTIVE_SUBSCRIPTION' as const,
    };
  return { status: 'ACTIVE' as const, reason: null };
}

const CONTACT_LOCATION_COLUMNS: ReadonlyArray<{
  name: string;
  ddl: string;
}> = [
  { name: 'contact_phone', ddl: 'VARCHAR(20) NULL' },
  { name: 'instagram', ddl: 'VARCHAR(100) NULL' },
  { name: 'whatsapp', ddl: 'VARCHAR(30) NULL' },
  { name: 'telegram', ddl: 'VARCHAR(100) NULL' },
  { name: 'latitude', ddl: 'DECIMAL(10,7) NULL' },
  { name: 'longitude', ddl: 'DECIMAL(10,7) NULL' },
];

@Injectable()
export class BarberService implements OnModuleInit {
  private readonly logger = new Logger(BarberService.name);

  constructor(
    @InjectRepository(User)
    private userRepo: Repository<User>,

    @InjectRepository(BarberProfile)
    private profileRepository: Repository<BarberProfile>,

    @InjectRepository(City)
    private cityRepository: Repository<City>,

    @Optional()
    @InjectRepository(Province)
    private provinceRepository?: Repository<Province>,

    @Optional()
    private readonly bookingSmsService?: BookingSmsService,

    @Optional()
    private readonly filesService?: FilesService,

    @Optional()
    private readonly baleNotificationService?: BaleNotificationService,

    @Optional()
    private readonly frontendRevalidationService?: FrontendRevalidationService,

    // اختیاری تا تست‌های قدیمیِ سازندهٔ این کلاس بدون این وابستگی ساخته شوند؛
    // در پروداکشن `BarberModule` ماژول اشتراک را وارد می‌کند و پنل مدیریت
    // وضعیت واقعی اشتراک صفحهٔ اختصاصی را می‌بیند.
    @Optional()
    @Inject('USER_SUBSCRIPTION_SERVICE')
    private readonly userSubscriptionService?: UserSubscriptionService,
  ) {}

  /**
   * در محیط پروداکشن `synchronize` غیرفعال است؛ این متد به شکل idempotent
   * ستون نمایش عمومی و ستون‌های پیش‌نویس ویرایش را در جدول `barber_profile`
   * بررسی و در صورت نیاز ایجاد می‌کند، بدون تغییر وضعیت حساب‌های موجود.
   */
  async onModuleInit() {
    if (!isRuntimeFlagEnabled('ENABLE_SCHEMA_MUTATIONS')) {
      return;
    }

    if (
      typeof this.profileRepository?.query !== 'function' ||
      !this.profileRepository?.metadata?.tableName
    ) {
      return;
    }

    const tableName = this.profileRepository.metadata.tableName;
    if (!/^[a-zA-Z0-9_]+$/.test(tableName)) {
      return;
    }

    let visibilityColumnReady = false;
    try {
      const rows: Array<{ COLUMN_NAME?: string; column_name?: string }> =
        await this.profileRepository.query(
          'SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?',
          [tableName],
        );

      const existing = new Set(
        (rows ?? []).map(row =>
          String(row.COLUMN_NAME ?? row.column_name ?? '').toLowerCase(),
        ),
      );

      if (!existing.has('is_publicly_visible')) {
        try {
          await this.profileRepository.query(
            `ALTER TABLE \`${tableName}\` ADD COLUMN \`is_publicly_visible\` TINYINT(1) NOT NULL DEFAULT 1`,
          );
        } catch (error) {
          // Another instance may have added the column after our schema check.
          const code =
            (error as { code?: string; driverError?: { code?: string } })
              ?.driverError?.code ?? (error as { code?: string })?.code;
          if (code !== 'ER_DUP_FIELDNAME') throw error;
        }
      }
      visibilityColumnReady = true;

      // ستون‌های پیش‌نویس ویرایش و lastmod سئو: بهترین تلاش (best-effort)؛
      // نبود دسترسی ALTER فقط warn می‌دهد و سرویس را پایین نمی‌آورد.
      try {
        if (!existing.has('pending_changes')) {
          await this.profileRepository.query(
            `ALTER TABLE \`${tableName}\` ADD COLUMN \`pending_changes\` JSON NULL`,
          );
        }

        if (!existing.has('pending_status')) {
          await this.profileRepository.query(
            `ALTER TABLE \`${tableName}\` ADD COLUMN \`pending_status\` VARCHAR(20) NOT NULL DEFAULT 'none'`,
          );
        }

        if (!existing.has('pending_rejection_reason')) {
          await this.profileRepository.query(
            `ALTER TABLE \`${tableName}\` ADD COLUMN \`pending_rejection_reason\` TEXT NULL`,
          );
        }

        // `lastmod` سئو: تاریخ آخرین تغییر محتوای پروفایل (نه تاریخ رزروها).
        // فایل sql/barber-profile-updated-at.sql معادل productionِ همین کار است.
        if (!existing.has('updated_at')) {
          await this.profileRepository.query(
            `ALTER TABLE \`${tableName}\` ADD COLUMN \`updated_at\` DATETIME(6) NULL`,
          );
          await this.profileRepository.query(
            `UPDATE \`${tableName}\` SET \`updated_at\` = \`createdAt\` WHERE \`updated_at\` IS NULL`,
          );
          await this.profileRepository.query(
            `ALTER TABLE \`${tableName}\` MODIFY COLUMN \`updated_at\` DATETIME(6) NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6)`,
          );
        }
      } catch (error) {
        this.logger.warn(
          `بررسی/ایجاد ستون‌های pending پروفایل آرایشگر ناموفق بود: ${String(error)}`,
        );
      }
      // راه‌های ارتباطی و موقعیت مکانی (contact_phone/instagram/whatsapp/
      // telegram/latitude/longitude): برای خواندن و نوشتن پروفایل لازم‌اند
      // (SELECT/UPDATE ستون‌های entity را می‌زند)، پس نبودشان مثل
      // is_publicly_visible سرویس را پایین می‌آورد؛ راهنمای production فایل
      // sql/barber-contact-location.sql است. ER_DUP_FIELDNAME برای چند
      // instance همزمان نادیده گرفته می‌شود.
      for (const column of CONTACT_LOCATION_COLUMNS) {
        if (existing.has(column.name)) continue;
        try {
          await this.profileRepository.query(
            `ALTER TABLE \`${tableName}\` ADD COLUMN \`${column.name}\` ${column.ddl}`,
          );
        } catch (error) {
          const code =
            (error as { code?: string; driverError?: { code?: string } })
              ?.driverError?.code ?? (error as { code?: string })?.code;
          if (code !== 'ER_DUP_FIELDNAME') throw error;
        }
      }
    } catch (error) {
      if (!visibilityColumnReady) {
        this.logger.error(
          `ستون نمایش عمومی آرایشگر آماده نیست؛ فایل sql/barber-visibility.sql را اجرا کنید: ${String(error)}`,
        );
        throw error;
      }
      this.logger.error(
        `ستون‌های راه‌های ارتباطی و موقعیت مکانی پروفایل آرایشگر آماده نیست؛ فایل sql/barber-contact-location.sql را اجرا کنید: ${String(error)}`,
      );
      throw error;
    }
  }

  /**
   * اعلام تغییر دادهٔ عمومی آرایشگر به فرانت، تا کشِ SSR صفحه‌های عمومی
   * (`/provider/[slug]`، فهرست آرایشگرها و sitemap) همان لحظه تازه شود.
   *
   * این کار «کمربند ایمنی» است: پنل ادمین/آرایشگر خودشان هم بعد از موفقیت
   * درخواست، Server Actionِ پاک‌سازی کش را صدا می‌زنند؛ اما اگر تایید از مسیر
   * دیگری (اسکریپت/اپ/ربات) انجام شود، فقط همین اطلاع‌رسانی کشِ فرانت را
   * به‌روز می‌کند. در صورت نبود تنظیمات، بی‌صدا رد می‌شود.
   */
  private notifyPublicProfileChanged(
    userId: number | null | undefined,
    slug?: string | null,
  ) {
    const numericUserId = Number(userId);
    if (!Number.isInteger(numericUserId) || numericUserId < 1) return;

    this.frontendRevalidationService?.notifyBarberProfileChanged({
      userId: numericUserId,
      slugs: [slug ?? null],
    });
  }

  // src/barber/barber.service.ts
  async create(
    data: {
      userId: number;
      salonName: string;
      activityType?: string;
      provinceId: number;
      cityId: number;
      address: string;
      profileImage?: string;
      portfolioImages?: string[];
      isApproved?: boolean;
      workStartTime?: string | null; // اضافه کردن null
      workEndTime?: string | null; // اضافه کردن null
      bio?: string;
      referredBy?: number;
    },
    manager?: EntityManager,
  ) {
    const repository = manager
      ? manager.getRepository(BarberProfile)
      : this.profileRepository;

    // تولید کد معرف یکتا
    const referralCode = await this.generateUniqueReferralCode(manager);

    const profile = repository.create({
      ...data,
      referralCode,
      referredBy: data.referredBy || null,
    });
    return repository.save(profile);
  }

  // تولید کد معرف یکتا (۸ کاراکتر)
  private async generateUniqueReferralCode(
    manager?: EntityManager,
  ): Promise<string> {
    const repository = manager
      ? manager.getRepository(BarberProfile)
      : this.profileRepository;
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
    let code: string;
    let isUnique = false;

    while (!isUnique) {
      code = '';
      for (let i = 0; i < 8; i++) {
        code += chars.charAt(Math.floor(Math.random() * chars.length));
      }
      // بررسی یکتا بودن کد
      const existing = await repository.findOne({
        where: { referralCode: code },
      });
      if (!existing) {
        isUnique = true;
      }
    }

    return code!;
  }

  // دریافت پروفایل بر اساس کد معرف
  async findByReferralCode(code: string): Promise<BarberProfile | null> {
    return this.profileRepository.findOne({
      where: { referralCode: code },
    });
  }

  // دریافت اطلاعات معرف برای یک آرایشگر
  async getReferralInfo(userId: number) {
    const profile = await this.profileRepository.findOne({
      where: { userId },
    });

    if (!profile) {
      throw new NotFoundException('پروفایل آرایشگر یافت نشد');
    }

    return {
      referralCode: profile.referralCode,
      referredBy: profile.referredBy,
    };
  }

  async findAll(
    query: QueryDto,
    filters?: {
      cityId?: number;
      provinceId?: number;
      minPrice?: number;
      maxPrice?: number;
      minRating?: number;
      gender?: string | null;
    },
    notApproved?: boolean,
  ) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 10;
    const qb = this.userRepo.createQueryBuilder('user');
    const minActiveServicePrice = qb
      .subQuery()
      .select('MIN(priceService.price)')
      .from(Service, 'priceService')
      .where('priceService.barberId = user.id')
      .andWhere('priceService.isActive = :priceServiceActive')
      .getQuery();

    qb.where('user.roles LIKE :role', { role: '%Barber%' });

    // JOIN با پروفایل، شهر و استان
    qb.leftJoinAndSelect('user.barberProfile', 'profile')
      .leftJoinAndSelect('profile.city', 'city')
      .leftJoinAndSelect('profile.province', 'province')
      .leftJoinAndSelect(
        'user.services',
        'services',
        notApproved ? undefined : 'services.isActive = :serviceActive',
        notApproved ? undefined : { serviceActive: true },
      );

    if (notApproved) {
      qb.andWhere(
        new Brackets(subQb => {
          subQb
            .where('profile.isApproved != :isApproved', {
              isApproved: true,
            })
            .orWhere('profile.pendingStatus = :pendingStatus', {
              pendingStatus: 'pending',
            });
        }),
      );
    } else {
      qb.andWhere('profile.isApproved = :isApproved', {
        isApproved: true,
      })
        .andWhere('user.isActive = :userActive', { userActive: true })
        .andWhere('profile.isPubliclyVisible = :isPubliclyVisible', {
          isPubliclyVisible: true,
        })
        .andWhere('services.id IS NOT NULL');
    }

    if (filters?.cityId) {
      qb.andWhere('profile.cityId = :cityId', { cityId: filters.cityId });
    }

    if (filters?.provinceId) {
      qb.andWhere('profile.provinceId = :provinceId', {
        provinceId: filters.provinceId,
      });
    }

    /**
     * فیلتر جنسیت مخاطب سالن: `male` → سالن‌های مردانه و مشترک، `female` →
     * سالن‌های زنانه و مشترک. هر مقدار دیگری (خالی/ناشناخته) یعنی «بدون
     * فیلتر» تا یک پارامتر خراب، فهرست را خالی یا خطادار نکند.
     */
    const genderFilter = normalizeGenderFilter(filters?.gender);
    if (genderFilter === 'male') {
      qb.andWhere('profile.activityType IN (:...activityTypes)', {
        activityTypes: ['men', 'both'],
      });
    } else if (genderFilter === 'female') {
      qb.andWhere('profile.activityType IN (:...activityTypes)', {
        activityTypes: ['women', 'both'],
      });
    }

    if (query.search?.trim()) {
      const rawTrimmed = query.search.trim();
      const normalizedTrimmed = toEnglishDigits(rawTrimmed);
      qb.andWhere(
        new Brackets(subQb => {
          subQb
            .where('user.fullName LIKE :search', {
              search: `%${normalizedTrimmed}%`,
            })
            .orWhere('profile.salonName LIKE :search', {
              search: `%${normalizedTrimmed}%`,
            })
            .orWhere('services.name LIKE :search', {
              search: `%${normalizedTrimmed}%`,
            });

          if (notApproved) {
            subQb.orWhere('CAST(profile.pendingChanges AS CHAR) LIKE :search', {
              search: `%${normalizedTrimmed}%`,
            });
          }

          if (normalizedTrimmed !== rawTrimmed) {
            subQb
              .orWhere('user.fullName LIKE :rawSearch', {
                rawSearch: `%${rawTrimmed}%`,
              })
              .orWhere('profile.salonName LIKE :rawSearch', {
                rawSearch: `%${rawTrimmed}%`,
              })
              .orWhere('services.name LIKE :rawSearch', {
                rawSearch: `%${rawTrimmed}%`,
              });

            if (notApproved) {
              subQb.orWhere(
                'CAST(profile.pendingChanges AS CHAR) LIKE :rawSearch',
                { rawSearch: `%${rawTrimmed}%` },
              );
            }
          }
        }),
      );
    }

    if (filters?.minPrice !== undefined) {
      qb.andWhere(`${minActiveServicePrice} >= :minPrice`, {
        minPrice: filters.minPrice,
      });
      qb.setParameter('priceServiceActive', true);
    }
    if (filters?.maxPrice !== undefined) {
      qb.andWhere(`${minActiveServicePrice} <= :maxPrice`, {
        maxPrice: filters.maxPrice,
      });
      qb.setParameter('priceServiceActive', true);
    }
    if (filters?.minRating !== undefined) {
      qb.andWhere('profile.rating >= :minRating', {
        minRating: filters.minRating,
      });
    }

    /*
     * ── مرتب‌سازی ──
     *
     * پیش‌فرض (وقتی کلاینت `sort` نمی‌فرستد): **امتیاز بالا اول، بعد
     * قدیمی‌ترین پروفایل**. صفحهٔ `panel/home` هیچ `sort`ی نمی‌فرستد، پس
     * همین مسیر است که ترتیب کارت‌های آن را تعیین می‌کند.
     *
     * ⚠️ پیش از این پیش‌فرض `user.id DESC` بود، یعنی «جدیدترین اول»؛
     * کاربر انتظار دارد سالن‌های بهتر اول بیایند، نه تازه‌واردها.
     *
     * صفحهٔ `/panel/explore` همیشه `sort` صریح می‌فرستد (هیچ‌وقت این
     * پیش‌فرض را نمی‌بیند)، ولی پارامتر ناشناخته هم به همین پیش‌فرض
     * برمی‌گردد — نگاه کنید به `parseBarberSort`.
     */
    /*
     * استثنای صف تأیید ادمین (`notApproved` = `GET /admin/barber`):
     * مدیر در صفحهٔ «تایید آرایشگر» منتظر دیدن **تازه‌ترین درخواست‌ها** است،
     * نه سالن‌های با امتیاز بالا — آرایشگر تازه‌وارد هنوز هیچ نظری ندارد و
     * «امتیاز ۰» او را به انتهای صف پرتاب می‌کرد. پس برای این مسیر همان
     * ترتیب قبلی (`user.id DESC`) دست‌نخورده می‌ماند.
     *
     * اگر مدیر `sort` صریح بفرستد، همان (مثل قبل) اعمال می‌شود.
     */
    const isAdminQueueDefault = Boolean(notApproved) && !query.sort?.trim();
    const sortClauses = isAdminQueueDefault ? [] : parseBarberSort(query.sort);
    // اولین بند با `orderBy` و بقیه با `addOrderBy` می‌نشینند.
    let ordered = false;
    if (isAdminQueueDefault) {
      qb.orderBy('user.id', 'DESC');
      ordered = true;
    }
    for (const clause of sortClauses) {
      switch (clause.field) {
        case 'fullName':
          qb[ordered ? 'addOrderBy' : 'orderBy'](
            'user.fullName',
            clause.order === 'asc' ? 'ASC' : 'DESC',
          );
          ordered = true;
          break;
        case 'salonName':
          qb[ordered ? 'addOrderBy' : 'orderBy'](
            'profile.salonName',
            clause.order === 'asc' ? 'ASC' : 'DESC',
          );
          ordered = true;
          break;
        case 'rating':
          qb[ordered ? 'addOrderBy' : 'orderBy'](
            'profile.rating',
            clause.order === 'asc' ? 'ASC' : 'DESC',
          );
          ordered = true;
          break;
        case 'createdAt':
          /*
           * «قدیمی‌ترین» را از `profile.createdAt` می‌خوانیم، نه
           * `user.createdAt`: سنِ *پروفایل* ملاک است. کاربری که سال‌ها
           * پیش ثبت‌نام کرده و دیروز سالن زده، نباید «قدیمی» حساب شود.
           */
          qb[ordered ? 'addOrderBy' : 'orderBy'](
            'profile.createdAt',
            clause.order === 'asc' ? 'ASC' : 'DESC',
          );
          ordered = true;
          break;
        case 'price':
          /*
           * ⚠️ این‌جا نمی‌شود خودِ زیرکوئری را به `orderBy` داد: در حالت
           * صفحه‌بندی (`skip`/`take`) تایپ‌اورم برای مرتب‌سازیِ صفحه‌بندی،
           * رشتهٔ معیار را با «.» می‌شکند و `"("` را یک **نام مستعار**
           * حساب می‌کند:
           *
           *   TypeORMError: "(SELECT MIN("priceService"" alias was not found.
           *
           * نتیجه‌اش یک ۵۰۰ روی گزینه‌های «ارزان‌ترین»/«گران‌ترین» صفحهٔ
           * `/panel/explore` بود. راه‌حل: زیرکوئری را با نام مستعار در
           * `SELECT` اضافه می‌کنیم و بر همان نام مرتب می‌کنیم.
           */
          qb.addSelect(minActiveServicePrice, 'minServicePrice');
          qb[ordered ? 'addOrderBy' : 'orderBy'](
            'minServicePrice',
            clause.order === 'asc' ? 'ASC' : 'DESC',
          );
          ordered = true;
          qb.setParameter('priceServiceActive', true);
          break;
      }
    }

    /*
     * معیارهای پایانی — عمداً بدون شرط، برای **همهٔ** ترتیب‌ها:
     *
     *  ۱. `profile.reviewCount DESC`: در امتیازِ مساوی، سالنِ با نظرات
     *     بیشتر بالاتر می‌آید. یک نظر ۵ ستاره نباید سالنی با ۵۰ نظر
     *     ۵ ستاره را رد کند.
     *  ۲. `profile.id ASC`: کلید یکتای پایانی تا ترتیب قطعی و تکرارپذیر
     *     باشد. بدون آن، صفحه‌بندی می‌تواند رکوردی را جا بیندازد یا دوبار
     *     نشان دهد (MySQL در ترتیبِ مساوی هیچ تضمینی نمی‌دهد).
     */
    qb.addOrderBy('profile.reviewCount', 'DESC');
    qb.addOrderBy('profile.id', 'ASC');

    const { skip, take } = getPagination(page, limit);
    qb.skip(skip).take(take);

    const [rawData, total] = await qb.getManyAndCount();

    const pendingCityMap = new Map<number, City>();
    const pendingProvinceMap = new Map<number, Province>();
    if (notApproved) {
      const pendingCityIds = Array.from(
        new Set(
          rawData
            .map((u: any) =>
              u.barberProfile?.pendingStatus === 'pending'
                ? u.barberProfile?.pendingChanges?.cityId
                : null,
            )
            .filter(
              (cid: unknown): cid is number =>
                typeof cid === 'number' && Number.isInteger(cid) && cid > 0,
            ),
        ),
      );
      if (
        pendingCityIds.length > 0 &&
        typeof this.cityRepository?.find === 'function'
      ) {
        const cities = await this.cityRepository.find({
          where: { id: In(pendingCityIds) },
          relations: { province: true },
        });
        for (const c of cities) {
          pendingCityMap.set(c.id, c);
          if (c.province) {
            pendingProvinceMap.set(c.province.id, c.province);
          }
        }
      }

      const unresolvedProvinceIds = Array.from(
        new Set(
          rawData
            .map((u: any) =>
              u.barberProfile?.pendingStatus === 'pending'
                ? u.barberProfile?.pendingChanges?.provinceId
                : null,
            )
            .filter(
              (pid: unknown): pid is number =>
                typeof pid === 'number' &&
                Number.isInteger(pid) &&
                pid > 0 &&
                !pendingProvinceMap.has(pid),
            ),
        ),
      );
      if (
        unresolvedProvinceIds.length > 0 &&
        typeof this.provinceRepository?.find === 'function'
      ) {
        const provinces = await this.provinceRepository.find({
          where: { id: In(unresolvedProvinceIds) },
        });
        for (const p of provinces) {
          pendingProvinceMap.set(p.id, p);
        }
      }
    }

    // نگاشت به فرمت دلخواه همراه با محاسبه قیمت شروع
    const data = rawData.map((user: any) => {
      const services = user.services || [];
      const prices = services
        .map((s: any) => Number(s.price))
        .filter((p: number) => Number.isFinite(p) && p >= 0);
      const minPrice = prices.length > 0 ? Math.min(...prices) : null;
      const profile: BarberProfile | undefined = user.barberProfile;

      if (notApproved) {
        const pending =
          profile?.pendingStatus === 'pending' ? profile.pendingChanges : null;
        const resolvedCity =
          pending && 'cityId' in pending
            ? pending.cityId
              ? (pendingCityMap.get(pending.cityId) ?? null)
              : null
            : (profile?.city ?? null);
        const resolvedProvince =
          pending && 'provinceId' in pending
            ? pending.provinceId
              ? (pendingProvinceMap.get(pending.provinceId) ??
                resolvedCity?.province ??
                null)
              : null
            : (profile?.province ?? null);

        return {
          id: user.id,
          fullName: pending?.fullName ?? user.fullName ?? '',
          salonName: pending?.salonName ?? profile?.salonName ?? '',
          profileImage:
            pending?.profileImage !== undefined
              ? pending.profileImage
              : profile?.profileImage || null,
          activityType:
            pending?.activityType !== undefined
              ? pending.activityType
              : (profile?.activityType ?? null),
          cityName: resolvedCity?.name || null,
          citySlug: resolvedCity?.slug || null,
          provinceName: resolvedProvince?.name || null,
          minPrice,
          servicesCount: services.length,
          rating: Number(profile?.rating || 0),
          reviewCount: Number(profile?.reviewCount || 0),
          isApproved: Boolean(profile?.isApproved),
          hasPendingChanges: profile?.pendingStatus === 'pending',
          isEditReview: Boolean(
            profile?.isApproved && profile?.pendingStatus === 'pending',
          ),
        };
      }

      return {
        id: user.id,
        salonName: profile?.salonName || '',
        profileImage: profile?.profileImage || null,
        activityType: profile?.activityType || null,
        cityName: profile?.city?.name || null,
        citySlug: profile?.city?.slug || null,
        provinceName: profile?.province?.name || null,
        minPrice,
        servicesCount: services.length,
        rating: Number(profile?.rating || 0),
        reviewCount: Number(profile?.reviewCount || 0),
      };
    });

    return {
      data,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  /**
   * فهرست مدیریتی همهٔ آرایشگرها، شامل حساب‌های غیرفعال و تاییدنشده.
   *
   * فیلترهای اختیاری (پنل ادمین): جستجو، `provinceId`/`cityId` و دو فیلتر
   * وضعیتی `display`/`approval`. مقادیر خالی/غیرفعال از DTO به `undefined`
   * می‌رسند و شرطی اضافه نمی‌شود؛ بنابراین بدون فیلتر، رفتار قبلی دست‌نخورده
   * می‌ماند.
   */
  async findAllForAdminManagement(query: BarberManagementQueryDto) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 10;
    const qb = this.userRepo
      .createQueryBuilder('user')
      .leftJoinAndSelect('user.barberProfile', 'profile')
      .leftJoinAndSelect('profile.city', 'city')
      .leftJoinAndSelect('profile.province', 'province')
      .leftJoinAndSelect(
        'user.services',
        'activeServices',
        'activeServices.isActive = :serviceActive',
        { serviceActive: true },
      )
      .where('user.roles LIKE :barberRole', { barberRole: '%Barber%' });

    if (query.search?.trim()) {
      const search = `%${query.search.trim()}%`;
      qb.andWhere(
        new Brackets(searchQb => {
          searchQb
            .where('user.fullName LIKE :search', { search })
            .orWhere('user.phone LIKE :search', { search })
            .orWhere('profile.salonName LIKE :search', { search })
            .orWhere('profile.slug LIKE :search', { search })
            .orWhere('city.name LIKE :search', { search })
            .orWhere('province.name LIKE :search', { search });
        }),
      );
    }

    // فیلتر جغرافیایی — همان ستون‌هایی که ردیف جدول («شهر») نشان می‌دهد.
    if (query.provinceId) {
      qb.andWhere('profile.provinceId = :filterProvinceId', {
        filterProvinceId: query.provinceId,
      });
    }
    if (query.cityId) {
      qb.andWhere('profile.cityId = :filterCityId', {
        filterCityId: query.cityId,
      });
    }

    // فیلتر «وضعیت نمایش» — باید دقیقاً با مقدار ستون «وضعیت نمایش» در پاسخ
    // (isActive = user.isActive && profile.isPubliclyVisible) یکی باشد تا
    // نتیجهٔ فیلتر با چیزی که ادمین در جدول می‌بیند نخوانَد. برای «غیرفعال»
    // باید ردیف‌های بدون پروفایل هم بیایند (profile IS NULL → نامرئی).
    if (query.display === 'active') {
      qb.andWhere(
        'user.isActive = :filterUserActive AND profile.isPubliclyVisible = :filterVisible',
        { filterUserActive: true, filterVisible: true },
      );
    } else if (query.display === 'inactive') {
      qb.andWhere(
        '(user.isActive = :filterUserInactive OR profile.isPubliclyVisible IS NULL OR profile.isPubliclyVisible = :filterNotVisible)',
        { filterUserInactive: false, filterNotVisible: false },
      );
    }

    // فیلتر «وضعیت پروفایل» — «تاییدنشده» شامل ردیف‌های بدون پروفایل هم
    // می‌شود (ستون جدول همان‌ها را هم «تاییدنشده» نشان می‌دهد).
    if (query.approval === 'approved') {
      qb.andWhere('profile.isApproved = :filterApproved', {
        filterApproved: true,
      });
    } else if (query.approval === 'unapproved') {
      qb.andWhere(
        '(profile.isApproved IS NULL OR profile.isApproved = :filterUnapproved)',
        { filterUnapproved: false },
      );
    }

    const { skip, take } = getPagination(page, limit);
    const [users, total] = await qb
      .orderBy('user.createdAt', 'DESC')
      .skip(skip)
      .take(take)
      .getManyAndCount();

    // اشتراک صفحهٔ اختصاصی هر ردیف (فقط نمایشی؛ همان منطق مرکزی خلاصه‌سازی).
    // در صورت خطا، فهرست مدیریت همچنان نمایش داده می‌شود و فقط این ستون
    // خالی می‌ماند — وضعیت اشتراک هرگز نباید لیست را بشکند.
    let subscriptionByUser = new Map<number, PublicPageSubscriptionSummary>();
    let subscriptionKnown = false;
    let smsSubscriptionByUser = new Map<number, SmsSubscriptionSummary>();
    if (this.userSubscriptionService && users.length > 0) {
      try {
        const rows =
          await this.userSubscriptionService.findPublicPageSubscriptionsForUsers(
            users.map(user => user.id),
          );
        subscriptionByUser = summarizePublicPageSubscriptionsByUser(rows);
        subscriptionKnown = true;
      } catch (error) {
        this.logger.warn(
          `خواندن وضعیت اشتراک پروفایل اختصاصی برای فهرست مدیریت ناموفق بود: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }

      // وضعیت اشتراک «پیامکی» هر ردیف: پلن فعال واقعی (status + بازهٔ
      // startDate تا endDate) و میزان مصرف سهمیهٔ پیامک. در صورت خطا فقط
      // این ستون خالی می‌ماند و فهرست مدیریت نمی‌شکند.
      try {
        const smsRows =
          await this.userSubscriptionService.findSmsSubscriptionsForUsers(
            users.map(user => user.id),
          );
        smsSubscriptionByUser = summarizeSmsSubscriptionsByUser(smsRows);
      } catch (error) {
        this.logger.warn(
          `خواندن وضعیت اشتراک پیامکی برای فهرست مدیریت ناموفق بود: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    }

    const publicOrigin = resolvePublicOrigin({
      configured: process.env.FRONT_URL,
      fallback: DEFAULT_FRONT_ORIGIN,
      isProduction: process.env.NODE_ENV === 'production',
    }).origin;

    return {
      data: users.map(user => ({
        id: user.id,
        barberProfileId: user.barberProfile?.id ?? null,
        publicUrl: user.barberProfile?.slug
          ? `${publicOrigin}/provider/${encodeURIComponent(user.barberProfile.slug)}`
          : null,
        publicPageAvailability: managementPageAvailability({
          slug: user.barberProfile?.slug?.trim() || null,
          isAccountActive: Boolean(user.isActive),
          isApproved: Boolean(user.barberProfile?.isApproved),
          isPubliclyVisible: Boolean(user.barberProfile?.isPubliclyVisible),
          hasActiveService: Boolean(
            user.services?.some(service => service.isActive),
          ),
          subscriptionKnown,
          hasActiveSubscription:
            subscriptionByUser.get(user.id)?.display === 'active',
        }),
        fullName: user.fullName,
        phone: user.phone,
        salonName: user.barberProfile?.salonName ?? null,
        // ادمین برای تفکیک شهرهای هم‌نام (مثلاً «شهرکرد» و «کردکوی» در
        // استان‌های مختلف) به استان هم نیاز دارد؛ قبلاً فقط شهر برمی‌گشت.
        provinceName: user.barberProfile?.province?.name ?? null,
        cityName: user.barberProfile?.city?.name ?? null,
        isApproved: Boolean(user.barberProfile?.isApproved),
        // `isActive` remains the management API's display toggle, not login.
        isActive: Boolean(
          user.isActive && user.barberProfile?.isPubliclyVisible,
        ),
        isAccountActive: Boolean(user.isActive),
        isAdminAccount: user.roles?.includes(Role.Admin) ?? false,
        slug: user.barberProfile?.slug ?? null,
        createdAt: user.createdAt,
        /**
         * وضعیت واقعی اشتراک «پروفایل اختصاصی» (رایگان/پولی/منقضی/بدون
         * اشتراک). `null` یعنی هیچ رکوردی از نوع public_page برای این کاربر
         * وجود ندارد.
         */
        publicPageSubscription: subscriptionByUser.get(user.id) ?? null,
        publicPageSubscriptionKnown: subscriptionKnown,
        /**
         * وضعیت واقعی اشتراک «پیامکی» با سهمیه و مصرف آن: پلن فعال بر اساس
         * status **و** بازهٔ startDate تا endDate تشخیص داده می‌شود؛
         * اشتراک‌های قدیمی با اشتراک فعال فعلی اشتباه نمی‌شوند. `null`
         * یعنی هیچ رکورد اشتراک پیامکی برای این کاربر وجود ندارد.
         */
        smsSubscription: smsSubscriptionByUser.get(user.id) ?? null,
      })),
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  /**
   * The intentionally public profile response. Never spread User or BarberProfile
   * entities here: those entities also contain credentials and private account
   * fields. Only approved, active accounts and active services are public.
   */
  async findPublicOne(id: number) {
    const user = await this.userRepo
      .createQueryBuilder('user')
      .innerJoinAndSelect('user.barberProfile', 'profile')
      .leftJoinAndSelect('profile.city', 'city')
      .leftJoinAndSelect('profile.province', 'province')
      .leftJoinAndSelect(
        'user.services',
        'services',
        'services.isActive = :serviceActive',
        { serviceActive: true },
      )
      .where('user.id = :id', { id })
      .andWhere('(user.roles LIKE :roleLower OR user.roles LIKE :roleUpper)', {
        roleLower: '%barber%',
        roleUpper: '%Barber%',
      })
      .andWhere('user.isActive = :userActive', { userActive: true })
      .andWhere('profile.isApproved = :isApproved', { isApproved: true })
      .andWhere('profile.isPubliclyVisible = :isPubliclyVisible', {
        isPubliclyVisible: true,
      })
      .getOne();

    if (!user?.barberProfile) {
      throw new NotFoundException('آرایشگاه یافت نشد');
    }

    const profile = user.barberProfile;
    return {
      id: user.id,
      slug: profile.slug ?? null,
      salonName: profile.salonName,
      activityType: profile.activityType,
      profileImage: profile.profileImage,
      image: profile.profileImage,
      address: profile.address,
      bio: profile.bio,
      rating: Number(profile.rating || 0),
      reviewCount: Number(profile.reviewCount || 0),
      slotIntervalMinutes: normalizeSlotIntervalMinutes(
        profile.slotIntervalMinutes,
      ),
      portfolio: profile.portfolioImages ?? [],
      // راه‌های ارتباطی و موقعیت مکانیِ اختیاری برای دکمه‌های تماس/شبکه‌های
      // اجتماعی و مسیریابی گوگل‌مپ/اسنپ. فقط مقادیر واقعیِ ثبت‌شده؛ decimal
      // در MySQL به‌صورت رشته برمی‌گردد و باید عددی شود.
      contactPhone: profile.contactPhone || null,
      instagram: profile.instagram || null,
      whatsapp: profile.whatsapp || null,
      telegram: profile.telegram || null,
      latitude:
        profile.latitude === null || profile.latitude === undefined
          ? null
          : Number(profile.latitude),
      longitude:
        profile.longitude === null || profile.longitude === undefined
          ? null
          : Number(profile.longitude),
      services: (user.services ?? []).map(service => ({
        id: service.id,
        name: service.name,
        price: Number(service.price),
        depositPrice:
          service.depositPrice == null ? null : Number(service.depositPrice),
        durationMinutes: service.durationMinutes,
      })),
      city: profile.city
        ? {
            id: profile.city.id,
            name: profile.city.name,
            slug: profile.city.slug,
            provinceId: profile.city.provinceId,
          }
        : null,
      province: profile.province
        ? {
            id: profile.province.id,
            name: profile.province.name,
            slug: profile.province.slug,
          }
        : null,
    };
  }

  /**
   * کارت‌های عمومیِ فهرست آرایشگاه‌ها (`/providers` در فرانت).
   *
   * چرا یک متد جدا؟
   * -----------------
   * `getPublicDirectory()` فقط شناسه و شهر برمی‌گرداند (برای sitemap) و
   * `findPublicOne()` یک پروفایل کامل با تمام خدمات است. برای یک صفحهٔ
   * فهرست به دادهٔ سبک و صفحه‌بندی‌شده نیاز داریم و مهم‌تر: نباید برای هر
   * کارت یک کوئری جدا بزنیم (N+1). این متد همهٔ کارت‌ها را در **یک** کوئری
   * می‌گیرد.
   *
   * قواعد افشا دقیقاً همان `findPublicOne` است: فقط پروفایل تأییدشده، حساب
   * فعال، نمایش عمومی روشن و دارای حداقل یک خدمت فعال. هیچ فیلد خصوصی
   * (تلفن، کد ملی، ایمیل، اطلاعات پرداخت، وضعیت پکیج) اینجا انتخاب نمی‌شود.
   */
  async findPublicCards(userIds: number[]) {
    const ids = [
      ...new Set(userIds.filter(id => Number.isInteger(id) && id > 0)),
    ];
    if (ids.length === 0) return [];

    const users = await this.userRepo
      .createQueryBuilder('user')
      .innerJoinAndSelect('user.barberProfile', 'profile')
      .leftJoinAndSelect('profile.city', 'city')
      .leftJoinAndSelect('profile.province', 'province')
      .leftJoinAndSelect(
        'user.services',
        'services',
        'services.isActive = :serviceActive',
        { serviceActive: true },
      )
      .where('user.id IN (:...ids)', { ids })
      .andWhere('(user.roles LIKE :roleLower OR user.roles LIKE :roleUpper)', {
        roleLower: '%barber%',
        roleUpper: '%Barber%',
      })
      .andWhere('user.isActive = :userActive', { userActive: true })
      .andWhere('profile.isApproved = :isApproved', { isApproved: true })
      .andWhere('profile.isPubliclyVisible = :isPubliclyVisible', {
        isPubliclyVisible: true,
      })
      .getMany();

    return users
      .filter(user => Boolean(user.barberProfile))
      .map(user => {
        const profile = user.barberProfile;
        const services = user.services ?? [];
        const prices = services
          .map(service => Number(service.price))
          .filter(price => Number.isFinite(price) && price > 0);

        return {
          id: user.id,
          slug: profile.slug ?? null,
          salonName: profile.salonName,
          activityType: profile.activityType,
          profileImage: profile.profileImage,
          rating: Number(profile.rating || 0),
          reviewCount: Number(profile.reviewCount || 0),
          servicesCount: services.length,
          minPrice: prices.length ? Math.min(...prices) : null,
          createdAt:
            profile.createdAt instanceof Date
              ? profile.createdAt.toISOString()
              : null,
          city: profile.city
            ? { name: profile.city.name, slug: profile.city.slug }
            : null,
          province: profile.province
            ? { name: profile.province.name, slug: profile.province.slug }
            : null,
        };
      });
  }

  /** Public IDs/cities for sitemap and indexable city routes; requires an
   * approved profile, an active account, and at least one active service. */
  async getPublicDirectory() {
    const rows = await this.profileRepository
      .createQueryBuilder('profile')
      .innerJoin('profile.user', 'user')
      .innerJoin(
        'user.services',
        'service',
        'service.isActive = :serviceActive',
        { serviceActive: true },
      )
      .leftJoin('profile.city', 'city')
      .leftJoin('profile.province', 'province')
      .where('profile.isApproved = :isApproved', { isApproved: true })
      .andWhere('user.isActive = :userActive', { userActive: true })
      .andWhere('profile.isPubliclyVisible = :isPubliclyVisible', {
        isPubliclyVisible: true,
      })
      .select('profile.userId', 'userId')
      .addSelect('city.slug', 'citySlug')
      .addSelect('city.name', 'cityName')
      .addSelect('province.name', 'provinceName')
      .addSelect('profile.address', 'address')
      .distinct(true)
      .getRawMany<{
        userId: number;
        citySlug: string | null;
        cityName: string | null;
        provinceName: string | null;
        address: string | null;
      }>();

    const barberIds = new Set<number>();
    const cities = new Map<
      string,
      {
        slug: string;
        name: string;
        provinceName: string | null;
        activeBarberCount: number;
      }
    >();

    for (const row of rows) {
      const userId = Number(row.userId);
      if (Number.isInteger(userId) && (row.address?.trim() || row.citySlug)) {
        barberIds.add(userId);
      }

      if (!row.citySlug || !row.cityName) continue;
      const city = cities.get(row.citySlug) ?? {
        slug: row.citySlug,
        name: row.cityName,
        provinceName: row.provinceName,
        activeBarberCount: 0,
      };
      city.activeBarberCount += 1;
      cities.set(row.citySlug, city);
    }

    return {
      barbers: [...barberIds].map(id => ({ id })),
      cities: [...cities.values()].sort((a, b) =>
        a.name.localeCompare(b.name, 'fa'),
      ),
    };
  }

  async findPublicCityBySlug(slug: string) {
    const city = await this.cityRepository
      .createQueryBuilder('city')
      .leftJoinAndSelect('city.province', 'province')
      .where('city.slug = :slug', { slug: slug.trim() })
      .getOne();

    if (!city) {
      throw new NotFoundException('شهر یافت نشد');
    }

    const result = await this.findAll(
      { page: 1, limit: 100, sort: 'salonName:asc' },
      { cityId: city.id },
    );

    if (result.pagination.total === 0) {
      throw new NotFoundException('آرایشگاه فعالی در این شهر یافت نشد');
    }

    return {
      data: {
        city: {
          id: city.id,
          name: city.name,
          slug: city.slug,
          provinceName: city.province?.name ?? null,
        },
        barbers: result.data,
      },
      pagination: result.pagination,
    };
  }

  async findOne(id: number): Promise<any> {
    // استفاده از QueryBuilder برای دریافت داده‌های مرتبط
    const qb = this.userRepo.createQueryBuilder('user');

    qb.where('user.id = :id', { id })
      .andWhere('(user.roles LIKE :roleLower OR user.roles LIKE :roleUpper)', {
        roleLower: '%barber%',
        roleUpper: '%Barber%',
      })
      .leftJoinAndSelect('user.barberProfile', 'profile')
      .leftJoinAndSelect('profile.city', 'city')
      .leftJoinAndSelect('profile.province', 'province')
      .leftJoinAndSelect('user.services', 'services'); // ارتباط OneToMany با Service

    // (اختیاری) اگر نمونه‌کارها در پروفایل ذخیره شده‌اند، نیازی به JOIN جداگانه نیست

    const user = await qb.getOne();

    if (!user) {
      throw new NotFoundException('آرایشگر یافت نشد');
    }

    // استخراج داده‌های مورد نیاز از user
    const profile = user.barberProfile;
    if (!profile) {
      throw new NotFoundException('پروفایل آرایشگر یافت نشد');
    }

    // ساختار خروجی
    return {
      ...user,
      ...profile,
      id: user.id,
      barberProfileId: profile.id,
    };
  }

  private prunePendingChanges(
    draft: BarberPendingChanges,
    user: User,
    profile: BarberProfile,
  ): BarberPendingChanges | null {
    const next: BarberPendingChanges = { ...draft };

    if (
      next.fullName !== undefined &&
      next.fullName.trim() === (user.fullName ?? '').trim()
    ) {
      delete next.fullName;
    }

    if (
      next.salonName !== undefined &&
      next.salonName.trim() === (profile.salonName ?? '').trim()
    ) {
      delete next.salonName;
    }

    if (
      next.activityType !== undefined &&
      (next.activityType ?? null) === (profile.activityType ?? null)
    ) {
      delete next.activityType;
    }

    if (
      next.provinceId !== undefined &&
      (next.provinceId ?? null) === (profile.provinceId ?? null)
    ) {
      delete next.provinceId;
    }

    if (
      next.cityId !== undefined &&
      (next.cityId ?? null) === (profile.cityId ?? null)
    ) {
      delete next.cityId;
    }

    if (
      next.address !== undefined &&
      next.address.trim() === (profile.address ?? '').trim()
    ) {
      delete next.address;
    }

    if (next.bio !== undefined && (next.bio ?? '') === (profile.bio ?? '')) {
      delete next.bio;
    }

    if (
      next.profileImage !== undefined &&
      (next.profileImage ?? null) === (profile.profileImage ?? null)
    ) {
      delete next.profileImage;
    }

    if (
      next.portfolioImages !== undefined &&
      stringArraysEqual(next.portfolioImages, profile.portfolioImages ?? [])
    ) {
      delete next.portfolioImages;
    }

    const hasDiff = BARBER_MODERATED_DIFF_KEYS.some(
      key => next[key] !== undefined,
    );
    if (!hasDiff) {
      return null;
    }

    next.submittedAt = new Date().toISOString();
    return next;
  }

  private hasPendingDraftChanged(
    previousDraft: BarberPendingChanges,
    nextPruned: BarberPendingChanges,
  ): boolean {
    return BARBER_MODERATED_DIFF_KEYS.some(key => {
      if (key === 'portfolioImages') {
        if (
          (previousDraft.portfolioImages === undefined) !==
          (nextPruned.portfolioImages === undefined)
        ) {
          return true;
        }
        return !stringArraysEqual(
          previousDraft.portfolioImages,
          nextPruned.portfolioImages,
        );
      }
      return previousDraft[key] !== nextPruned[key];
    });
  }

  private async resolveEffectiveLocation(
    profile: BarberProfile,
    pending: BarberPendingChanges | null | undefined,
  ): Promise<{
    provinceId: number | null;
    cityId: number | null;
    province: Province | null;
    city: City | null;
  }> {
    const hasPendingCity = Boolean(pending && 'cityId' in pending);
    const hasPendingProvince = Boolean(pending && 'provinceId' in pending);

    const effectiveCityId = hasPendingCity
      ? (pending?.cityId ?? null)
      : (profile.cityId ?? null);
    const effectiveProvinceId = hasPendingProvince
      ? (pending?.provinceId ?? null)
      : (profile.provinceId ?? null);

    let effectiveCity: City | null = null;
    if (effectiveCityId === (profile.cityId ?? null)) {
      effectiveCity = profile.city ?? null;
    } else if (
      effectiveCityId !== null &&
      typeof this.cityRepository?.findOne === 'function'
    ) {
      effectiveCity = await this.cityRepository.findOne({
        where: { id: effectiveCityId },
        relations: { province: true },
      });
    }

    let effectiveProvince: Province | null = null;
    if (effectiveProvinceId === (profile.provinceId ?? null)) {
      effectiveProvince = profile.province ?? null;
    } else if (
      effectiveCity?.province &&
      effectiveCity.province.id === effectiveProvinceId
    ) {
      effectiveProvince = effectiveCity.province;
    } else if (
      effectiveProvinceId !== null &&
      typeof this.provinceRepository?.findOne === 'function'
    ) {
      effectiveProvince = await this.provinceRepository.findOne({
        where: { id: effectiveProvinceId },
      });
    }

    return {
      provinceId: effectiveProvinceId,
      cityId: effectiveCityId,
      province: effectiveProvince,
      city: effectiveCity,
    };
  }

  async findOneByUserId(userId: number): Promise<any> {
    const user = await this.userRepo.findOne({
      where: { id: userId },
      relations: {
        barberProfile: {
          city: true,
          province: true,
        },
      },
    });

    if (!user) {
      throw new NotFoundException('کاربر یافت نشد');
    }

    const profile = user.barberProfile;
    if (!profile) {
      throw new NotFoundException('پروفایل آرایشگر یافت نشد');
    }

    const pendingStatus: BarberPendingStatus = profile.pendingStatus || 'none';
    const pending =
      profile.isApproved && pendingStatus !== 'none'
        ? profile.pendingChanges
        : null;

    const location = await this.resolveEffectiveLocation(profile, pending);

    return {
      id: user.id,
      fullName: pending?.fullName ?? user.fullName,
      phone: user.phone,
      nationalCode: user.nationalCode || null,
      email: user.email,
      birthDate: user.birthDate || null,
      salonName: pending?.salonName ?? profile.salonName,
      activityType:
        pending?.activityType !== undefined
          ? pending.activityType
          : (profile.activityType ?? null),
      provinceId: location.provinceId,
      cityId: location.cityId,
      provinceName: location.province?.name || null,
      cityName: location.city?.name || null,
      address: pending?.address ?? profile.address,
      bio: pending?.bio !== undefined ? pending.bio : profile.bio,
      profileImage:
        pending?.profileImage !== undefined
          ? pending.profileImage
          : profile.profileImage,
      portfolioImages:
        pending?.portfolioImages !== undefined
          ? pending.portfolioImages
          : profile.portfolioImages || [],
      workStartTime: profile.workStartTime,
      workEndTime: profile.workEndTime,
      isApproved: profile.isApproved,
      isPubliclyVisible: profile.isPubliclyVisible,
      rejectionReason: profile.rejectionReason || null,
      pendingStatus,
      hasPendingChanges: pendingStatus === 'pending',
      pendingRejectionReason: profile.pendingRejectionReason || null,
      slotIntervalMinutes: normalizeSlotIntervalMinutes(
        profile.slotIntervalMinutes,
      ),
      // راه‌های ارتباطی و موقعیت مکانی — مستقیم از پروفایل (بدون draft
      // چون فیلد عملیاتی است و بدون تأیید اعمال می‌شود). decimal در MySQL
      // به‌صورت رشته برمی‌گردد؛ برای JSON عددی به Number تبدیل می‌شود.
      contactPhone: profile.contactPhone || null,
      instagram: profile.instagram || null,
      whatsapp: profile.whatsapp || null,
      telegram: profile.telegram || null,
      latitude:
        profile.latitude === null || profile.latitude === undefined
          ? null
          : Number(profile.latitude),
      longitude:
        profile.longitude === null || profile.longitude === undefined
          ? null
          : Number(profile.longitude),
      createdAt: profile.createdAt,
    };
  }

  /**
   * ویرایش پروفایل آرایشگر از سمت ادمین.
   * کنترلر ادمین شناسهٔ پروفایل (uuid) را می‌فرستد، در حالی که متد update
   * بر اساس User.id کار می‌کند؛ قبلاً `+id` روی uuid تبدیل به NaN می‌شد و
   * درخواست همیشه شکست می‌خورد.
   */
  async updateByProfileId(profileId: string, dto: UpdateBarberDto) {
    const profile = await this.profileRepository.findOne({
      where: { id: profileId },
    });

    if (!profile) {
      throw new NotFoundException('پروفایل آرایشگر یافت نشد');
    }

    const updated = await this.update(profile.userId, dto, { byAdmin: true });

    // ویرایش مستقیم ادمین بلافاصله روی صفحهٔ عمومی اثر می‌گذارد.
    this.notifyPublicProfileChanged(
      profile.userId,
      updated?.slug ?? profile.slug,
    );

    return updated;
  }

  /** جزئیات آرایشگر برای پنل ادمین بر اساس شناسهٔ پروفایل (uuid) */
  async findOneByProfileId(profileId: string) {
    const profile = await this.profileRepository.findOne({
      where: { id: profileId },
    });

    if (!profile) {
      throw new NotFoundException('پروفایل آرایشگر یافت نشد');
    }

    return this.findOne(profile.userId);
  }

  /**
   * جزئیات پروفایل آرایشگر برای صفحهٔ «تایید آرایشگر» در پنل ادمین.
   *
   * لیست «آرایشگرهای در انتظار تایید» (`findAll` با notApproved) شناسهٔ
   * کاربر (User.id) را برمی‌گرداند، اما `findOneByProfileId` انتظار uuid
   * پروفایل را دارد؛ بنابراین `GET /admin/barber/21` همیشه ۴۰۴ می‌داد.
   *
   * این متد شناسهٔ عددی (User.id) را می‌پذیرد و برای سازگاری، uuid پروفایل
   * را هم پشتیبانی می‌کند. خروجی عمداً فقط فیلدهای لازم برای بررسی و تایید
   * را دارد و هیچ دادهٔ حساسی (رمز عبور، توکن و...) را برنمی‌گرداند.
   */
  async findApprovalDetail(id: string) {
    const numericId = Number(id);
    const profile = await this.profileRepository.findOne({
      where:
        Number.isInteger(numericId) && numericId > 0
          ? { userId: numericId }
          : { id },
      relations: { city: true, province: true },
    });

    if (!profile) {
      throw new NotFoundException('پروفایل آرایشگر یافت نشد');
    }

    const user = await this.userRepo.findOne({
      where: { id: profile.userId },
      relations: { services: true },
    });

    if (!user) {
      throw new NotFoundException('کاربر یافت نشد');
    }

    if (!user.roles?.includes(Role.Barber)) {
      throw new NotFoundException('آرایشگر یافت نشد');
    }

    const pendingStatus: BarberPendingStatus = profile.pendingStatus || 'none';
    const hasPendingEdit = Boolean(
      profile.isApproved &&
      pendingStatus === 'pending' &&
      profile.pendingChanges,
    );
    const pending = hasPendingEdit ? profile.pendingChanges : null;
    const location = await this.resolveEffectiveLocation(profile, pending);

    return {
      id: user.id,
      barberProfileId: profile.id,
      // اسلاگ صفحهٔ عمومی؛ پنل ادمین بعد از تایید از همین مقدار برای
      // پاک‌سازی دقیق کشِ `/provider/[slug]` استفاده می‌کند.
      slug: profile.slug ?? null,
      fullName: pending?.fullName ?? user.fullName,
      phone: user.phone ?? null,
      email: user.email ?? null,
      nationalCode: user.nationalCode ?? null,
      birthDate: user.birthDate ?? null,
      isActive: user.isActive,
      salonName: pending?.salonName ?? profile.salonName,
      activityType:
        pending?.activityType !== undefined
          ? (pending.activityType ?? null)
          : (profile.activityType ?? null),
      province: location.province,
      provinceId: location.provinceId,
      city: location.city,
      cityId: location.cityId,
      address: pending?.address ?? profile.address,
      bio:
        pending?.bio !== undefined
          ? (pending.bio ?? null)
          : (profile.bio ?? null),
      profileImage:
        pending?.profileImage !== undefined
          ? (pending.profileImage ?? null)
          : (profile.profileImage ?? null),
      portfolioImages:
        pending?.portfolioImages !== undefined
          ? pending.portfolioImages
          : (profile.portfolioImages ?? []),
      workStartTime: profile.workStartTime ?? null,
      workEndTime: profile.workEndTime ?? null,
      slotIntervalMinutes: normalizeSlotIntervalMinutes(
        profile.slotIntervalMinutes,
      ),
      isApproved: profile.isApproved,
      rejectionReason: profile.rejectionReason ?? null,
      pendingStatus,
      hasPendingChanges: hasPendingEdit,
      isEditReview: hasPendingEdit,
      pendingRejectionReason: profile.pendingRejectionReason ?? null,
      currentApprovedProfile: hasPendingEdit
        ? {
            fullName: user.fullName,
            salonName: profile.salonName,
            activityType: profile.activityType ?? null,
            provinceName: profile.province?.name ?? null,
            cityName: profile.city?.name ?? null,
            address: profile.address,
            bio: profile.bio ?? null,
            profileImage: profile.profileImage ?? null,
            portfolioImages: profile.portfolioImages ?? [],
          }
        : null,
      rating: Number(profile.rating || 0),
      reviewCount: Number(profile.reviewCount || 0),
      createdAt: profile.createdAt,
      services: (user.services ?? [])
        .filter(service => service.isActive)
        .map(service => ({
          id: service.id,
          name: service.name,
          price: Number(service.price),
          depositPrice:
            service.depositPrice == null ? null : Number(service.depositPrice),
          durationMinutes: service.durationMinutes,
        })),
    };
  }

  /**
   * ویرایش پروفایل آرایشگر.
   *
   * اگر پروفایل قبلاً تایید شده باشد (`profile.isApproved === true`) و ویرایش
   * توسط خود آرایشگر انجام شود (`!options?.byAdmin`)، فیلدهای عمومی پروفایل در
   * `pendingChanges` ذخیره می‌شوند تا نسخهٔ قبلی همچنان برای عموم کاربران نمایش
   * داده شود و تنها پس از تایید ادمین جایگزین گردد.
   */
  async update(
    userId: number,
    dto: UpdateBarberDto,
    options?: { byAdmin?: boolean },
  ): Promise<BarberProfile> {
    const user = await this.userRepo.findOne({
      where: { id: userId },
      relations: { barberProfile: true },
    });
    if (!user) {
      throw new NotFoundException('کاربر یافت نشد');
    }

    const profile = user.barberProfile;
    if (!profile) {
      throw new NotFoundException('پروفایل آرایشگر یافت نشد');
    }

    if (
      dto.slotIntervalMinutes !== undefined &&
      !isAllowedSlotIntervalMinutes(dto.slotIntervalMinutes)
    ) {
      throw new BadRequestException(
        'بازه زمانی رزرو باید یکی از مقادیر ۱۵، ۳۰، ۴۵ یا ۶۰ دقیقه باشد',
      );
    }

    // نوع فعالیت هم مثل ثبت‌نام فقط می‌تواند یکی از سه مقدار استاندارد باشد؛
    // `null` پذیرفته نمی‌شود تا این فیلد عمومی هرگز خالی نماند.
    if (
      dto.activityType !== undefined &&
      !isActivityTypeValue(dto.activityType)
    ) {
      throw new BadRequestException(ACTIVITY_TYPE_ERROR_MESSAGE);
    }

    // اعتبارسنجی و ذخیره فیلدهای خصوصی User که نیازی به تایید نمایش عمومی ندارند
    let userChanged = false;
    if (dto.birthDate !== undefined) {
      user.birthDate = dto.birthDate ? new Date(dto.birthDate) : null;
      userChanged = true;
    }
    if (dto.nationalCode !== undefined) {
      if (dto.nationalCode) {
        const cleanNc = normalizeNationalCode(dto.nationalCode);
        if (!isValidIranianNationalCode(cleanNc)) {
          throw new BadRequestException('کد ملی وارد شده معتبر نیست');
        }
        const existing = await this.userRepo.findOne({
          where: { nationalCode: cleanNc },
        });
        if (existing && existing.id !== user.id) {
          throw new ConflictException(
            'این کد ملی قبلاً برای کاربر دیگری ثبت شده است',
          );
        }
        user.nationalCode = cleanNc;
      } else {
        user.nationalCode = null;
      }
      userChanged = true;
    }

    // فیلدهای عملیاتی زمان‌بندی که مستقیماً اعمال می‌شوند
    if (dto.workStartTime !== undefined) {
      profile.workStartTime = dto.workStartTime;
    }
    if (dto.workEndTime !== undefined) {
      profile.workEndTime = dto.workEndTime;
    }
    if (dto.slotIntervalMinutes !== undefined) {
      profile.slotIntervalMinutes = dto.slotIntervalMinutes;
    }

    // جفت عرض/طول جغرافیایی: هر دو با هم یا هر دو null. DTO همین قاعده را
    // اعتبارسنجی می‌کند؛ اینجا کنترل نهایی است تا مسیرهای داخلی (تست/ادمین)
    // هم هرگز جفت ناقص در دیتابیس نگذارند.
    const latitudeMissing = dto.latitude === undefined;
    const longitudeMissing = dto.longitude === undefined;
    if (
      latitudeMissing !== longitudeMissing ||
      (!latitudeMissing && (dto.latitude === null) !== (dto.longitude === null))
    ) {
      throw new BadRequestException(
        'طول و عرض جغرافیایی باید همراه هم ارسال شوند (هر دو مقدار یا هر دو null)',
      );
    }

    // راه‌های ارتباطی و موقعیت مکانی مثل ساعت کاری فیلد عملیاتی‌اند:
    // بدون نیاز به تأیید مجدد اعمال می‌شوند و بلافاصله در صفحهٔ عمومی دیده
    // می‌شوند. مقدار `null` یعنی پاک‌کردن (مثلاً حذف موقعیت مکانی).
    if (dto.contactPhone !== undefined) {
      profile.contactPhone = dto.contactPhone ?? null;
    }
    if (dto.instagram !== undefined) {
      profile.instagram = dto.instagram ?? null;
    }
    if (dto.whatsapp !== undefined) {
      profile.whatsapp = dto.whatsapp ?? null;
    }
    if (dto.telegram !== undefined) {
      profile.telegram = dto.telegram ?? null;
    }
    if (dto.latitude !== undefined) {
      profile.latitude = dto.latitude ?? null;
    }
    if (dto.longitude !== undefined) {
      profile.longitude = dto.longitude ?? null;
    }

    const byAdmin = Boolean(options?.byAdmin);
    const hasModeratedFieldInDto =
      dto.fullName !== undefined ||
      dto.salonName !== undefined ||
      dto.activityType !== undefined ||
      dto.provinceId !== undefined ||
      dto.cityId !== undefined ||
      dto.address !== undefined ||
      dto.bio !== undefined ||
      dto.profileImage !== undefined;

    if (byAdmin || !profile.isApproved) {
      const filesToDeleteAfterSave: string[] = [];
      const unapprovedChangedFields: string[] = [];

      if (!byAdmin && !profile.isApproved) {
        if (
          dto.fullName &&
          dto.fullName.trim() !== (user.fullName ?? '').trim()
        ) {
          unapprovedChangedFields.push(BARBER_MODERATED_FIELD_LABELS.fullName);
        }
        if (
          dto.salonName !== undefined &&
          dto.salonName.trim() !== (profile.salonName ?? '').trim()
        ) {
          unapprovedChangedFields.push(BARBER_MODERATED_FIELD_LABELS.salonName);
        }
        if (
          dto.activityType !== undefined &&
          (dto.activityType ?? null) !== (profile.activityType ?? null)
        ) {
          unapprovedChangedFields.push(
            BARBER_MODERATED_FIELD_LABELS.activityType,
          );
        }
        if (
          dto.provinceId !== undefined &&
          (dto.provinceId ?? null) !== (profile.provinceId ?? null)
        ) {
          unapprovedChangedFields.push(
            BARBER_MODERATED_FIELD_LABELS.provinceId,
          );
        }
        if (
          dto.cityId !== undefined &&
          (dto.cityId ?? null) !== (profile.cityId ?? null)
        ) {
          unapprovedChangedFields.push(BARBER_MODERATED_FIELD_LABELS.cityId);
        }
        if (
          dto.address !== undefined &&
          dto.address.trim() !== (profile.address ?? '').trim()
        ) {
          unapprovedChangedFields.push(BARBER_MODERATED_FIELD_LABELS.address);
        }
        if (dto.bio !== undefined && (dto.bio ?? '') !== (profile.bio ?? '')) {
          unapprovedChangedFields.push(BARBER_MODERATED_FIELD_LABELS.bio);
        }
        if (
          dto.profileImage !== undefined &&
          (dto.profileImage ?? null) !== (profile.profileImage ?? null)
        ) {
          unapprovedChangedFields.push(
            BARBER_MODERATED_FIELD_LABELS.profileImage,
          );
        }
      }

      if (dto.fullName) {
        user.fullName = dto.fullName.trim();
        userChanged = true;
      }
      if (dto.salonName !== undefined) profile.salonName = dto.salonName;
      if (dto.activityType !== undefined) {
        profile.activityType = dto.activityType;
      }
      if (dto.provinceId !== undefined) {
        profile.provinceId = dto.provinceId ?? null;
      }
      if (dto.cityId !== undefined) {
        profile.cityId = dto.cityId ?? null;
      }
      if (dto.address !== undefined) profile.address = dto.address;
      if (dto.bio !== undefined) profile.bio = dto.bio ?? null;
      if (dto.profileImage !== undefined) {
        if (
          profile.profileImage &&
          profile.profileImage !== dto.profileImage &&
          profile.pendingChanges?.profileImage !== profile.profileImage
        ) {
          filesToDeleteAfterSave.push(profile.profileImage);
        }
        profile.profileImage = dto.profileImage ?? null;
      }

      if (!byAdmin && !profile.isApproved && hasModeratedFieldInDto) {
        profile.rejectionReason = null;
      }

      if (byAdmin && profile.pendingChanges) {
        const rePruned = this.prunePendingChanges(
          profile.pendingChanges,
          user,
          profile,
        );
        profile.pendingChanges = rePruned;
        if (!rePruned) {
          profile.pendingStatus = 'none';
          profile.pendingRejectionReason = null;
        }
      }

      if (userChanged) {
        await this.userRepo.save(user);
      }

      const saved = await this.profileRepository.save(profile);
      if (filesToDeleteAfterSave.length > 0) {
        this.filesService?.deleteFiles(filesToDeleteAfterSave);
      }
      if (!byAdmin && unapprovedChangedFields.length > 0) {
        void this.baleNotificationService?.notifyBarberProfileEdited?.({
          userId: user.id,
          changedFields: unapprovedChangedFields,
          isApprovedBarber: false,
        });
      }
      return saved;
    }

    // پروفایل قبلاً تایید شده و ویرایش توسط خود آرایشگر انجام شده است:
    // نسخهٔ تاییدشدهٔ فعلی دست‌نخورده می‌ماند تا نمایش عمومی قطع نشود.
    if (userChanged) {
      await this.userRepo.save(user);
    }

    if (!hasModeratedFieldInDto) {
      // فیلدهای عملیاتی (ساعت کاری/بازهٔ نوبت) بدون تایید اعمال می‌شوند و
      // بعضی از آن‌ها (بازهٔ نوبت) در صفحهٔ عمومی هم دیده می‌شوند.
      const savedProfile = await this.profileRepository.save(profile);
      this.notifyPublicProfileChanged(user.id, profile.slug);
      return savedProfile;
    }

    const previousPendingStatus: BarberPendingStatus =
      profile.pendingStatus || 'none';
    const previousDraft = profile.pendingChanges ?? {};
    const draft: BarberPendingChanges = { ...previousDraft };
    const supersededDraftFiles: string[] = [];

    if (dto.fullName !== undefined && dto.fullName.trim()) {
      draft.fullName = dto.fullName.trim();
    }
    if (dto.salonName !== undefined) {
      draft.salonName = dto.salonName;
    }
    if (dto.activityType !== undefined) {
      draft.activityType = dto.activityType;
    }
    if (dto.provinceId !== undefined) {
      draft.provinceId = dto.provinceId ?? null;
    }
    if (dto.cityId !== undefined) {
      draft.cityId = dto.cityId ?? null;
    }
    if (dto.address !== undefined) {
      draft.address = dto.address;
    }
    if (dto.bio !== undefined) {
      draft.bio = dto.bio ?? null;
    }
    if (dto.profileImage !== undefined) {
      if (
        previousDraft.profileImage &&
        previousDraft.profileImage !== dto.profileImage &&
        previousDraft.profileImage !== profile.profileImage
      ) {
        supersededDraftFiles.push(previousDraft.profileImage);
      }
      draft.profileImage = dto.profileImage ?? null;
    }

    const pruned = this.prunePendingChanges(draft, user, profile);
    const shouldNotifyBale = Boolean(
      pruned &&
      (previousPendingStatus !== 'pending' ||
        this.hasPendingDraftChanged(previousDraft, pruned)),
    );
    if (pruned) {
      profile.pendingChanges = pruned;
      profile.pendingStatus = 'pending';
      profile.pendingRejectionReason = null;
    } else {
      profile.pendingChanges = null;
      profile.pendingStatus = 'none';
      profile.pendingRejectionReason = null;
    }

    const saved = await this.profileRepository.save(profile);
    if (supersededDraftFiles.length > 0) {
      this.filesService?.deleteFiles(supersededDraftFiles);
    }
    if (shouldNotifyBale && pruned) {
      void this.baleNotificationService?.notifyBarberProfileEdited?.({
        userId: user.id,
        changedFields: getBarberChangedFieldLabels(pruned),
        isApprovedBarber: true,
      });
    }
    return saved;
  }

  async updatePortfolioImages(
    userId: number,
    portfolioImages: string[],
  ): Promise<BarberProfile> {
    const user = await this.userRepo.findOne({
      where: { id: userId },
      relations: { barberProfile: true },
    });
    const profile =
      user?.barberProfile ??
      (await this.profileRepository.findOne({ where: { userId } }));

    if (!profile) {
      throw new NotFoundException('پروفایل آرایشگر یافت نشد');
    }

    const liveImages = profile.portfolioImages ?? [];

    if (!profile.isApproved) {
      const portfolioChanged = !stringArraysEqual(portfolioImages, liveImages);
      const removedLive = liveImages.filter(
        image => !portfolioImages.includes(image),
      );
      profile.portfolioImages = portfolioImages;
      profile.rejectionReason = null;
      const saved = await this.profileRepository.save(profile);
      if (removedLive.length > 0) {
        this.filesService?.deleteFiles(removedLive);
      }
      if (portfolioChanged) {
        void this.baleNotificationService?.notifyBarberProfileEdited?.({
          userId,
          changedFields: [BARBER_MODERATED_FIELD_LABELS.portfolioImages],
          isApprovedBarber: false,
        });
      }
      return saved;
    }

    // برای آرایشگر تاییدشده، عکس‌های فعلی برای نمایش عمومی دست‌نخورده می‌مانند
    // و فقط عکس‌های پیش‌نویس قبلی که دیگر استفاده نمی‌شوند پاک می‌شوند.
    const previousPendingStatus: BarberPendingStatus =
      profile.pendingStatus || 'none';
    const previousDraft = profile.pendingChanges ?? {};
    const previousDraftImages = previousDraft.portfolioImages ?? [];
    const removedDraftOnly = previousDraftImages.filter(
      image => !portfolioImages.includes(image) && !liveImages.includes(image),
    );

    const draft: BarberPendingChanges = {
      ...previousDraft,
      portfolioImages,
    };

    const effectiveUser =
      user ?? ({ id: userId, fullName: '' } as unknown as User);
    const pruned = this.prunePendingChanges(draft, effectiveUser, profile);
    const shouldNotifyBale = Boolean(
      pruned &&
      (previousPendingStatus !== 'pending' ||
        this.hasPendingDraftChanged(previousDraft, pruned)),
    );

    if (pruned) {
      profile.pendingChanges = pruned;
      profile.pendingStatus = 'pending';
      profile.pendingRejectionReason = null;
    } else {
      profile.pendingChanges = null;
      profile.pendingStatus = 'none';
      profile.pendingRejectionReason = null;
    }

    const saved = await this.profileRepository.save(profile);
    if (removedDraftOnly.length > 0) {
      this.filesService?.deleteFiles(removedDraftOnly);
    }

    if (shouldNotifyBale && pruned) {
      void this.baleNotificationService?.notifyBarberProfileEdited?.({
        userId,
        changedFields: getBarberChangedFieldLabels(pruned),
        isApprovedBarber: true,
      });
    }

    return {
      ...saved,
      portfolioImages,
    };
  }

  async setBarberActive(userId: number, isActive: boolean) {
    const user = await this.userRepo.findOne({
      where: { id: userId },
      relations: { barberProfile: true },
    });
    if (!user || !user.roles?.includes(Role.Barber) || !user.barberProfile) {
      throw new NotFoundException('آرایشگر یافت نشد');
    }

    if (isActive && !user.isActive) {
      throw new ConflictException(
        'حساب این آرایشگر غیرفعال است؛ ابتدا وضعیت ورود را جداگانه بررسی کنید.',
      );
    }

    const profile = user.barberProfile;
    if (profile.isPubliclyVisible !== isActive) {
      const result = await this.profileRepository.update(
        { id: profile.id },
        { isPubliclyVisible: isActive },
      );
      if (result.affected === 0) {
        throw new NotFoundException('پروفایل آرایشگر یافت نشد');
      }
      this.notifyPublicProfileChanged(userId, profile.slug);
    }

    return { id: userId, isActive: isActive && user.isActive };
  }

  /**
   * Explicit, admin-reviewed repair for accounts disabled by the old switch.
   * All roles regain access, but the profile stays hidden until a separate
   * visibility action. Never do this automatically during schema migration.
   */
  async restoreBarberAccount(userId: number) {
    const result = await this.userRepo.manager.transaction(async manager => {
      const users = manager.getRepository(User);
      const profiles = manager.getRepository(BarberProfile);
      const user = await users.findOne({
        where: { id: userId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!user || !user.roles?.includes(Role.Barber)) {
        throw new NotFoundException('آرایشگر یافت نشد');
      }
      const profile = await profiles.findOne({
        where: { userId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!profile) throw new NotFoundException('پروفایل آرایشگر یافت نشد');

      if (!user.isActive) {
        await profiles.update({ id: profile.id }, { isPubliclyVisible: false });
        await users.update({ id: userId }, { isActive: true });
        return { changed: true, slug: profile.slug, isActive: false };
      }
      return {
        changed: false,
        slug: profile.slug,
        isActive: profile.isPubliclyVisible,
      };
    });

    if (result.changed) this.notifyPublicProfileChanged(userId, result.slug);
    return { id: userId, isActive: result.isActive, isAccountActive: true };
  }

  /** Administrators can replace or clear a locked public slug. */
  async updateAdminSlug(userId: number, rawSlug: string | null) {
    let slug: string | null = null;
    if (rawSlug !== null && rawSlug.trim() !== '') {
      const validation = validatePublicPageSlug(rawSlug);
      if (!validation.valid) throw new BadRequestException(validation.reason);
      slug = validation.slug;
    }
    let previousSlug: string | null = null;
    try {
      await this.profileRepository.manager.transaction(async manager => {
        const profiles = manager.getRepository(BarberProfile);
        const profile = await profiles.findOne({
          where: { userId },
          lock: { mode: 'pessimistic_write' },
        });
        if (!profile) throw new NotFoundException('پروفایل آرایشگر یافت نشد');
        previousSlug = profile.slug ?? null;
        if (slug === previousSlug) return;
        if (slug) {
          const existing = await profiles.findOne({ where: { slug } });
          if (existing && existing.id !== profile.id) {
            throw new ConflictException(
              'این اسلاگ قبلاً توسط سالن دیگری انتخاب شده است',
            );
          }
        }
        profile.slug = slug;
        await profiles.save(profile);
      });
    } catch (error) {
      if (isDuplicateEntryError(error)) {
        throw new ConflictException(
          'این اسلاگ قبلاً توسط سالن دیگری انتخاب شده است',
        );
      }
      throw error;
    }
    if (previousSlug !== slug) {
      this.notifyPublicProfileChanged(userId, previousSlug);
      this.notifyPublicProfileChanged(userId, slug);
    }
    return { userId, slug, previousSlug };
  }

  async remove(id: number, actorId?: number) {
    const user = await this.userRepo.findOne({
      where: { id },
      relations: { barberProfile: true },
    });
    if (!user || !user.roles?.includes(Role.Barber) || !user.barberProfile) {
      throw new NotFoundException('آرایشگر یافت نشد');
    }
    if (user.roles.includes(Role.Admin) || user.id === actorId) {
      throw new BadRequestException('حذف حساب مدیر یا حساب خودتان مجاز نیست');
    }

    const manager = this.userRepo.manager;
    const [bookings, payments, transactions, referrals, pagePurchases] =
      await Promise.all([
        manager
          .getRepository(Booking)
          .count({ where: { barberId: user.barberProfile.id } }),
        manager.getRepository(Payment).count({ where: { userId: id } }),
        manager
          .getRepository(Transaction)
          .createQueryBuilder('transaction')
          .innerJoin('transaction.wallet', 'wallet')
          .where('wallet.userId = :userId', { userId: id })
          .getCount(),
        manager
          .getRepository(Referral)
          .count({ where: [{ referrerUserId: id }, { referredUserId: id }] }),
        manager
          .getRepository(BarberPublicPagePurchase)
          .count({ where: { userId: id } }),
      ]);

    if (bookings || payments || transactions || referrals || pagePurchases) {
      throw new ConflictException(
        'این آرایشگر سابقهٔ رزرو، پرداخت یا تراکنش دارد و برای حفظ سوابق قابل حذف نیست؛ می‌توانید او را غیرفعال کنید.',
      );
    }

    /** Club records and account deletion must succeed or roll back together. */
    await manager.transaction(async tx => {
      await tx.getRepository(ClubCustomer).delete({ customerId: id });
      await tx.getRepository(User).delete(id);
    });
    // Invalidate only after commit, so a cache refill cannot see the old row.
    this.notifyPublicProfileChanged(id, user.barberProfile.slug);
    return { id };
  }

  async reviewBarber(
    idOrUserId: number | string,
    dto: ReviewBarberDto,
  ): Promise<any> {
    const normalizedId =
      typeof idOrUserId === 'string'
        ? toEnglishDigits(idOrUserId.trim())
        : String(idOrUserId);
    const numericUserId = Number(normalizedId);

    let resolvedUserId = numericUserId;
    if (!Number.isInteger(numericUserId) || numericUserId < 1) {
      const profileByUuid = await this.profileRepository.findOne({
        where: { id: normalizedId },
      });
      if (!profileByUuid) {
        throw new NotFoundException('پروفایل آرایشگر برای این کاربر یافت نشد');
      }
      resolvedUserId = profileByUuid.userId;
    }

    // چون id دریافتی از فرانت User.id است
    const user = await this.userRepo.findOne({
      where: {
        id: resolvedUserId,
      },
      relations: {
        barberProfile: {
          province: true,
          city: true,
        },
      },
    });

    if (!user) {
      throw new NotFoundException('کاربر مورد نظر یافت نشد');
    }

    // بررسی اینکه کاربر واقعاً آرایشگر است
    if (!user.roles?.includes(Role.Barber)) {
      throw new BadRequestException('کاربر مورد نظر آرایشگر نیست');
    }

    const barber = user.barberProfile;

    if (!barber) {
      throw new NotFoundException('پروفایل آرایشگر برای این کاربر یافت نشد');
    }

    const wasApproved = Boolean(barber.isApproved);
    const hasPendingToApply = Boolean(
      barber.pendingChanges && barber.pendingStatus === 'pending',
    );
    const filesToDeleteAfterSave: string[] = [];

    // تایید پروفایل (ثبت‌نام اولیه یا ویرایش پروفایل)
    if (dto.isApproved === true) {
      if (hasPendingToApply && barber.pendingChanges) {
        const pending = barber.pendingChanges;

        if (pending.fullName !== undefined && pending.fullName.trim()) {
          user.fullName = pending.fullName.trim();
          await this.userRepo.save(user);
        }

        if (pending.salonName !== undefined) {
          barber.salonName = pending.salonName;
        }

        if (pending.activityType !== undefined) {
          barber.activityType = pending.activityType ?? null;
        }

        if ('provinceId' in pending) {
          barber.provinceId = pending.provinceId ?? null;
          barber.province = (pending.provinceId
            ? { id: pending.provinceId }
            : null) as unknown as Province;
        }

        if ('cityId' in pending) {
          barber.cityId = pending.cityId ?? null;
          barber.city = (pending.cityId
            ? { id: pending.cityId }
            : null) as unknown as City;
        }

        if (pending.address !== undefined) {
          barber.address = pending.address;
        }

        if (pending.bio !== undefined) {
          barber.bio = pending.bio ?? null;
        }

        if (pending.profileImage !== undefined) {
          if (
            barber.profileImage &&
            barber.profileImage !== pending.profileImage
          ) {
            filesToDeleteAfterSave.push(barber.profileImage);
          }
          barber.profileImage = pending.profileImage ?? null;
        }

        if (pending.portfolioImages !== undefined) {
          const oldImages = barber.portfolioImages ?? [];
          for (const oldImage of oldImages) {
            if (!pending.portfolioImages.includes(oldImage)) {
              filesToDeleteAfterSave.push(oldImage);
            }
          }
          barber.portfolioImages = pending.portfolioImages;
        }
      }

      barber.isApproved = true;
      barber.rejectionReason = null;
      barber.pendingChanges = null;
      barber.pendingStatus = 'none';
      barber.pendingRejectionReason = null;
    } else {
      // رد پروفایل یا رد تغییرات جدید
      const reason = dto.rejectionReason?.trim();

      if (!reason) {
        throw new BadRequestException(
          'برای رد کردن پروفایل، وارد کردن دلیل الزامی است',
        );
      }

      if (wasApproved) {
        // آرایشگر از قبل تایید شده است: پروفایل قبلی همچنان برای همه فعال می‌ماند
        // و فقط وضعیت ویرایش جدید به «رد شده» تغییر می‌کند.
        barber.isApproved = true;
        barber.rejectionReason = null;
        barber.pendingStatus = 'rejected';
        barber.pendingRejectionReason = reason;
      } else {
        barber.isApproved = false;
        barber.rejectionReason = reason;
        barber.pendingStatus = 'none';
        barber.pendingRejectionReason = null;
      }
    }

    const updatedBarber = await this.profileRepository.save(barber);

    if (filesToDeleteAfterSave.length > 0) {
      this.filesService?.deleteFiles(filesToDeleteAfterSave);
    }

    // تایید ادمین (ثبت‌نام اولیه یا اعمال ویرایشِ در انتظار) دادهٔ عمومی را
    // عوض می‌کند؛ کشِ صفحه‌های عمومی فرانت باید همان لحظه تازه شود تا نه
    // اطلاعات قدیمی دیده شود و نه صفحهٔ آرایشگرِ تازه‌تاییدشده ۴۰۴ بماند.
    if (dto.isApproved === true) {
      this.notifyPublicProfileChanged(user.id, updatedBarber.slug);
    }

    // ارسال پیامک تایید پروفایل با قالب 172833 در صورت تایید ثبت‌نام یا تایید ویرایش
    if (dto.isApproved === true && (!wasApproved || hasPendingToApply)) {
      await this.bookingSmsService?.sendBarberProfileApprovedToBarber(
        user.phone,
        { barberName: user.fullName },
      );
    }

    return {
      status: 200,
      message: dto.isApproved
        ? 'پروفایل آرایشگر با موفقیت تایید شد'
        : wasApproved
          ? 'تغییرات جدید پروفایل رد شد؛ نسخهٔ قبلی پروفایل همچنان برای کاربران فعال است'
          : 'پروفایل آرایشگر رد شد',
      data: {
        id: user.id,
        fullName: user.fullName,
        salonName: updatedBarber.salonName,
        isApproved: updatedBarber.isApproved,
        rejectionReason: updatedBarber.rejectionReason,
        pendingStatus: updatedBarber.pendingStatus,
        pendingRejectionReason: updatedBarber.pendingRejectionReason,
      },
    };
  }
}
