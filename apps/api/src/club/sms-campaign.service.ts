import {
  BadRequestException,
  HttpException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { BaleNotificationService } from 'src/bale/bale-notification.service';
import { BarberProfile } from 'src/barber/entities/barber.entity';
import { getPagination } from 'src/common/database/query';
import { Role } from 'src/common/enum/role.enum';
import { SmsIrService } from 'src/common/services/sms-ir.service';
import {
  isValidIranMobile,
  normalizeIranMobile,
} from 'src/common/utils/phone.util';
import { hasRole } from 'src/common/utils/roles.util';
import { countSmsSegments } from 'src/common/utils/sms-segments';
// فقط برای تایپ؛ ورودی زنده با توکن `USER_SUBSCRIPTION_SERVICE` انجام
// می‌شود تا زنجیرهٔ `@nestjs/schedule` وارد ماژول کلاب و تست‌هایش نشود
// (همان الگوی `BarberService`).
import type { UserSubscriptionService } from 'src/subscription/user-subscription.service';
import { In, QueryDeepPartialEntity, Repository } from 'typeorm';

import { SMS_CAMPAIGN_MAX_RECIPIENTS, SmsCampaignStatus } from './constants';
import { AdminSmsCampaignQueryDto } from './dto/admin-sms-campaign-query.dto';
import { CreateSmsCampaignDto } from './dto/create-sms-campaign.dto';
import { ClubCustomer } from './entities/club-customer.entity';
import {
  SmsCampaign,
  SmsCampaignRecipient,
} from './entities/sms-campaign.entity';

/** نمای یک کمپین برای پنل آرایشگر. */
export interface SmsCampaignBarberView {
  id: string;
  status: SmsCampaignStatus;
  message: string;
  recipientCount: number;
  sentCount: number;
  recipients: SmsCampaignRecipient[];
  reviewNote: string | null;
  reviewedAt: Date | null;
  sentAt: Date | null;
  sendError: string | null;
  createdAt: Date;
}

/** نمای یک کمپین برای پنل ادمین (با هویت آرایشگر). */
export interface SmsCampaignAdminView extends SmsCampaignBarberView {
  salonName: string | null;
  barberFullName: string | null;
  barberPhone: string | null;
  packId: string | null;
  cost: number | null;
}

/**
 * کمپین ارسال گروهی پیامک باشگاه مشتریان.
 *
 * جریان کامل:
 * ۱) آرایشگر مشتریان را انتخاب می‌کند، متن می‌نویسد و ثبت می‌کند
 *    (`submit` → status=pending، اسنپ‌شات شماره‌ها).
 * ۲) فقط ادمین می‌تواند تأیید (`approve`) یا رد (`reject`) کند — مسیر
 *    ارسال واقعی از اینجا به بعد باز می‌شود.
 * ۳) تأیید → `SmsIrService.sendBulk` (سقف ۱۰۰ شماره) → sent/failed؛
 *    شکست با «تلاش مجدد» (`retry`) قابل تکرار است.
 *
 * ادعای وضعیت با `update({ id, status })` شرطی انجام می‌شود تا دو
 * درخواست همزمان تأیید، دو بار ارسال نکنند.
 */
@Injectable()
export class SmsCampaignService {
  /** ارسالی که وسط کار مانده (مثلاً کرش سرور) بعد از این مدت «تلاش مجدد» می‌پذیرد. */
  private static readonly STALE_SENDING_MS = 2 * 60 * 1000;

  private readonly logger = new Logger(SmsCampaignService.name);

  constructor(
    @InjectRepository(SmsCampaign)
    private campaignRepo: Repository<SmsCampaign>,
    @InjectRepository(ClubCustomer)
    private customerRepo: Repository<ClubCustomer>,
    @InjectRepository(BarberProfile)
    private barberProfileRepo: Repository<BarberProfile>,
    private smsIrService: SmsIrService,
    @Inject('USER_SUBSCRIPTION_SERVICE')
    private readonly userSubscriptionService: UserSubscriptionService,

    /**
     * اعلان بله برای ادمین هنگام ثبت کمپین «در انتظار تأیید».
     *
     * `@Optional()` عمدی است، نه سهل‌انگاری: `BaleNotificationService` از
     * ماژول `@Global` بله می‌آید و در چند تست/محیط بدون بله ساخته نمی‌شود.
     * اجباری‌کردنش بوت API را در آن محیط‌ها می‌شکند، در حالی که اعلان
     * یک قابلیت جانبی است و **هرگز** نباید ثبت کمپین را متوقف کند.
     */
    @Optional()
    private readonly baleNotificationService?: BaleNotificationService,
  ) {}

  private async getBarberProfile(userId: number): Promise<BarberProfile> {
    const barber = await this.barberProfileRepo.findOne({ where: { userId } });
    if (!barber) {
      throw new NotFoundException('پروفایل آرایشگر یافت نشد');
    }
    return barber;
  }

  /* ─────────────────  سمت آرایشگر  ───────────────── */

  /**
   * ارسال فوری یک پیامک خودکار از طرف یک کاربر — **بدون** نیاز به تأیید ادمین.
   *
   * ⚠️ برخلاف `submit`، این متد کمپین `pending` نمی‌سازد. سیاست محصول:
   * پیامک دستی (متن دلخواه) تأیید ادمین دارد، اما پیامک تولد/ترمیم که
   * متنش را خود آرایشگر تنظیم کرده و مخاطبش مشتریان خودش است، نباید
   * روزها در صف بماند — وگرنه «مقیم روز تولد» بی‌معنا می‌شود.
   *
   * سهمیه اینجا کسر نمی‌شود (فراخوان مسئول است) تا با شکست ارسال،
   * اعتبار هدر نرود.
   */
  async sendSingleForUser(
    userId: number,
    input: { message: string; phone: string },
  ): Promise<void> {
    // `getBarberProfile` هم‌زمان دسترسی (وجود پروفایل) را تأیید می‌کند.
    await this.getBarberProfile(userId);
    await this.sendSingleAutomatic(input);
  }

  /**
   * ارسال یک پیامکِ تک‌گیرنده‌ای برای «پیامک خودکار» (تولد/ترمیم).
   *
   * چرا اینجا و نه در سرویس خودکار؟ چون `SmsIrService` و مدیریت خطاها
   * اینجا متمرکز است و پیامک خودکار باید همان مسیر/همان رفتار خطا را
   * داشته باشد. تفاوت مهم با `sendBulk`: اینجا متن **برای هر گیرنده**
   * متفاوت است (نام مشتری جای‌گذاری شده)، پس bulk ممکن نیست و هر پیامک
   * جداگانه با `sendTemplate`/bulk تک‌نفره نمی‌رود — از `sendBulk` با یک
   * شماره استفاده می‌شود تا همان قالب/سقف/رصد خطا حفظ شود.
   *
   * ⚠️ این متد **سهمیه کسر نمی‌کند**؛ کسر در سرویس خودکار و فقط برای
   * ارسال‌های موفق انجام می‌شود تا با شکست ارسال، اعتبار هدر نرود.
   */
  async sendSingleAutomatic(input: {
    message: string;
    phone: string;
  }): Promise<void> {
    await this.smsIrService.sendBulk({
      messageText: input.message,
      mobiles: [input.phone],
    });
  }

  /**
   * ثبت کمپین جدید توسط آرایشگر — در انتظار تأیید ادمین.
   * شماره‌ها از رکوردهای **همین** آرایشگر خوانده، نرمال و اسنپ‌شات
   * می‌شوند؛ شمارهٔ نامعتبر با نام مشتری رد می‌شود.
   */
  async submit(userId: number, dto: CreateSmsCampaignDto) {
    const barber = await this.getBarberProfile(userId);

    const customers = await this.customerRepo.find({
      where: { id: In(dto.customerIds), barberId: barber.id },
    });
    if (customers.length !== new Set(dto.customerIds).size) {
      const found = new Set(customers.map(customer => customer.id));
      const missing = dto.customerIds.filter(id => !found.has(id)).length;
      throw new BadRequestException(
        `${missing} مورد انتخاب‌شده در باشگاه مشتریان شما پیدا نشد`,
      );
    }

    const seen = new Set<string>();
    const recipients: SmsCampaignRecipient[] = [];
    for (const customer of customers) {
      const phone = normalizeIranMobile(customer.phone);
      if (typeof phone !== 'string' || !isValidIranMobile(phone)) {
        throw new BadRequestException(
          `شمارهٔ «${customer.fullName}» معتبر نیست؛ ابتدا پروندهٔ او را اصلاح کنید`,
        );
      }
      if (seen.has(phone)) continue;
      seen.add(phone);
      recipients.push({ fullName: customer.fullName, phone });
    }

    if (!recipients.length) {
      throw new BadRequestException('هیچ شمارهٔ معتبری برای ارسال وجود ندارد');
    }
    if (recipients.length > SMS_CAMPAIGN_MAX_RECIPIENTS) {
      throw new BadRequestException(
        'حداکثر ۱۰۰ شماره در هر ارسال گروهی مجاز است',
      );
    }

    /*
     * شرط استفاده: آرایشگر باید اشتراک پیامکی فعال داشته باشد و سهمیه‌اش
     * به اندازهٔ «تعداد پیامک متن × تعداد گیرنده» برسد. تعداد پیامک متن
     * با همان قاعدهٔ شمارش SMS.ir حساب می‌شود (اینجا و دوباره پیش از
     * ارسال واقعی در `executeSend`، چون سهمیه ممکن است تا تأیید ادمین
     * توسط نوبت‌های دیگر مصرف شود).
     */
    await this.assertSmsQuota(
      userId,
      countSmsSegments(dto.message),
      recipients.length,
    );

    const campaign = await this.campaignRepo.save(
      this.campaignRepo.create({
        barberId: barber.id,
        message: dto.message.trim(),
        status: 'pending',
        recipients,
        recipientCount: recipients.length,
      }),
    );

    /*
     * اعلان ادمین در بله — دقیقاً همان الگویی که برای «درخواست برداشت» و
     * «ثبت‌نام آرایشگر» استفاده شده است:
     *   • `void` + `catch` تا کندی/خطای شبکهٔ بله هرگز ثبت کمپین را کند یا
     *     خراب نکند؛ کمپین همین حالا در دیتابیس `pending` شده است.
     *   • کل فراخوانی در try/catch تا حتی خطای همگام (مثلاً نبود متد در یک
     *     نسخهٔ قدیمی mock تست) جریان اصلی را نشکند.
     *
     * بدون این اعلان، درخواست صف تأیید فقط با بازکردن دستی پنل دیده
     * می‌شد و می‌توانست روزها بی‌پاسخ بماند.
     */
    try {
      void this.baleNotificationService
        ?.notifySmsCampaignPendingApproval?.({
          campaignId: campaign.id,
          barberUserId: userId,
          recipientCount: campaign.recipientCount,
          segmentsPerMessage: countSmsSegments(campaign.message),
          message: campaign.message,
        })
        ?.catch?.(() => undefined);
    } catch {
      // اعلان جانبی است؛ شکستش نباید ثبت موفق کمپین را به خطا تبدیل کند.
    }

    return this.toBarberView(campaign);
  }

  /** آخرین کمپین‌های آرایشگر (حداکثر ۵۰ مورد اخیر). */
  async listMine(userId: number): Promise<SmsCampaignBarberView[]> {
    const barber = await this.getBarberProfile(userId);
    const campaigns = await this.campaignRepo.find({
      where: { barberId: barber.id },
      order: { createdAt: 'DESC' },
      take: 50,
    });
    return campaigns.map(campaign => this.toBarberView(campaign));
  }

  /** جزئیات کمپین برای صاحبش یا ادمین (کاربر عادی دیگری 404 می‌گیرد). */
  async findOneForUser(
    id: string,
    user: { id: number; roles: string[] },
  ): Promise<SmsCampaignBarberView> {
    const campaign = await this.campaignRepo.findOne({ where: { id } });
    if (!campaign) {
      throw new NotFoundException('کمپین یافت نشد');
    }
    if (!hasRole(user.roles, Role.Admin)) {
      const barber = await this.getBarberProfile(user.id);
      if (campaign.barberId !== barber.id) {
        // نشت وجود رکورد به کاربر دیگر: مثل «یافت نشد» رفتار می‌کنیم.
        throw new NotFoundException('کمپین یافت نشد');
      }
    }
    return this.toBarberView(campaign);
  }

  /* ─────────────────  سمت ادمین  ───────────────── */

  /** فهرست کمپین‌ها با فیلتر وضعیت + هویت آرایشگر (بدون دست‌زدن به User حساس). */
  async listAdmin(query: AdminSmsCampaignQueryDto) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 10;

    const qb = this.campaignRepo
      .createQueryBuilder('campaign')
      .leftJoin('campaign.barber', 'barber')
      .leftJoin('barber.user', 'user')
      .addSelect('barber.salonName')
      .addSelect('user.fullName')
      .addSelect('user.phone')
      .orderBy('campaign.createdAt', 'DESC');

    if (query.status) {
      qb.andWhere('campaign.status = :status', { status: query.status });
    }

    const { skip, take } = getPagination(page, limit);
    const [campaigns, total] = await qb.skip(skip).take(take).getManyAndCount();

    return {
      data: campaigns.map(campaign => this.toAdminView(campaign)),
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  async findOneAdmin(id: string): Promise<SmsCampaignAdminView> {
    return this.toAdminView(await this.requireCampaign(id));
  }

  /** تأیید ادمین → ارسال واقعی از طریق SMS.ir bulk. */
  async approve(id: string, adminId: number): Promise<SmsCampaignAdminView> {
    const campaign = await this.requireCampaign(id);
    if (campaign.status !== 'pending') {
      throw new BadRequestException('فقط کمپین در انتظار تأیید قابل ارسال است');
    }
    await this.claim(campaign, 'pending', {
      status: 'sending',
      reviewedBy: adminId,
      reviewedAt: new Date(),
      reviewNote: null,
    });
    return this.executeSend(campaign);
  }

  /** ردِ کمپین توسط ادمین — یادداشت برای نمایش به آرایشگر. */
  async reject(
    id: string,
    adminId: number,
    note?: string,
  ): Promise<SmsCampaignAdminView> {
    const campaign = await this.requireCampaign(id);
    if (campaign.status !== 'pending') {
      throw new BadRequestException('فقط کمپین در انتظار تأیید قابل رد است');
    }
    await this.claim(campaign, 'pending', {
      reviewedBy: adminId,
      reviewedAt: new Date(),
      reviewNote: note?.trim() || null,
      status: 'rejected',
    });
    return this.toAdminView({
      ...campaign,
      status: 'rejected',
      reviewedBy: adminId,
      reviewedAt: new Date(),
      reviewNote: note?.trim() || null,
    });
  }

  /** تلاش مجدد برای ارسال‌های ناموفق (یا ارسالِ مانده‌ در مسیر بیش از ۲ دقیقه). */
  async retry(id: string, adminId: number): Promise<SmsCampaignAdminView> {
    const campaign = await this.requireCampaign(id);
    const staleSending =
      campaign.status === 'sending' &&
      Date.now() - new Date(campaign.updatedAt).getTime() >
        SmsCampaignService.STALE_SENDING_MS;

    if (campaign.status !== 'failed' && !staleSending) {
      throw new BadRequestException(
        'فقط ارسال‌های ناموفق قابل تلاش مجدد هستند',
      );
    }
    await this.claim(campaign, campaign.status, {
      reviewedBy: adminId,
      reviewedAt: new Date(),
      sendError: null,
      status: 'sending',
    });
    return this.executeSend(campaign);
  }

  /* ─────────────────  جزئیات  ───────────────── */

  private async requireCampaign(id: string): Promise<SmsCampaign> {
    const campaign = await this.campaignRepo.findOne({
      where: { id },
      relations: { barber: { user: true } },
    });
    if (!campaign) {
      throw new NotFoundException('کمپین یافت نشد');
    }
    return campaign;
  }

  /**
   * ادعای شرطی وضعیت: فقط وقتی status هنوز همان چیزی است که دیدیم،
   * update اعمال می‌شود (affected=0 یعنی همزمان بررسی شده).
   */
  private async claim(
    campaign: SmsCampaign,
    expectedStatus: SmsCampaignStatus,
    patch: QueryDeepPartialEntity<SmsCampaign>,
  ): Promise<void> {
    const result = await this.campaignRepo.update(
      { id: campaign.id, status: expectedStatus },
      patch,
    );
    if (!result.affected) {
      throw new BadRequestException('این کمپین همزمان بررسی شده است');
    }
  }

  private async executeSend(
    campaign: SmsCampaign,
  ): Promise<SmsCampaignAdminView> {
    const segments = countSmsSegments(campaign.message);
    const recipientCount = campaign.recipientCount;

    /*
     * شرط استفاده پیش از هر ارسال واقعی: اشتراک فعال + سهمیهٔ کافی
     * (پیامک متن × تعداد گیرنده). بدون سهمیه، کمپین failed می‌شود و
     * هیچ پیامکی ارسال نمی‌گردد؛ بعداً با «تلاش مجدد» قابل ارسال است.
     */
    try {
      await this.assertSmsQuota(
        campaign.barber?.userId,
        segments,
        recipientCount,
      );
    } catch (error) {
      await this.markSendFailed(campaign, error);
      throw error;
    }

    let result: { packId: string; messageIds: number[]; cost: number };
    try {
      result = await this.smsIrService.sendBulk({
        messageText: campaign.message,
        mobiles: campaign.recipients.map(recipient => recipient.phone),
      });
    } catch (error) {
      await this.markSendFailed(campaign, error);
      throw error;
    }

    /*
     * کسر سهمیه فقط پس از ارسال موفق: اگر خودِ ارسال شکست بخورد چیزی
     * کسر نمی‌شود و «تلاش مجدد» دوباره حساب نمی‌شود. اگر کسر به هر
     * دلیل شکست بخورد (مثلاً مصرف هم‌زمان توسط نوبت‌ها)، کمپین همچنان
     * `sent` می‌ماند چون پیامک واقعاً رفته؛ برگرداندن به `failed` باعث
     * ارسال تکراری در «تلاش مجدد» می‌شد. فقط warn می‌شود.
     */
    try {
      await this.userSubscriptionService.deductSms(
        campaign.barber?.userId,
        segments * recipientCount,
        'ارسال گروهی باشگاه مشتریان',
      );
    } catch (error) {
      this.logger.warn(
        `کسر سهمیهٔ کمپین ${campaign.id} پس از ارسال موفق انجام نشد: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }

    const patch = {
      status: 'sent' as const,
      sentAt: new Date(),
      packId: result.packId,
      messageIds: result.messageIds,
      cost: result.cost,
      sentCount: campaign.recipientCount,
      sendError: null,
    };
    await this.campaignRepo.update({ id: campaign.id }, patch);
    return this.toAdminView({ ...campaign, ...patch });
  }

  /**
   * شرط استفاده از ارسال گروهی: اشتراک پیامکی فعال و سهمیهٔ کافی به
   * اندازهٔ «پیامک‌های متن × تعداد گیرنده». هم در ثبت کمپین (آرایشگر)
   * و هم پیش از ارسال واقعی (ادمین) صدا زده می‌شود.
   */
  private async assertSmsQuota(
    userId: number | undefined,
    segments: number,
    recipientCount: number,
  ): Promise<void> {
    if (userId === undefined || !Number.isInteger(userId)) {
      throw new NotFoundException('پروفایل آرایشگر یافت نشد');
    }
    const totalSms = segments * recipientCount;
    const available =
      await this.userSubscriptionService.getAvailableSmsQuota(userId);
    if (available === null) {
      throw new BadRequestException(
        'برای ارسال گروهی پیامک باید اشتراک پیامکی فعال داشته باشید',
      );
    }
    if (available < totalSms) {
      throw new BadRequestException(
        `سهمیه پیامک کافی نیست: این ارسال ${segments} پیامک × ${recipientCount} گیرنده = ${totalSms} پیامک نیاز دارد و شما ${available} پیامک باقی‌مانده دارید`,
      );
    }
  }

  /**
   * ثبت `failed` + پیام خطا؛ برای هر دو مسیرِ شکست (شرط سهمیه و شکست
   * ارسال) تا ادمین هم پیام را ببیند و هم ردیف برای «تلاش مجدد» آماده باشد.
   */
  private async markSendFailed(
    campaign: SmsCampaign,
    error: unknown,
  ): Promise<void> {
    const response =
      error instanceof HttpException ? error.getResponse() : null;
    const message =
      typeof response === 'string'
        ? response
        : typeof (response as { message?: unknown })?.message === 'string'
          ? (response as { message: string }).message
          : 'خطا در ارسال پیامک گروهی';

    await this.campaignRepo.update(
      { id: campaign.id },
      { status: 'failed', sendError: message.slice(0, 500) },
    );
  }

  private toBarberView(campaign: SmsCampaign): SmsCampaignBarberView {
    return {
      id: campaign.id,
      status: campaign.status,
      message: campaign.message,
      recipientCount: campaign.recipientCount,
      sentCount: campaign.sentCount,
      recipients: campaign.recipients ?? [],
      reviewNote: campaign.reviewNote,
      reviewedAt: campaign.reviewedAt,
      sentAt: campaign.sentAt,
      sendError: campaign.sendError,
      createdAt: campaign.createdAt,
    };
  }

  private toAdminView(campaign: SmsCampaign): SmsCampaignAdminView {
    return {
      ...this.toBarberView(campaign),
      salonName: campaign.barber?.salonName ?? null,
      barberFullName: campaign.barber?.user?.fullName ?? null,
      barberPhone: campaign.barber?.user?.phone ?? null,
      packId: campaign.packId ?? null,
      cost:
        campaign.cost !== null && campaign.cost !== undefined
          ? Number(campaign.cost)
          : null,
    };
  }
}
