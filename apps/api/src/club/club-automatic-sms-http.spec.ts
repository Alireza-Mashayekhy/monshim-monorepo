import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Role } from 'src/common/enum/role.enum';
import { AuthGuard } from 'src/common/guards/auth.guard';
import request from 'supertest';

import { ClubAutomaticSmsController } from './club-automatic-sms.controller';
import { ClubAutomaticSmsService } from './club-automatic-sms.service';
import { SmsCampaignService } from './sms-campaign.service';

/**
 * جریان HTTP «پیامک خودکار باشگاه»: تنظیمات، آمار، پیش‌نمایش و
 * زمان‌بندی ترمیم + ارسال واقعی توسط cron.
 *
 * چرا این تست لازم است؟ منطق خالص (تاریخ/قالب) جدا تست شده، اما سه چیز
 * اینجا فقط با مسیر واقعی معلوم می‌شود:
 *  ۱. اعتبارسنجی DTO (تاریخ اجباری در create، اختیاری در preview).
 *  ۲. جداسازی دادهٔ هر آرایشگر (مشتری سالن دیگر نباید واجد شود).
 *  ۳. **تضمین ضد تکرار**: اجرای دو بار cron نباید دو پیامک بفرستد —
 *     بحرانی‌ترین قرارداد این قابلیت.
 */
describe('پیامک خودکار باشگاه (HTTP)', () => {
  let app: INestApplication;
  let currentUser: { id: number; roles: Role[] };

  const barber = {
    id: 'barber-1',
    userId: 7,
    salonName: 'سالن نمونه',
    user: { fullName: 'آرایشگر نمونه', phone: '09120000001' },
  };
  const otherBarber = { id: 'barber-2', userId: 8, salonName: 'سالن دیگر' };

  const C1 = '11111111-1111-4111-8111-111111111111';
  const C2 = '22222222-2222-4222-8222-222222222222';
  const C3 = '33333333-3333-4333-8333-333333333333';

  /**
   * «امروزِ تهران» از ساعت واقعی گرفته می‌شود — نه یک تاریخ ثابت.
   *
   * ⚠️ اولین نسخهٔ این تست `TODAY = '2026-01-20'` هاردکد داشت و
   * پیش‌نمایش تولد (که `new Date()` واقعی می‌گیرد) مشتریِ تولدی‌اش را
   * پیدا نمی‌کرد. یعنی تست در همان روزی که نوشته شد سبز می‌شد و فردا
   * قرمز. تولدِ مشتری باید با «ماه/روزِ امروزِ واقعی» ساخته شود تا
   * تست هیچ‌وقت کهنه نشود.
   */
  const REAL_TODAY = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Tehran',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());

  /** تاریخ n روز قبل از امروزِ تهران — برای ثابت‌ماندن تست در طول زمان. */
  const daysAgo = (days: number) => {
    const date = new Date(`${REAL_TODAY}T00:00:00Z`);
    date.setUTCDate(date.getUTCDate() - days);
    return date.toISOString().slice(0, 10);
  };

  /** تاریخ آیندهٔ نزدیک برای زمان‌بندی ترمیم. */
  const FUTURE = (() => {
    const date = new Date(`${REAL_TODAY}T00:00:00Z`);
    date.setUTCDate(date.getUTCDate() + 5);
    return date.toISOString().slice(0, 10);
  })();

  /** سال تولد ثابت، اما ماه/روز = امروز، تا «تولد امروز» واقعی باشد. */
  const birthMonthDay = REAL_TODAY.slice(5);

  const customers = [
    {
      id: C1,
      barberId: 'barber-1',
      customerId: 101, // شناسهٔ کاربر → تاریخ تولد
      fullName: 'مشتری یک',
      phone: '09121111111',
      customer: { id: 101, birthDate: `1990-${birthMonthDay}` }, // تولد امروز
    },
    {
      id: C2,
      barberId: 'barber-1',
      customerId: 102,
      fullName: 'مشتری دو',
      phone: '09352222222',
      customer: { id: 102, birthDate: null }, // بدون تاریخ تولد
    },
    {
      id: C3,
      barberId: 'barber-2',
      customerId: 103,
      fullName: 'مشتری بیگانه',
      phone: '09193333333',
      customer: { id: 103, birthDate: `1995-${birthMonthDay}` },
    },
  ];

  let settingsRow: Record<string, any> | null;
  let logStore: Record<string, any>[];

  const smsIrMock = { sendBulk: jest.fn(), sendTemplate: jest.fn() };
  const quotaMock = { getAvailableSmsQuota: jest.fn(), deductSms: jest.fn() };

  /** ردیف‌های زمان‌بندی‌شده که cron باید امروز بردارد. */
  const dueScheduled = () =>
    logStore.filter(
      row =>
        row.kind === 'winback' &&
        row.status === 'scheduled' &&
        row.scheduledOn !== null &&
        row.scheduledOn <= REAL_TODAY,
    );

  const logRepo = {
    create: jest.fn((value: Record<string, unknown>) => ({ ...value })),
    save: jest.fn(async (entity: any) => {
      const rows = Array.isArray(entity) ? entity : [entity];
      const saved = rows.map(row => {
        const withId = { id: `log-${logStore.length + 1}`, ...row };
        logStore.push(withId);
        return withId;
      });
      return Array.isArray(entity) ? saved : saved[0];
    }),
    find: jest.fn(async (options: { where?: Record<string, unknown> } = {}) => {
      const where = options.where ?? {};
      return logStore.filter(row =>
        Object.entries(where).every(([key, value]) => row[key] === value),
      );
    }),
    update: jest.fn(async (criteria: Record<string, unknown>, patch: any) => {
      const matches = logStore.filter(row =>
        Object.entries(criteria).every(([key, value]) => row[key] === value),
      );
      for (const row of matches) Object.assign(row, patch);
      return { affected: matches.length };
    }),
    createQueryBuilder: jest.fn(() => {
      const state: { scheduled: boolean } = { scheduled: false };
      const qb: Record<string, any> = {};
      qb.insert = jest.fn(() => qb);
      qb.into = jest.fn(() => qb);
      qb.values = jest.fn((rows: any[]) => {
        qb.__rows = rows;
        return qb;
      });
      qb.orIgnore = jest.fn(() => qb);
      qb.execute = jest.fn(async () => {
        // تقلید از کلید یکتا: ردیف با dedupeKey تکراری درج نمی‌شود.
        const inserted: any[] = [];
        for (const row of qb.__rows ?? []) {
          const duplicate = logStore.some(
            existing => existing.dedupeKey === row.dedupeKey,
          );
          if (duplicate) continue;
          const withId = { id: `log-${logStore.length + 1}`, ...row };
          logStore.push(withId);
          inserted.push(withId);
        }
        return { identifiers: inserted.map(row => ({ id: row.id })) };
      });
      qb.where = jest.fn(() => {
        state.scheduled = true;
        return qb;
      });
      qb.andWhere = jest.fn(() => qb);
      qb.orderBy = jest.fn(() => qb);
      qb.take = jest.fn(() => qb);
      qb.getMany = jest.fn(async () => (state.scheduled ? dueScheduled() : []));
      qb.getRawMany = jest.fn(async () => []);
      return qb;
    }),
  };

  const settingsRepo = {
    findOne: jest.fn(async () => settingsRow),
    create: jest.fn((value: Record<string, unknown>) => ({ ...value })),
    save: jest.fn(async (entity: any) => {
      settingsRow = entity;
      return entity;
    }),
    find: jest.fn(async () => (settingsRow ? [settingsRow] : [])),
    update: jest.fn(async (_criteria: any, patch: any) => {
      if (settingsRow) Object.assign(settingsRow, patch);
      return { affected: settingsRow ? 1 : 0 };
    }),
  };

  const customerRepo = {
    find: jest.fn(async (options: any = {}) => {
      const where = options.where ?? {};
      if (where.id?.value) {
        const ids: string[] = where.id.value;
        return customers.filter(
          customer =>
            customer.barberId === where.barberId && ids.includes(customer.id),
        );
      }
      return customers.filter(customer => customer.barberId === where.barberId);
    }),
  };

  const barberRepo = {
    findOne: jest.fn(
      async (options: { where: { id?: string; userId?: number } }) => {
        if (options.where.id === barber.id) return barber;
        if (options.where.id === otherBarber.id) return otherBarber;
        if (options.where.userId === barber.userId) return barber;
        if (options.where.userId === otherBarber.userId) return otherBarber;
        return null;
      },
    ),
  };

  const bookingRepo = { createQueryBuilder: jest.fn() };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [ClubAutomaticSmsController],
      providers: [
        {
          provide: ClubAutomaticSmsService,
          useFactory: () =>
            new ClubAutomaticSmsService(
              settingsRepo as never,
              logRepo as never,
              customerRepo as never,
              barberRepo as never,
              bookingRepo as never,
              {} as never,
              {
                sendSingleForUser: jest.fn(async (_userId, input) => {
                  await smsIrMock.sendBulk({
                    messageText: input.message,
                    mobiles: [input.phone],
                  });
                }),
              } as unknown as SmsCampaignService,
              quotaMock as never,
            ),
        },
      ],
    })
      .overrideGuard(AuthGuard)
      .useValue({
        canActivate: (context: any) => {
          context.switchToHttp().getRequest().user = currentUser;
          return true;
        },
      })
      .compile();

    app = moduleRef.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
        transformOptions: { enableImplicitConversion: true },
      }),
    );
    await app.init();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    settingsRow = null;
    logStore = [];
    smsIrMock.sendBulk.mockReset().mockResolvedValue({ packId: 'p1', cost: 1 });
    quotaMock.getAvailableSmsQuota.mockReset().mockResolvedValue(1000);
    quotaMock.deductSms.mockReset().mockResolvedValue({});
    currentUser = { id: barber.userId, roles: [Role.Barber] };

    // «آخرین مراجعه»: مشتری ۱۰۱ خیلی وقت پیش، ۱۰۲ همین دیروز.
    bookingRepo.createQueryBuilder.mockReset().mockImplementation(() => {
      const qb: Record<string, any> = {};
      for (const method of [
        'select',
        'addSelect',
        'where',
        'andWhere',
        'groupBy',
      ]) {
        qb[method] = jest.fn(() => qb);
      }
      qb.getRawMany = jest.fn(async () => [
        // ۱۰۱ خیلی وقت پیش آمده → واجد ترمیم
        { customerId: 101, lastVisit: daysAgo(300) },
        // ۱۰۲ دیروز آمده → واجد نیست (باید حذف شود، با دلیل)
        { customerId: 102, lastVisit: daysAgo(1) },
      ]);
      return qb;
    });
  });

  afterAll(async () => {
    await app.close();
  });

  const http = () => request(app.getHttpServer());

  describe('تنظیمات', () => {
    it('بدون ردیف ذخیره‌شده، پیش‌فرض معنی‌دار برمی‌گرداند', async () => {
      const response = await http()
        .get('/club/automatic-sms/settings')
        .expect(200);

      expect(response.body.birthdayEnabled).toBe(false);
      expect(response.body.birthdayMessage.length).toBeGreaterThan(10);
      expect(response.body.sendHour).toBe(9);
      expect(response.body.dailyCap).toBeGreaterThan(0);
    });

    it('فقط فیلدهای ارسالی را تغییر می‌دهد (PATCH واقعی)', async () => {
      await http()
        .post('/club/automatic-sms/settings')
        .send({
          birthdayEnabled: true,
          birthdayMessage: 'تولدت مبارک {{customerName}}',
        })
        .expect(201);

      const response = await http()
        .post('/club/automatic-sms/settings')
        .send({ winbackEnabled: true })
        .expect(201);

      // پیام تولدِ قبلی نباید پاک شده باشد
      expect(response.body.birthdayEnabled).toBe(true);
      expect(response.body.birthdayMessage).toContain('{{customerName}}');
      expect(response.body.winbackEnabled).toBe(true);
    });

    it('جای‌نگهدار ناشناخته در متن تولد رد می‌شود (۴۰۰)', async () => {
      const response = await http()
        .post('/club/automatic-sms/settings')
        .send({ birthdayMessage: 'سلام {{نام}}' })
        .expect(400);

      expect(JSON.stringify(response.body)).toContain('نام');
    });

    it('lastVisit در متن تولد مجاز نیست (۴۰۰)', async () => {
      await http()
        .post('/club/automatic-sms/settings')
        .send({ birthdayMessage: 'آخرین مراجعه {{lastVisit}}' })
        .expect(400);
    });
  });

  describe('پیش‌نمایش تولد', () => {
    it('فقط متولدین امروز و مشتریان همین سالن واجدند', async () => {
      const response = await http()
        .get('/club/automatic-sms/preview/birthday')
        .expect(200);

      const ids = response.body.recipients
        .filter((recipient: any) => !recipient.exclusionReason)
        .map((recipient: any) => recipient.customerId);

      // مشتری ۱۰۱ تولد امروز دارد؛ ۱۰۲ تاریخ تولد ندارد؛ ۱۰۳ سالن دیگر است.
      expect(ids).toEqual([C1]);
      expect(response.body.eligibleCount).toBe(1);
    });

    it('نام مشتری در متن رندر می‌شود و جای‌نگهدار خام نمی‌ماند', async () => {
      const response = await http()
        .get('/club/automatic-sms/preview/birthday')
        .expect(200);

      const recipient = response.body.recipients.find(
        (row: any) => row.customerId === C1,
      );
      expect(recipient.message).toContain('مشتری یک');
      expect(recipient.message).not.toContain('{{');
    });

    it('مشتریِ بدون تاریخ تولد با دلیل روشن حذف می‌شود (نه بی‌صدا)', async () => {
      const response = await http()
        .get('/club/automatic-sms/preview/birthday')
        .expect(200);

      const withoutBirthDate = response.body.recipients.find(
        (row: any) => row.customerId === C2,
      );
      expect(withoutBirthDate.exclusionReason).toBeTruthy();
    });
  });

  describe('آمار', () => {
    it('تعداد با/بدون تاریخ تولد و سهمیه را برمی‌گرداند', async () => {
      const response = await http()
        .get('/club/automatic-sms/insights')
        .expect(200);

      expect(response.body.customersWithBirthDate).toBe(1);
      expect(response.body.customersWithoutBirthDate).toBe(1);
      expect(response.body.birthdaysToday).toBe(1);
      expect(response.body.smsRemaining).toBe(1000);
    });
  });

  describe('ترمیم با تاریخ دستی', () => {
    // C1: آخرین مراجعه ۳۰۰ روز پیش → واجد. (C2 دیروز آمده و واجد نیست.)
    const winbackBody = (overrides: Record<string, unknown> = {}) => ({
      customerIds: [C1],
      scheduledOn: FUTURE,
      message: 'دلمان تنگ شده {{customerName}}',
      ...overrides,
    });

    it('بدون تاریخ رد می‌شود — تاریخ بخش اجباری جریان است', async () => {
      const body: Record<string, unknown> = winbackBody();
      delete body.scheduledOn;

      await http().post('/club/automatic-sms/winback').send(body).expect(400);
    });

    it('تاریخ گذشته رد می‌شود (۴۰۰) و چیزی زمان‌بندی نمی‌شود', async () => {
      const response = await http()
        .post('/club/automatic-sms/winback')
        .send(winbackBody({ scheduledOn: '2020-01-01' }))
        .expect(400);

      expect(JSON.stringify(response.body)).toContain('گذشته');
      expect(logStore).toHaveLength(0);
    });

    it('قالب تاریخ نامعتبر رد می‌شود', async () => {
      await http()
        .post('/club/automatic-sms/winback')
        .send(winbackBody({ scheduledOn: '1404/09/29' }))
        .expect(400);
    });

    it('مشتری با مراجعهٔ تازه واجد نیست (هیچ‌کس → ۴۰۰)', async () => {
      // ۱۰۲ دیروز آمده است
      const response = await http()
        .post('/club/automatic-sms/winback')
        .send(winbackBody({ customerIds: [C2], minDaysSinceLastVisit: 60 }))
        .expect(400);

      expect(JSON.stringify(response.body)).toContain('واجد');
    });

    it('مشتری واجد زمان‌بندی می‌شود و هنوز پیامکی نمی‌رود', async () => {
      const response = await http()
        .post('/club/automatic-sms/winback')
        .send(winbackBody())
        .expect(201);

      expect(response.body.scheduledOn).toBe(FUTURE);
      expect(response.body.recipientCount).toBe(1);
      expect(smsIrMock.sendBulk).not.toHaveBeenCalled();

      const row = logStore.find(entry => entry.customerId === C1);
      expect(row?.status).toBe('scheduled');
      expect(row?.message).toContain('مشتری یک');
    });

    it('همان درخواست دوباره، پیامک تکراری نمی‌سازد', async () => {
      await http()
        .post('/club/automatic-sms/winback')
        .send(winbackBody())
        .expect(201);
      const afterFirst = logStore.length;

      await http()
        .post('/club/automatic-sms/winback')
        .send(winbackBody())
        .expect(201);

      expect(logStore).toHaveLength(afterFirst);
    });
  });

  describe('cron', () => {
    const serviceOf = () => app.get(ClubAutomaticSmsService);
    /**
     * «الان» به‌صورتی که تاریخ تهران همان REAL_TODAY باشد ولی ساعتش
     * بعد از ۹ صبح تهران باشد. ساعت ۱۰ تهران = ۰۶:۳۰ UTC همان روز.
     */
    const afterSendHour = new Date(`${REAL_TODAY}T06:30:00Z`);

    it('قبل از ساعت ۹ تهران هیچ پیامکی نمی‌فرستد', async () => {
      settingsRow = {
        id: 's1',
        barberId: barber.id,
        birthdayEnabled: true,
        birthdayMessage: null,
        winbackEnabled: false,
        winbackMessage: null,
        winbackDayOfMonth: 1,
        winbackMinDays: 60,
        lastBirthdayRunOn: null,
        lastWinbackRunOn: null,
      };

      // ۰۵:۰۰ UTC = ۰۸:۳۰ تهران
      const result = await serviceOf().processDueAutomaticSms(
        new Date(`${REAL_TODAY}T05:00:00Z`),
      );

      expect(smsIrMock.sendBulk).not.toHaveBeenCalled();
      expect(result.birthdayRuns).toBe(0);
    });

    it('تولد امروز ساعت ۹ ارسال می‌شود و سهمیه کم می‌شود', async () => {
      settingsRow = {
        id: 's1',
        barberId: barber.id,
        birthdayEnabled: true,
        birthdayMessage: '{{customerName}} عزیز تولدت مبارک',
        winbackEnabled: false,
        winbackMessage: null,
        winbackDayOfMonth: 1,
        winbackMinDays: 60,
        lastBirthdayRunOn: null,
        lastWinbackRunOn: null,
      };

      await serviceOf().processDueAutomaticSms(afterSendHour);

      expect(smsIrMock.sendBulk).toHaveBeenCalledTimes(1);
      expect(smsIrMock.sendBulk.mock.calls[0][0].mobiles).toEqual([
        '09121111111',
      ]);
      expect(quotaMock.deductSms).toHaveBeenCalled();
      // تاریخ اجرا ثبت می‌شود تا دوباره اجرا نشود
      expect(settingsRow?.lastBirthdayRunOn).toBe(REAL_TODAY);
    });

    it('اجرای دوم همان روز پیامک تکراری نمی‌فرستد', async () => {
      settingsRow = {
        id: 's1',
        barberId: barber.id,
        birthdayEnabled: true,
        birthdayMessage: 'تولدت مبارک {{customerName}}',
        winbackEnabled: false,
        winbackMessage: null,
        winbackDayOfMonth: 1,
        winbackMinDays: 60,
        lastBirthdayRunOn: null,
        lastWinbackRunOn: null,
      };

      await serviceOf().processDueAutomaticSms(afterSendHour);
      const callsAfterFirst = smsIrMock.sendBulk.mock.calls.length;

      await serviceOf().processDueAutomaticSms(afterSendHour);

      expect(smsIrMock.sendBulk.mock.calls.length).toBe(callsAfterFirst);
    });

    it('ردیف زمان‌بندی‌شدهٔ ترمیم در تاریخ خودش ارسال می‌شود', async () => {
      // سالن ترمیم خودکار خاموش است؛ ارسال دستی باید مستقل کار کند.
      settingsRow = {
        id: 's1',
        barberId: barber.id,
        birthdayEnabled: false,
        birthdayMessage: null,
        winbackEnabled: false,
        winbackMessage: null,
        winbackDayOfMonth: 1,
        winbackMinDays: 60,
        lastBirthdayRunOn: null,
        lastWinbackRunOn: null,
      };
      logStore.push({
        id: 'log-scheduled',
        barberId: barber.id,
        customerId: C2,
        kind: 'winback',
        status: 'scheduled',
        scheduledOn: REAL_TODAY,
        dedupeKey: `winback:102:at:${REAL_TODAY}`,
        customerName: 'مشتری دو',
        phone: '09352222222',
        message: 'دلمان تنگ شده مشتری دو',
        errorMessage: null,
        createdAt: new Date(),
      });

      await serviceOf().processDueAutomaticSms(afterSendHour);

      expect(smsIrMock.sendBulk).toHaveBeenCalledTimes(1);
      expect(smsIrMock.sendBulk.mock.calls[0][0].messageText).toContain(
        'دلمان تنگ شده',
      );
      expect(logStore.find(row => row.id === 'log-scheduled')?.status).toBe(
        'sent',
      );
    });

    it('سهمیه فقط برای ارسال‌های موفق کسر می‌شود (نه ردیف ناموفق)', async () => {
      /*
       * رگرسیون: نسخهٔ اول با `due.slice(0, sent)` کسر می‌کرد. اگر ردیف
       * دوم شکست می‌خورد، سهمیهٔ ردیف ناموفق کم می‌شد و ردیف سومِ موفق
       * کم نمی‌شد — هم اعتبار بی‌دلیل می‌رفت، هم پیامک رایگان می‌شد.
       */
      logStore.push(
        {
          id: 'log-a',
          barberId: barber.id,
          customerId: C2,
          kind: 'winback',
          status: 'scheduled',
          scheduledOn: daysAgo(1),
          dedupeKey: 'winback:102:at:a',
          customerName: 'مشتری دو',
          phone: '09352222222',
          message: 'یک',
          errorMessage: null,
          createdAt: new Date(),
        },
        {
          id: 'log-b',
          barberId: barber.id,
          customerId: C2,
          kind: 'winback',
          status: 'scheduled',
          scheduledOn: daysAgo(1),
          dedupeKey: 'winback:102:at:b',
          customerName: 'مشتری دو',
          phone: '09352222222',
          message: 'دو',
          errorMessage: null,
          createdAt: new Date(),
        },
        {
          id: 'log-c',
          barberId: barber.id,
          customerId: C2,
          kind: 'winback',
          status: 'scheduled',
          scheduledOn: daysAgo(1),
          dedupeKey: 'winback:102:at:c',
          customerName: 'مشتری دو',
          phone: '09352222222',
          message: 'سه',
          errorMessage: null,
          createdAt: new Date(),
        },
      );

      // ارسال دوم شکست می‌خورد
      smsIrMock.sendBulk
        .mockResolvedValueOnce({ packId: 'p1', cost: 1 })
        .mockRejectedValueOnce(new Error('سرویس پیامک قطع است'))
        .mockResolvedValueOnce({ packId: 'p3', cost: 1 });

      await serviceOf().processDueAutomaticSms(afterSendHour);

      expect(logStore.find(row => row.id === 'log-b')?.status).toBe('failed');
      // دو ارسال موفق → دقیقاً ۲ کسر
      expect(quotaMock.deductSms).toHaveBeenCalledTimes(1);
      expect(quotaMock.deductSms.mock.calls[0][1]).toBe(2);
    });

    it('ردیف با تاریخ آینده دست‌نخورده می‌ماند', async () => {
      logStore.push({
        id: 'log-future',
        barberId: barber.id,
        customerId: C2,
        kind: 'winback',
        status: 'scheduled',
        scheduledOn: FUTURE,
        dedupeKey: `winback:102:at:${FUTURE}`,
        customerName: 'مشتری دو',
        phone: '09352222222',
        message: 'متن',
        errorMessage: null,
        createdAt: new Date(),
      });

      await serviceOf().processDueAutomaticSms(afterSendHour);

      expect(logStore.find(row => row.id === 'log-future')?.status).toBe(
        'scheduled',
      );
    });
  });
});
