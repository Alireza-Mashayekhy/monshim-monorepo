import {
  BadRequestException,
  forwardRef,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import * as jalaali from 'jalaali-js';
import { BarberProfile } from 'src/barber/entities/barber.entity';
import { Booking } from 'src/booking/entities/booking.entity';
import { countSmsSegments } from 'src/common/utils/sms-segments';
import { In, Repository } from 'typeorm';

import {
  AUTOMATIC_SMS_DAILY_CAP,
  AUTOMATIC_SMS_MAX_MESSAGE_LENGTH,
  AUTOMATIC_SMS_SEND_HOUR,
  CLUB_AUTOMATIC_SMS_KIND_LABELS,
  ClubAutomaticSmsKind,
  WINBACK_DAY_OF_MONTH_MAX,
  WINBACK_DAY_OF_MONTH_MIN,
  WINBACK_MIN_DAYS_MAX,
} from './automatic-sms.constants';
import {
  automaticSmsDedupeKey,
  daysBetweenIso,
  isEligibleForWinback,
  isSameAnniversary,
  isSendTimeReached,
  tehranDateParts,
  toPersianDateText,
} from './automatic-sms-time.util';
import { assertTemplatePlaceholders } from './dto/update-automatic-sms-settings.dto';
import { ClubAutomaticSmsLog } from './entities/club-automatic-sms-log.entity';
import { ClubAutomaticSmsSettings } from './entities/club-automatic-sms-settings.entity';
import { ClubCustomer } from './entities/club-customer.entity';
import { SmsCampaign } from './entities/sms-campaign.entity';
import { SmsCampaignService } from './sms-campaign.service';
import {
  DEFAULT_BIRTHDAY_TEMPLATE,
  DEFAULT_WINBACK_TEMPLATE,
  renderTemplate,
  TemplatePlaceholder,
} from './sms-template.util';

/** نمای تنظیمات با پیش‌فرض‌های معنا‌دار (حتی وقتی ردیفی ثبت نشده). */
export interface AutomaticSmsSettingsView {
  birthdayEnabled: boolean;
  birthdayMessage: string;
  birthdayPlaceholders: readonly string[];
  winbackEnabled: boolean;
  winbackMessage: string;
  winbackDayOfMonth: number;
  winbackMinDays: number;
  /** سقف خروجی روزانه — برای نمایش در پنل و جلوگیری از انتظار نادرست. */
  dailyCap: number;
  sendHour: number;
  /** آخرین اجرای موفق هر نوع (YYYY-MM-DD تهران). */
  lastBirthdayRunOn: string | null;
  lastWinbackRunOn: string | null;
}

/** یک گیرندهٔ واجد شرایط در پیش‌نمایش. */
export interface AutomaticSmsRecipientPreview {
  customerId: string;
  fullName: string;
  phone: string;
  /** متن نهایی برای همین گیرنده (با نام/سالن/آخرین مراجعه جای‌گذاری‌شده). */
  message: string;
  /** آخرین مراجعه (YYYY-MM-DD) — فقط ترمیم. */
  lastVisitIso: string | null;
  /** دلیل واجد نبودن؛ `null` یعنی واجد است. */
  exclusionReason: string | null;
}

/** جمع‌بندی پیش‌نمایش — عددی که آرایشگر قبل از تأیید می‌بیند. */
export interface AutomaticSmsPreview {
  kind: ClubAutomaticSmsKind;
  totalCustomers: number;
  eligibleCount: number;
  excludedCount: number;
  segmentsPerMessage: number;
  /** پیامک مصرفی = segments × eligibleCount */
  smsCost: number;
  /** سهمیهٔ باقی‌مانده؛ `null` = اشتراک پیامکی فعالی نیست. */
  smsRemaining: number | null;
  recipients: AutomaticSmsRecipientPreview[];
}

/**
 * سرویس «پیامک‌های خودکار» باشگاه مشتریان: تولد و ترمیم.
 *
 * ## چرا یک سرویس جدا از `SmsCampaignService`؟
 * کمپین دستی «متن × تعداد گیرنده» است و ادمین تأییدش می‌کند. پیامک خودکار
 * تکرارشونده است (هر سال/هر ماه) و باید بدون تعامل انسانی ارسال شود؛
 * همچنین منطق انتخاب گیرنده (سالگرد تولد، فاصلهٔ آخرین مراجعه) دارد که
 * در مسیر کمپین دستی وجود ندارد. قفلِ «یک‌بار در روز» و «ضد تکرارِ هر
 * گیرنده» هم فقط اینجا لازم است.
 *
 * ## مسیرهای ارسال (دو مسیر، یک پیاده‌سازی مشترک)
 *  • `processDueAutomaticSms` (cron): هر ۱۰ دقیقه، ساعت ۹ تهران، یک‌بار در روز.
 *  • `sendWinbackNow` (دستی): آرایشگر تاریخ را خودش انتخاب می‌کند.
 *
 * ## چرا ارسالِ خودکار مستقیم است و نه با تأیید ادمین؟
 * کمپین دستی یک متنِ دلخواه است که ممکن است تبلیغاتی/نامناسب باشد؛
 * سیاست محصول تأیید انسانی دارد. پیامک تولد/ترمیم با متنِ از پیش تأییدشدهٔ
 * همان آرایشگر و برای مخاطبانی است که خودش در باشگاه ثبت کرده و رابطهٔ
 * تجاری با آن‌ها دارد؛ منتظر ماندن ادمین باعث می‌شد پیامک تولد روزها
 * دیرتر برسد و کل قابلیت بی‌معنا شود. با این حال سقف روزانه + لاگ کامل
 * + امکان خاموش کردن فوری، ریسک را مهار می‌کند.
 */
@Injectable()
export class ClubAutomaticSmsService {
  private readonly logger = new Logger(ClubAutomaticSmsService.name);

  constructor(
    @InjectRepository(ClubAutomaticSmsSettings)
    private readonly settingsRepo: Repository<ClubAutomaticSmsSettings>,
    @InjectRepository(ClubAutomaticSmsLog)
    private readonly logRepo: Repository<ClubAutomaticSmsLog>,
    @InjectRepository(ClubCustomer)
    private readonly customerRepo: Repository<ClubCustomer>,
    @InjectRepository(BarberProfile)
    private readonly barberRepo: Repository<BarberProfile>,
    @InjectRepository(Booking)
    private readonly bookingRepo: Repository<Booking>,
    @InjectRepository(SmsCampaign)
    private readonly campaignRepo: Repository<SmsCampaign>,
    @Inject(forwardRef(() => SmsCampaignService))
    private readonly campaignService: SmsCampaignService,
    @Inject('USER_SUBSCRIPTION_SERVICE')
    private readonly userSubscriptionService: {
      getAvailableSmsQuota(userId: number): Promise<number | null>;
      deductSms(
        userId: number,
        count?: number,
        reason?: string,
      ): Promise<unknown>;
    },
  ) {}

  /* ─────────────────────────  تنظیمات  ───────────────────────── */

  /** تنظیمات آرایشگر با پیش‌فرض‌ها (حتی وقتی هرگز ذخیره نشده). */
  async getSettings(userId: number): Promise<AutomaticSmsSettingsView> {
    const barber = await this.getBarber(userId);
    const row = await this.settingsRepo.findOne({
      where: { barberId: barber.id },
    });
    return this.toSettingsView(row);
  }

  /**
   * ذخیرهٔ تنظیمات — هر فیلد مستقل است (PATCH واقعی).
   *
   * ⚠️ فقط فیلدهایی که در بدنه آمده‌اند اعمال می‌شوند. قبلاً در باشگاه
   * مشتریان باگ مشابهی بود که یک ویرایش، بقیهٔ فیلدها را بازنویسی می‌کرد.
   */
  async updateSettings(
    userId: number,
    dto: {
      birthdayEnabled?: boolean;
      birthdayMessage?: string;
      winbackEnabled?: boolean;
      winbackMessage?: string;
      winbackDayOfMonth?: number;
      winbackMinDays?: number;
    },
  ): Promise<AutomaticSmsSettingsView> {
    const barber = await this.getBarber(userId);

    // جای‌نگهدارهای هر نوع، محدود به همان نوع‌اند: `lastVisit` در متن تولد
    // معنا ندارد و اگر بمانَد، پیامک با «—» می‌رود.
    if (dto.birthdayMessage !== undefined) {
      assertTemplatePlaceholders('متن پیامک تولد', dto.birthdayMessage, [
        'customerName',
        'salonName',
      ] satisfies TemplatePlaceholder[]);
    }
    if (dto.winbackMessage !== undefined) {
      assertTemplatePlaceholders('متن پیامک ترمیم', dto.winbackMessage, [
        'customerName',
        'salonName',
        'lastVisit',
      ] satisfies TemplatePlaceholder[]);
    }
    if (
      dto.winbackDayOfMonth !== undefined &&
      (dto.winbackDayOfMonth < WINBACK_DAY_OF_MONTH_MIN ||
        dto.winbackDayOfMonth > WINBACK_DAY_OF_MONTH_MAX)
    ) {
      throw new BadRequestException(
        `روز ماه باید بین ${WINBACK_DAY_OF_MONTH_MIN} و ${WINBACK_DAY_OF_MONTH_MAX} باشد`,
      );
    }
    if (
      dto.winbackMinDays !== undefined &&
      (dto.winbackMinDays < 0 || dto.winbackMinDays > WINBACK_MIN_DAYS_MAX)
    ) {
      throw new BadRequestException('بازهٔ آخرین مراجعه معتبر نیست');
    }

    let row = await this.settingsRepo.findOne({
      where: { barberId: barber.id },
    });
    if (!row) {
      row = this.settingsRepo.create({ barberId: barber.id });
    }

    if (dto.birthdayEnabled !== undefined)
      row.birthdayEnabled = dto.birthdayEnabled;
    if (dto.birthdayMessage !== undefined) {
      row.birthdayMessage = dto.birthdayMessage.trim();
    }
    if (dto.winbackEnabled !== undefined)
      row.winbackEnabled = dto.winbackEnabled;
    if (dto.winbackMessage !== undefined) {
      row.winbackMessage = dto.winbackMessage.trim();
    }
    if (dto.winbackDayOfMonth !== undefined) {
      row.winbackDayOfMonth = dto.winbackDayOfMonth;
    }
    if (dto.winbackMinDays !== undefined)
      row.winbackMinDays = dto.winbackMinDays;

    await this.settingsRepo.save(row);
    return this.toSettingsView(row);
  }

  private toSettingsView(
    row: ClubAutomaticSmsSettings | null,
  ): AutomaticSmsSettingsView {
    return {
      birthdayEnabled: row?.birthdayEnabled ?? false,
      birthdayMessage:
        row?.birthdayMessage?.trim() || DEFAULT_BIRTHDAY_TEMPLATE,
      birthdayPlaceholders: ['customerName', 'salonName'],
      winbackEnabled: row?.winbackEnabled ?? false,
      winbackMessage: row?.winbackMessage?.trim() || DEFAULT_WINBACK_TEMPLATE,
      winbackDayOfMonth: row?.winbackDayOfMonth ?? 1,
      winbackMinDays: row?.winbackMinDays ?? 60,
      dailyCap: AUTOMATIC_SMS_DAILY_CAP,
      sendHour: AUTOMATIC_SMS_SEND_HOUR,
      lastBirthdayRunOn: row?.lastBirthdayRunOn ?? null,
      lastWinbackRunOn: row?.lastWinbackRunOn ?? null,
    };
  }

  /* ─────────────────────────  پیش‌نمایش  ───────────────────────── */

  /**
   * پیش‌نمایش تولد: چه کسانی **امروز** تولد دارند.
   *
   * عمداً از همان تابع `isSameAnniversary` استفاده می‌کند که cron استفاده
   * می‌کند تا پیش‌نمایش و ارسال هرگز اختلاف نداشته باشند.
   */
  async previewBirthday(
    userId: number,
    now = new Date(),
  ): Promise<AutomaticSmsPreview> {
    const barber = await this.getBarber(userId);
    const settings = await this.getSettings(userId);
    const today = tehranDateParts(now);

    const customers = await this.customerRepo.find({
      where: { barberId: barber.id },
      relations: { customer: true },
    });

    const recipients = customers.map(customer =>
      this.buildBirthdayRecipient({
        customer,
        barber,
        template: settings.birthdayMessage,
        today,
      }),
    );

    return this.summarize({
      kind: 'birthday',
      recipients,
      userId,
    });
  }

  /**
   * پیش‌نمایش ترمیم با انتخاب مشتریان و بازهٔ دلخواه.
   *
   * `lastVisitIso` از جدول رزروها می‌آید، نه از `club_customers`:
   * تاریخچهٔ حضور فقط در رزروها هست و ستون جداگانه‌ای برایش وجود ندارد.
   */
  async previewWinback(
    userId: number,
    input: {
      customerIds: string[];
      minDaysSinceLastVisit?: number;
      message?: string;
    },
    now = new Date(),
  ): Promise<AutomaticSmsPreview> {
    const barber = await this.getBarber(userId);
    const settings = await this.getSettings(userId);
    const today = tehranDateParts(now);
    const minDays = input.minDaysSinceLastVisit ?? settings.winbackMinDays;

    const customers = await this.requireCustomers(barber.id, input.customerIds);
    const lastVisits = await this.lastVisitByCustomerId(
      barber.id,
      customers.map(customer => customer.customerId),
    );

    const template = input.message?.trim() || settings.winbackMessage;

    const recipients = customers.map(customer => {
      const lastVisit = lastVisits.get(customer.customerId) ?? null;
      return {
        customerId: customer.id,
        fullName: customer.fullName,
        phone: customer.phone,
        lastVisitIso: lastVisit,
        message: this.renderForCustomer({
          template,
          customerName: customer.fullName,
          salonName: barber.salonName,
          lastVisitIso: lastVisit,
        }),
        exclusionReason: this.winbackExclusionReason(
          lastVisit,
          today.isoDate,
          minDays,
        ),
      } satisfies AutomaticSmsRecipientPreview;
    });

    return this.summarize({ kind: 'winback', recipients, userId });
  }

  /**
   * آمار داشبورد: امروز چند تولد، چند نفر «مدت‌ها نیامده»، سهمیه.
   *
   * این همان چیزی است که آرایشگر در دراور می‌بیند تا بدون کلیک کردن
   * بفهمد قابلیت چه چیزی برایش آماده کرده.
   */
  async getInsights(userId: number, now = new Date()) {
    const barber = await this.getBarber(userId);
    const settings = await this.getSettings(userId);
    const today = tehranDateParts(now);

    const customers = await this.customerRepo.find({
      where: { barberId: barber.id },
      relations: { customer: true },
    });

    const withBirthDate = customers.filter(customer =>
      Boolean(this.resolveBirthDate(customer)),
    );
    const birthdaysToday = withBirthDate.filter(customer => {
      const date = this.resolveBirthDate(customer);
      if (!date) return false;
      return isSameAnniversary(date.getMonth() + 1, date.getDate(), today);
    });

    const lastVisits = await this.lastVisitByCustomerId(
      barber.id,
      customers.map(customer => customer.customerId),
    );
    const winbackEligible = customers.filter(customer => {
      const lastVisit = lastVisits.get(customer.customerId) ?? null;
      return !this.winbackExclusionReason(
        lastVisit,
        today.isoDate,
        settings.winbackMinDays,
      );
    });

    const quota = await this.safeQuota(userId);

    return {
      /** کل مشتریان باشگاه */
      totalCustomers: customers.length,
      /** چند نفر تاریخ تولد ثبت‌شده دارند (پایهٔ پیامک تولد) */
      customersWithBirthDate: withBirthDate.length,
      /** مشتریان بدون تاریخ تولد — بی‌صدا از قابلیت جا می‌مانند */
      customersWithoutBirthDate: customers.length - withBirthDate.length,
      /** متولدین امروز */
      birthdaysToday: birthdaysToday.length,
      /** واجد شرایط ترمیم با بازهٔ فعلی */
      winbackEligible: winbackEligible.length,
      smsRemaining: quota,
      todayIso: today.isoDate,
      sendHour: AUTOMATIC_SMS_SEND_HOUR,
      sendTimeReached: isSendTimeReached(now, AUTOMATIC_SMS_SEND_HOUR),
    };
  }

  /* ─────────────────────────  ارسال دستی ترمیم  ───────────────────────── */

  /**
   * ثبت «پیامک ترمیم با تاریخ دستی» برای مشتریان انتخاب‌شده.
   *
   * تصمیم محصول: آرایشگر برای هر مشتری **روز مشخص** را انتخاب می‌کند و
   * پیامک در همان روز ساعت ۹ صبح تهران می‌رود (نه فوری، نه ماهانه).
   *
   * چرا ردیف‌ها از همین حالا در دیتابیس نوشته می‌شوند؟ چون کاربر باید
   * بعداً ببیند «چه چیزی برای کِی زمان‌بندی شده» و بتواند لغو کند؛ اگر
   * فقط در حافظه بود، ری‌استارت یعنی از دست رفتن قرار پیامک.
   *
   * ⚠️ **برخلاف کمپین دستی، تأیید ادمین لازم نیست.** ترمیم یک یادآوری
   * شخصیِ تک‌گیرنده است (هم‌ردهٔ یادآوری نوبت)، نه ارسال انبوه تبلیغاتی؛
   * متن را هم خود آرایشگر نوشته. اگر تأیید ادمین می‌خواست، «ساعت ۹ صبح
   * روز انتخابی» عملاً بی‌معنا می‌شد، چون ممکن بود روزها در صف بماند.
   * سقف روزانه (`AUTOMATIC_SMS_DAILY_CAP`) و کنترل سهمیه همچنان اعمال
   * می‌شوند.
   */
  async createWinbackCampaign(
    userId: number,
    input: {
      customerIds: string[];
      scheduledOn: string;
      minDaysSinceLastVisit?: number;
      message?: string;
    },
    now = new Date(),
  ): Promise<{
    id: string;
    recipientCount: number;
    skippedCount: number;
    scheduledOn: string;
  }> {
    const barber = await this.getBarber(userId);
    const settings = await this.getSettings(userId);
    const today = tehranDateParts(now);
    const minDays = input.minDaysSinceLastVisit ?? settings.winbackMinDays;

    /*
     * تاریخ باید «امروز یا بعد» باشد. تاریخ گذشته یعنی کاربر اشتباه کرده
     * و پیامک بلافاصله (در تیک بعدی cron) می‌رفت — نتیجه‌ای که هرگز
     * نخواسته.
     */
    this.assertScheduledOn(input.scheduledOn, today.isoDate);

    const customers = await this.requireCustomers(barber.id, input.customerIds);
    const lastVisits = await this.lastVisitByCustomerId(
      barber.id,
      customers.map(customer => customer.customerId),
    );

    const eligible = customers.filter(
      customer =>
        !this.winbackExclusionReason(
          lastVisits.get(customer.customerId) ?? null,
          today.isoDate,
          minDays,
        ),
    );

    if (eligible.length === 0) {
      throw new BadRequestException(
        'هیچ‌کدام از مشتریان انتخاب‌شده واجد شرایط ترمیم نیستند (مراجعهٔ اخیر دارند)',
      );
    }

    const template = input.message?.trim() || settings.winbackMessage;
    assertTemplatePlaceholders('متن پیامک ترمیم', template, [
      'customerName',
      'salonName',
      'lastVisit',
    ] satisfies TemplatePlaceholder[]);

    /*
     * متن نهایی هر گیرنده را یک‌بار همین‌جا می‌سازیم و هم برای بررسی سهمیه
     * و هم برای ذخیرهٔ ردیف استفاده می‌کنیم. اگر برای سهمیه از قالب خام
     * استفاده می‌شد، `{{customerName}}` و `{{lastVisit}}` جای خودشان را
     * با مقدار واقعی عوض می‌کردند و طول/تعداد سگمنت‌ها فرق می‌کرد — یعنی
     * سهمیهٔ اعلام‌شده با سهمیهٔ مصرفی یکی نبود.
     */
    const messageByCustomerId = new Map(
      eligible.map(customer => [
        customer.id,
        this.renderForCustomer({
          template,
          customerName: customer.fullName,
          salonName: barber.salonName,
          lastVisitIso: lastVisits.get(customer.customerId) ?? null,
        }),
      ]),
    );

    // سقف سهمیه: اگر برای امروز/آن روز کافی نیست، همین‌جا با پیام روشن رد شو.
    await this.assertQuotaFor(
      userId,
      eligible.map(customer => messageByCustomerId.get(customer.id) ?? ''),
    );

    /*
     * تاریخ + مشتری در کلید ضدتکرار می‌آید، نه `Date.now()`: این‌طور اگر
     * کاربر دوباره همان درخواست را (مثلاً به‌خاطر خطای شبکه) بفرستد،
     * پیامک دوباره زمان‌بندی نمی‌شود — همان تضمینی که برای تولد داریم.
     */
    const rows = eligible.map(customer =>
      this.logRepo.create({
        barberId: barber.id,
        customerId: customer.id,
        kind: 'winback',
        status: 'scheduled',
        scheduledOn: input.scheduledOn,
        dedupeKey: automaticSmsDedupeKey({
          kind: 'winback',
          customerId: String(customer.customerId),
          cycleKey: `at:${input.scheduledOn}`,
        }),
        customerName: customer.fullName,
        phone: customer.phone,
        message: messageByCustomerId.get(customer.id) ?? '',
      }),
    );

    /*
     * یکتایی کلید یعنی «قبلاً همین مشتری برای همین روز ثبت شده». اینجا
     * به‌جای شکست کل درخواست، ردیف‌های تکراری را نادیده می‌گیریم تا
     * کاربر با «قبلاً ثبت شده» برای بقیه هم بلاک نشود.
     */
    const inserted = await this.logRepo
      .createQueryBuilder()
      .insert()
      .into(ClubAutomaticSmsLog)
      .values(rows)
      .orIgnore()
      .execute();

    /*
     * ⚠️ MySQL هنگام `INSERT IGNORE` تعداد ردیف‌های واقعاً درج‌شده را در
     * `raw.affectedRows` می‌دهد؛ `identifiers` ممکن است خالی باشد. اگر
     * فقط به `identifiers.length` تکیه می‌کردیم، به کاربر «۰ مشتری ثبت شد»
     * نشان می‌دادیم در حالی‌که ردیف‌ها ذخیره شده بودند.
     */
    const insertedCount =
      Number(
        (inserted.raw as { affectedRows?: number } | undefined)?.affectedRows,
      ) ||
      inserted.identifiers.length ||
      0;

    const recipientCount = insertedCount;

    return {
      id: rows[0]?.id ?? '',
      recipientCount,
      skippedCount:
        customers.length -
        eligible.length +
        Math.max(0, rows.length - recipientCount),
      scheduledOn: input.scheduledOn,
    };
  }

  /**
   * ارسال ردیف‌های زمان‌بندی‌شده‌ای که تاریخشان امروز است.
   *
   * ⚠️ چرا `scheduledOn` و نه `createdAt`؟ چون قرارِ کاربر «این روز»
   * است؛ و چرا `status='scheduled'` دوباره بررسی می‌شود؟ چون cron هر
   * ۱۰ دقیقه اجرا می‌شود و بعد از اولین ارسال باید ردیف دیگر واجد نباشد.
   *
   * تاریخ‌های گذشته (سرور در آن روز خواب بود) **هم** ارسال می‌شوند، نه
   * اینکه بی‌صدا دور ریخته شوند: یک پیامک ترمیم با یک روز تأخیر هنوز
   * ارزش دارد، ولی «هیچ‌وقت نرفتن» یعنی کاربر فکر می‌کند قابلیت خراب است.
   */
  private async dispatchScheduledWinback(todayIso: string): Promise<number> {
    const due = await this.logRepo
      .createQueryBuilder('log')
      .where('log.kind = :kind', { kind: 'winback' })
      .andWhere('log.status = :status', { status: 'scheduled' })
      .andWhere('log.scheduledOn IS NOT NULL')
      .andWhere('log.scheduledOn <= :today', { today: todayIso })
      .orderBy('log.scheduledOn', 'ASC')
      .take(AUTOMATIC_SMS_DAILY_CAP * 5)
      .getMany();

    if (due.length === 0) return 0;

    let sent = 0;
    /*
     * ⚠️ `sentRows` جدا نگه داشته می‌شود، نه `due.slice(0, sent)`.
     * نسخهٔ اول با slice کار می‌کرد و اگر ردیف دوم شکست می‌خورد، سهمیهٔ
     * ردیف ***ناموفق*** کسر می‌شد ولی ردیف سوم ارسال‌شده کسر نمی‌شد —
     * یعنی هم اعتبار کاربر بی‌دلیل کم می‌شد، هم پیامکِ رفته رایگان بود.
     */
    const sentRows: ClubAutomaticSmsLog[] = [];
    for (const row of due) {
      /*
       * «گرفتن» ردیف با یک UPDATE شرطی — همان الگوی ضدتکرار کمپین:
       * اگر دو نمونهٔ سرویس هم‌زمان اجرا شوند، فقط یکی از آن‌ها
       * affected=1 می‌گیرد و پیامک دوبار نمی‌رود.
       */
      const claimed = await this.logRepo.update(
        { id: row.id, status: 'scheduled' },
        { status: 'sending' },
      );
      if (!claimed.affected) continue;

      const barber = await this.barberRepo.findOne({
        where: { id: row.barberId },
      });
      if (!barber) {
        await this.logRepo.update(
          { id: row.id },
          { status: 'failed', errorMessage: 'پروفایل آرایشگر یافت نشد' },
        );
        continue;
      }

      try {
        await this.campaignService.sendSingleForUser(barber.userId, {
          message: row.message,
          phone: row.phone,
        });
        await this.logRepo.update({ id: row.id }, { status: 'sent' });
        sentRows.push(row);
        sent += 1;
      } catch (error) {
        await this.logRepo.update(
          { id: row.id },
          {
            status: 'failed',
            errorMessage:
              error instanceof Error
                ? error.message.slice(0, 500)
                : String(error),
          },
        );
        this.logger.warn(
          `پیامک ترمیم زمان‌بندی‌شده برای ${row.phone} ناموفق: ${String(error)}`,
        );
      }
    }

    if (sentRows.length > 0) {
      // سهمیه بر اساس متن واقعیِ همان ردیف‌های موفق کسر می‌شود.
      await this.deductForRows(sentRows);
    }

    this.logger.log(
      `پیامک ترمیم زمان‌بندی‌شده (${todayIso}): ${sent} از ${due.length} ارسال شد.`,
    );
    return sent;
  }

  /** اعتبارسنجی تاریخ زمان‌بندی: قالب و «امروز یا بعد». */
  private assertScheduledOn(scheduledOn: string, todayIso: string) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(scheduledOn)) {
      throw new BadRequestException('تاریخ ارسال باید به شکل YYYY-MM-DD باشد');
    }
    const diff = daysBetweenIso(todayIso, scheduledOn);
    if (Number.isNaN(diff)) {
      throw new BadRequestException('تاریخ ارسال معتبر نیست');
    }
    if (diff < 0) {
      throw new BadRequestException('تاریخ ارسال نمی‌تواند در گذشته باشد');
    }
    // سقف یک‌ساله: از تاریخ‌های دوردست (مثلاً ۳۰۰۰-۰۱-۰۱) جلوگیری می‌کند.
    if (diff > 366) {
      throw new BadRequestException('تاریخ ارسال حداکثر یک سال بعد است');
    }
  }

  /**
   * بررسی سهمیه پیش از زمان‌بندی؛ پیام روشن به‌جای شکست در روز ارسال.
   *
   * `messages` متنِ **رندرشدهٔ** هر گیرنده است، نه قالب. قالب `{{customerName}}`
   * دارد و طول متن نهایی به نام هر مشتری بستگی دارد؛ محاسبه با قالب، سهمیه را
   * کم‌برآورد می‌کرد (مثلاً ۱ سگمنت در برابر ۲ سگمنت واقعی) و کاربر وقتی متوجه
   * می‌شد که بخشی از پیامک‌ها به‌خاطر «اعتبار کافی نیست» ناموفق می‌رفتند.
   */
  private async assertQuotaFor(userId: number, messages: string[]) {
    const remaining = await this.safeQuota(userId);
    if (remaining === null) return; // سهمیه نامعلوم — بک‌اند در ارسال هم بررسی می‌کند
    const cost = messages.reduce(
      (total, message) => total + countSmsSegments(message),
      0,
    );
    if (remaining < cost) {
      throw new BadRequestException(
        `سهمیهٔ پیامک کافی نیست: ${cost} پیامک لازم است و ${remaining} باقی مانده`,
      );
    }
  }

  /**
   * کسر سهمیهٔ گروهی برای ردیف‌های ارسال‌شده.
   *
   * سگمنت‌های **هر ردیف جداگانه** جمع می‌شوند. نسخهٔ قبلی تعداد سگمنتِ
   * اولین ردیفِ هر آرایشگر را در تعداد ردیف‌ها ضرب می‌کرد؛ چون متن هر
   * ردیف نام و «آخرین مراجعهٔ» خودش را دارد و طول‌ها متفاوت‌اند، این کار
   * اعتبار را کمتر از واقعیت کسر می‌کرد.
   */
  private async deductForRows(rows: ClubAutomaticSmsLog[]) {
    if (rows.length === 0) return;
    const byBarber = new Map<string, { userId: number; segments: number }>();
    for (const row of rows) {
      const segments = countSmsSegments(row.message);
      const existing = byBarber.get(row.barberId);
      if (existing) {
        existing.segments += segments;
        continue;
      }
      const barber = await this.barberRepo.findOne({
        where: { id: row.barberId },
      });
      if (!barber) continue;
      byBarber.set(row.barberId, { userId: barber.userId, segments });
    }

    for (const entry of byBarber.values()) {
      try {
        await this.userSubscriptionService.deductSms(
          entry.userId,
          entry.segments,
        );
      } catch (error) {
        // کسر سهمیه پس از ارسال: شکستش پیامک رفته را برنمی‌گرداند،
        // پس فقط لاگ می‌شود تا اپراتور دستی پیگیری کند.
        this.logger.error(
          `کسر سهمیهٔ پیامک ترمیم برای کاربر ${entry.userId} ناموفق: ${String(error)}`,
        );
      }
    }
  }

  /* ─────────────────────────  تاریخچه و صف تأیید  ───────────────────────── */

  /**
   * تاریخچهٔ آخرین ارسال‌ها برای پنل آرایشگر.
   *
   * `limit` سقف دارد (۲۰۰) تا جدول با گذشت زمان پاسخ را سنگین نکند؛
   * صفحه‌بندی واقعی لازم نیست چون این فهرست فقط برای «اطمینان از ارسال»
   * دیده می‌شود، نه گزارش حسابداری.
   */
  async listLogs(
    userId: number,
    options: { kind?: ClubAutomaticSmsKind; limit?: number } = {},
  ) {
    const barber = await this.getBarber(userId);
    const limit = Math.min(Math.max(options.limit ?? 50, 1), 200);

    const where: Record<string, unknown> = { barberId: barber.id };
    if (options.kind) where.kind = options.kind;

    const rows = await this.logRepo.find({
      where,
      order: { createdAt: 'DESC' },
      take: limit,
    });

    return rows.map(row => ({
      id: row.id,
      kind: row.kind,
      status: row.status,
      customerName: row.customerName,
      phone: row.phone,
      message: row.message,
      errorMessage: row.errorMessage,
      createdAt: row.createdAt,
    }));
  }

  /* ─────────────────────────  cron  ───────────────────────── */

  /**
   * اجرای روزانه — از `ClubAutomaticSmsCron` صدا زده می‌شود.
   *
   * منطق: ساعت ۹ تهران گذشته باشد → برای هر آرایشگرِ فعال، هر نوعی که
   * امروز «نوبتش» است و امروز اجرا نشده، یک‌بار ارسال شود.
   *
   * ⚠️ «نوبت ترمیم» بر اساس `winbackDayOfMonth` است و فقط **یک‌بار در
   * ماه**. اگر روز انتخاب‌شده ۳۱ باشد و ماه ۳۰ روز داشته باشد، این ماه
   * اجرا نمی‌شود — به همین دلیل DTO حداکثر ۲۸ را مجاز می‌داند.
   */
  async processDueAutomaticSms(now = new Date()): Promise<{
    birthdayRuns: number;
    winbackRuns: number;
  }> {
    if (!isSendTimeReached(now, AUTOMATIC_SMS_SEND_HOUR)) {
      return { birthdayRuns: 0, winbackRuns: 0 };
    }

    const today = tehranDateParts(now);
    const settingsRows = await this.settingsRepo.find();

    let birthdayRuns = 0;
    let winbackRuns = 0;

    for (const settings of settingsRows) {
      // ۱) تولد — هر روز، اما فقط یک‌بار در روز
      if (
        settings.birthdayEnabled &&
        settings.lastBirthdayRunOn !== today.isoDate
      ) {
        try {
          const sent = await this.runBirthdayFor(settings, today, now);
          if (sent > 0 || settings.lastBirthdayRunOn !== today.isoDate) {
            await this.settingsRepo.update(
              { id: settings.id },
              { lastBirthdayRunOn: today.isoDate },
            );
          }
          if (sent > 0) birthdayRuns += 1;
        } catch (error) {
          this.logger.error(
            `اجرای پیامک تولد برای سالن ${settings.barberId} ناموفق بود: ${String(
              error,
            )}`,
          );
        }
      }

      // ۲) ترمیم — فقط در روز انتخابی و فقط یک‌بار در ماه
      const isWinbackDay = today.day === settings.winbackDayOfMonth;
      if (
        settings.winbackEnabled &&
        isWinbackDay &&
        settings.lastWinbackRunOn !== today.isoDate
      ) {
        try {
          const sent = await this.runWinbackFor(settings, today, now);
          if (sent > 0) {
            await this.settingsRepo.update(
              { id: settings.id },
              { lastWinbackRunOn: today.isoDate },
            );
            winbackRuns += 1;
          }
        } catch (error) {
          this.logger.error(
            `اجرای پیامک ترمیم برای سالن ${settings.barberId} ناموفق بود: ${String(
              error,
            )}`,
          );
        }
      }
    }

    /*
     * ۳) ترمیم با **تاریخ دستی** — مستقل از تنظیمات هر سالن.
     *
     * ⚠️ عمداً بیرون از حلقهٔ `settingsRows` است: این مسیر به «فعال بودن
     * ترمیم خودکار» وابسته نیست. اگر به آن وابسته بود، آرایشگری که ترمیم
     * خودکار را خاموش کرده بود نمی‌توانست برای یک مشتری تاریخ دستی بگذارد
     * — و این نقض مستقیم تصمیم محصول است.
     */
    const scheduledInserted = await this.dispatchScheduledWinback(
      today.isoDate,
    );
    winbackRuns += scheduledInserted;

    return { birthdayRuns, winbackRuns };
  }

  /** ارسال تولد برای یک آرایشگر؛ تعداد ارسال‌شده را برمی‌گرداند. */
  private async runBirthdayFor(
    settings: ClubAutomaticSmsSettings,
    today: ReturnType<typeof tehranDateParts>,
    now: Date,
  ): Promise<number> {
    const barber = await this.barberRepo.findOne({
      where: { id: settings.barberId },
      relations: { user: true },
    });
    if (!barber) return 0;

    const customers = await this.customerRepo.find({
      where: { barberId: settings.barberId },
      relations: { customer: true },
    });

    const template =
      settings.birthdayMessage?.trim() || DEFAULT_BIRTHDAY_TEMPLATE;

    const recipients = customers
      .map(customer =>
        this.buildBirthdayRecipient({ customer, barber, template, today }),
      )
      .filter(recipient => recipient.exclusionReason === null);

    if (recipients.length === 0) return 0;

    return this.deliver({
      barber,
      kind: 'birthday',
      cycleKey: today.isoDate,
      candidateIds: customers.map(customer => customer.customerId),
      recipients,
      now,
    });
  }

  /** ارسال ترمیم روزانه برای یک آرایشگر. */
  private async runWinbackFor(
    settings: ClubAutomaticSmsSettings,
    today: ReturnType<typeof tehranDateParts>,
    now: Date,
  ): Promise<number> {
    const barber = await this.barberRepo.findOne({
      where: { id: settings.barberId },
      relations: { user: true },
    });
    if (!barber) return 0;

    const customers = await this.customerRepo.find({
      where: { barberId: settings.barberId },
    });
    const lastVisits = await this.lastVisitByCustomerId(
      barber.id,
      customers.map(customer => customer.customerId),
    );
    const template =
      settings.winbackMessage?.trim() || DEFAULT_WINBACK_TEMPLATE;

    const recipients = customers
      .map(customer => {
        const lastVisit = lastVisits.get(customer.customerId) ?? null;
        return {
          customerId: customer.id,
          fullName: customer.fullName,
          phone: customer.phone,
          lastVisitIso: lastVisit,
          message: this.renderForCustomer({
            template,
            customerName: customer.fullName,
            salonName: barber.salonName,
            lastVisitIso: lastVisit,
          }),
          exclusionReason: this.winbackExclusionReason(
            lastVisit,
            today.isoDate,
            settings.winbackMinDays,
          ),
        } satisfies AutomaticSmsRecipientPreview;
      })
      .filter(recipient => recipient.exclusionReason === null);

    if (recipients.length === 0) return 0;

    // چرخهٔ ماهانه: کلید ضد تکرار شامل سال/ماه است تا یک ماه بعد دوباره
    // بتوان ارسال کرد، ولی دو اجرا در همان ماه تکرار نشود.
    const cycleKey = `${today.year}-${String(today.month).padStart(2, '0')}`;

    return this.deliver({
      barber,
      kind: 'winback',
      cycleKey,
      candidateIds: customers.map(customer => customer.customerId),
      recipients,
      now,
    });
  }

  /* ─────────────────────────  ارسال مشترک  ───────────────────────── */

  /**
   * ارسال واقعی: قفل ضد تکرار برای هر گیرنده، ارسال، کسر سهمیه، لاگ.
   *
   * ترتیب عمدی است:
   *  ۱. ردیف لاگ با `dedupeKey` یکتا درج می‌شود (قفل).
   *  ۲. ردیف‌های تکراری (خطای یکتایی) از لیست حذف می‌شوند.
   *  ۳. برای هر باقی‌مانده ارسال می‌شود (به‌صورت تک‌تک چون متن
   *     شخصی‌سازی‌شده است).
   *  ۴. سهمیه فقط برای ارسال‌های موفق کسر می‌شود.
   *
   * اگر اینجا `sendBulk` استفاده می‌شد، همه یک متن می‌گرفتند و نام
   * مشتری در متن جای نمی‌گرفت. برای گروه‌های بزرگ، تک‌تک کندتر است اما
   * درستی مقدم است — و سقف روزانه اندازهٔ گروه را محدود می‌کند.
   */
  private async deliver(input: {
    barber: BarberProfile & { user?: { id: number } };
    kind: ClubAutomaticSmsKind;
    cycleKey: string;
    candidateIds: number[];
    recipients: AutomaticSmsRecipientPreview[];
    now: Date;
  }): Promise<number> {
    const { barber, kind, cycleKey, recipients } = input;

    const capped = recipients.slice(0, AUTOMATIC_SMS_DAILY_CAP);
    if (recipients.length > AUTOMATIC_SMS_DAILY_CAP) {
      this.logger.warn(
        `سقف روزانهٔ پیامک خودکار (${AUTOMATIC_SMS_DAILY_CAP}) اعمال شد: ` +
          `${recipients.length} گیرندهٔ واجد برای سالن ${barber.id}`,
      );
    }

    // نگاشت customerId باشگاه → customerId کاربر (برای کلید یکتا)
    const customers = await this.customerRepo.find({
      where: { id: In(capped.map(r => r.customerId)), barberId: barber.id },
    });
    const userIdByClubId = new Map(
      customers.map(customer => [customer.id, customer.customerId]),
    );

    let sent = 0;
    /**
     * سهمیهٔ مصرفی **به تفکیک هر گیرنده** جمع می‌شود.
     *
     * ⚠️ باگ واقعی: قبلاً بعد از حلقه `countSmsSegments(capped[0].message)`
     * گرفته و در تعداد ارسال‌شده ضرب می‌شد. متن هر گیرنده نام خودش را دارد،
     * پس طول پیامک‌ها یکی نیست و یک نام طولانی می‌تواند متن را از ۱ سگمنت
     * به ۲ ببرد. نتیجه، هم کم‌کسر شدن اعتبار آرایشگر و هم گزارش نادرست در
     * «پیش‌نمایش» بود. حالا دقیقاً همان چیزی کسر می‌شود که واقعاً رفت.
     */
    let billableSegments = 0;
    for (const recipient of capped) {
      const platformCustomerId = userIdByClubId.get(recipient.customerId);
      if (!platformCustomerId) continue;

      const dedupeKey = automaticSmsDedupeKey({
        kind,
        customerId: String(platformCustomerId),
        cycleKey,
      });

      let logRow: ClubAutomaticSmsLog;
      try {
        logRow = await this.logRepo.save(
          this.logRepo.create({
            barberId: barber.id,
            customerId: recipient.customerId,
            kind,
            status: 'sending',
            dedupeKey,
            customerName: recipient.fullName,
            phone: recipient.phone,
            message: recipient.message,
          }),
        );
      } catch {
        // قفل یکتا شکست خورد → این گیرنده قبلاً در همین چرخه پیامک گرفته.
        continue;
      }

      try {
        await this.campaignService.sendSingleForUser(barber.userId, {
          message: recipient.message,
          phone: recipient.phone,
        });
        await this.logRepo.update({ id: logRow.id }, { status: 'sent' });
        billableSegments += countSmsSegments(recipient.message);
        sent += 1;
      } catch (error) {
        await this.logRepo.update(
          { id: logRow.id },
          {
            status: 'failed',
            errorMessage:
              error instanceof Error
                ? error.message.slice(0, 500)
                : String(error),
          },
        );
        this.logger.warn(
          `پیامک خودکار (${kind}) برای ${recipient.phone} ناموفق: ${String(error)}`,
        );
      }
    }

    if (sent > 0) {
      try {
        await this.userSubscriptionService.deductSms(
          barber.userId,
          billableSegments,
          `پیامک خودکار ${CLUB_AUTOMATIC_SMS_KIND_LABELS[kind]}`,
        );
      } catch (error) {
        this.logger.warn(
          `کسر سهمیهٔ پیامک خودکار ${kind} پس از ارسال انجام نشد: ${String(error)}`,
        );
      }
    }

    return sent;
  }

  /* ─────────────────────────  کمکی‌ها  ───────────────────────── */

  /**
   * تاریخ تولد مؤثر یک مشتری باشگاه.
   *
   * ترتیب عمدی است:
   *  ۱. `club_customers.birth_date` — چیزی که خود آرایشگر در فرم مشتری
   *     وارد کرده؛ معتبرترین منبع برای «باشگاه او».
   *  ۲. `user.birthDate` — برای رکوردهایی که پیش از افزودن این ستون ثبت
   *     شده‌اند و کاربرشان هنگام ثبت‌نام تاریخ تولد داده است. اگر فقط به
   *     ستون باشگاه تکیه می‌کردیم، همهٔ تاریخ‌های موجود بی‌صدا نادیده
   *     گرفته می‌شدند و تب «تولد» خالی به نظر می‌رسید.
   */
  private resolveBirthDate(customer: ClubCustomer): Date | null {
    const raw = customer.birthDate ?? customer.customer?.birthDate ?? null;
    if (!raw) return null;

    // ستون `date` در MySQL رشتهٔ `YYYY-MM-DD` می‌دهد و در بعضی درایورها
    // Date. `new Date('YYYY-MM-DD')` همان روز UTC را می‌دهد؛ برای مقایسهٔ
    // ماه/روزِ میلادی همان چیزی است که می‌خواهیم.
    const date = raw instanceof Date ? raw : new Date(raw);
    return Number.isNaN(date.getTime()) ? null : date;
  }

  private buildBirthdayRecipient(input: {
    customer: ClubCustomer;
    barber: BarberProfile;
    template: string;
    today: ReturnType<typeof tehranDateParts>;
  }): AutomaticSmsRecipientPreview {
    const { customer, barber, template, today } = input;
    const birthDate = this.resolveBirthDate(customer);

    let exclusionReason: string | null = null;
    if (!birthDate || Number.isNaN(birthDate.getTime())) {
      exclusionReason = 'تاریخ تولد ثبت نشده';
    } else if (
      !isSameAnniversary(birthDate.getMonth() + 1, birthDate.getDate(), today)
    ) {
      exclusionReason = 'تولد امروز نیست';
    }

    return {
      customerId: customer.id,
      fullName: customer.fullName,
      phone: customer.phone,
      lastVisitIso: null,
      message: this.renderForCustomer({
        template,
        customerName: customer.fullName,
        salonName: barber.salonName,
        lastVisitIso: null,
      }),
      exclusionReason,
    };
  }

  private winbackExclusionReason(
    lastVisitIso: string | null,
    todayIso: string,
    minDays: number,
  ): string | null {
    if (!lastVisitIso) return 'سابقهٔ مراجعه ندارد';
    if (
      isEligibleForWinback({
        lastVisitIso,
        referenceDateIso: todayIso,
        minDaysSinceLastVisit: minDays,
      })
    ) {
      return null;
    }
    return `مراجعهٔ اخیر (کمتر از ${minDays} روز)`;
  }

  private renderForCustomer(input: {
    template: string;
    customerName: string;
    salonName: string;
    lastVisitIso: string | null;
  }): string {
    return renderTemplate(input.template, {
      customerName: input.customerName,
      salonName: input.salonName,
      lastVisit: toPersianDateText(input.lastVisitIso, jalaali.toJalaali),
    }).slice(0, AUTOMATIC_SMS_MAX_MESSAGE_LENGTH);
  }

  private summarize(input: {
    kind: ClubAutomaticSmsKind;
    recipients: AutomaticSmsRecipientPreview[];
    userId: number;
  }): Promise<AutomaticSmsPreview> {
    const recipients = input.recipients;

    const allowed = recipients.filter(r => r.exclusionReason === null);
    const capped = allowed.slice(0, AUTOMATIC_SMS_DAILY_CAP);
    const segmentsPerMessage = Math.max(
      1,
      countSmsSegments(capped[0]?.message ?? ''),
    );

    return this.safeQuota(input.userId).then(smsRemaining => ({
      kind: input.kind,
      totalCustomers: recipients.length,
      eligibleCount: capped.length,
      excludedCount: recipients.length - capped.length,
      segmentsPerMessage,
      smsCost: segmentsPerMessage * capped.length,
      smsRemaining,
      recipients: recipients.slice(0, 200),
    }));
  }

  private async safeQuota(userId: number): Promise<number | null> {
    try {
      return await this.userSubscriptionService.getAvailableSmsQuota(userId);
    } catch {
      // نبود سهمیه نباید پیش‌نمایش را بشکند؛ `null` یعنی «نامعلوم».
      return null;
    }
  }

  /**
   * آخرین تاریخ مراجعه (حضور واقعی) هر مشتری از جدول رزروها.
   *
   * ⚠️ فقط رزروهای `completed` — رزروِ کنسل‌شده یا no-show ثابت نمی‌کند
   * مشتری آمده. اگر همه‌شان را حساب کنیم، مشتری‌ای که چند ماه فقط کنسل
   * کرده «تازه آمده» دیده می‌شود و پیامک ترمیم را از دست می‌دهد.
   */
  private async lastVisitByCustomerId(
    barberId: string,
    customerIds: number[],
  ): Promise<Map<number, string>> {
    if (customerIds.length === 0) return new Map();

    const rows = await this.bookingRepo
      .createQueryBuilder('booking')
      .select('booking.customerId', 'customerId')
      .addSelect('MAX(booking.date)', 'lastVisit')
      .where('booking.barberId = :barberId', { barberId })
      .andWhere('booking.customerId IN (:...customerIds)', { customerIds })
      .andWhere('booking.status = :status', { status: 'completed' })
      .groupBy('booking.customerId')
      .getRawMany<{ customerId: number; lastVisit: string | Date }>();

    const map = new Map<number, string>();
    for (const row of rows) {
      if (!row.lastVisit) continue;
      // ستون `date` می‌تواند Date یا 'YYYY-MM-DD' برگردد.
      const value =
        row.lastVisit instanceof Date
          ? row.lastVisit.toISOString().slice(0, 10)
          : String(row.lastVisit).slice(0, 10);
      map.set(Number(row.customerId), value);
    }
    return map;
  }

  private async requireCustomers(
    barberId: string,
    ids: string[],
  ): Promise<ClubCustomer[]> {
    const customers = await this.customerRepo.find({
      where: { id: In(ids), barberId },
    });
    if (customers.length !== ids.length) {
      throw new NotFoundException('بعضی از مشتریان پیدا نشدند');
    }
    return customers;
  }

  private async getBarber(userId: number): Promise<BarberProfile> {
    const barber = await this.barberRepo.findOne({
      where: { userId },
      relations: { user: true },
    });
    if (!barber) {
      throw new NotFoundException('پروفایل آرایشگر یافت نشد');
    }
    return barber;
  }
}
