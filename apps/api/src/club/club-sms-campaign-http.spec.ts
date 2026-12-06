import {
  HttpException,
  INestApplication,
  ValidationPipe,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Role } from 'src/common/enum/role.enum';
import { AuthGuard } from 'src/common/guards/auth.guard';
import { countSmsSegments } from 'src/common/utils/sms-segments';
import request from 'supertest';

import { ClubController } from './club.controller';
import { ClubService } from './club.service';
import { SmsCampaignService } from './sms-campaign.service';
import { SmsCampaignsAdminController } from './sms-campaigns.admin.controller';

/**
 * جریان کامل ارسال گروهی پیامک باشگاه مشتریان:
 * ثبت کمپین توسط آرایشگر (pending) → فهرست/جزئیات ادمین → تأیید با
 * `SmsIrService.sendBulk` (mock) → sent؛ رد → rejected؛ شکست → failed و
 * تلاش مجدد. محافظت نقش‌ها واقعی است (AuthGuard stub، RolesGuard واقعی).
 */
describe('کمپین ارسال گروهی پیامک (HTTP)', () => {
  let app: INestApplication;
  let currentUser: { id: number; roles: Role[] };

  const barber = {
    id: 'barber-1',
    userId: 7,
    salonName: 'سالن نمونه',
    user: { fullName: 'آرایشگر نمونه', phone: '09120000001' },
  };
  const otherBarber = {
    id: 'barber-2',
    userId: 8,
    salonName: 'سالن دیگر',
    user: { fullName: 'آرایشگر دیگر', phone: '09120000002' },
  };

  const C1 = '11111111-1111-4111-8111-111111111111';
  const C2 = '22222222-2222-4222-8222-222222222222';
  const C3 = '33333333-3333-4333-8333-333333333333';

  const customers = [
    {
      id: C1,
      barberId: 'barber-1',
      fullName: 'مشتری یک',
      phone: '09121111111',
    },
    {
      id: C2,
      barberId: 'barber-1',
      fullName: 'مشتری دو',
      phone: '09352222222',
    },
    {
      id: C3,
      barberId: 'barber-2',
      fullName: 'مشتری بیگانه',
      phone: '09193333333',
    },
  ];

  let campaignStore: Record<string, any>[];
  /** شیء سرویس پیامک؛ mock در هر test دوباره وصل می‌شود. */
  const smsIrMock: { sendBulk: jest.Mock } = { sendBulk: jest.fn() };
  /**
   * شرط سهمیهٔ ارسال گروهی: بررسی (`getAvailableSmsQuota`) و کسر
   * (`deductSms`) اشتراک پیامکی آرایشگر — هر دو mock.
   */
  const quotaMock: {
    getAvailableSmsQuota: jest.Mock;
    deductSms: jest.Mock;
  } = { getAvailableSmsQuota: jest.fn(), deductSms: jest.fn() };

  const campaignRepo = {
    create: jest.fn((value: Record<string, unknown>) => ({ ...value })),
    save: jest.fn(async (entity: Record<string, any>) => {
      const saved = {
        id: `camp-${campaignStore.length + 1}`,
        status: 'pending',
        sentCount: 0,
        reviewedBy: null,
        reviewedAt: null,
        reviewNote: null,
        sentAt: null,
        packId: null,
        messageIds: null,
        cost: null,
        sendError: null,
        createdAt: new Date('2026-12-05T10:00:00Z'),
        updatedAt: new Date('2026-12-05T10:00:00Z'),
        ...entity,
      };
      campaignStore.push(saved);
      return saved;
    }),
    find: jest.fn(async (options: { where: { barberId: string } }) =>
      campaignStore
        .filter(campaign => campaign.barberId === options.where.barberId)
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()),
    ),
    findOne: jest.fn(async (options: { where: { id: string } }) => {
      const found =
        campaignStore.find(campaign => campaign.id === options.where.id) ??
        null;
      if (!found) return null;
      // مثل TypeORM با `relations: { barber: { user: true } }`
      return {
        ...found,
        barber:
          found.barber ?? (found.barberId === barber.id ? barber : otherBarber),
      };
    }),
    update: jest.fn(
      async (
        criteria: { id: string; status?: string },
        patch: Record<string, unknown>,
      ) => {
        const matches = campaignStore.filter(
          campaign =>
            campaign.id === criteria.id &&
            (criteria.status === undefined ||
              campaign.status === criteria.status),
        );
        for (const campaign of matches) {
          Object.assign(campaign, patch, { updatedAt: new Date() });
        }
        return { affected: matches.length };
      },
    ),
    createQueryBuilder: jest.fn(() => {
      const qb: Record<string, jest.Mock> = {};
      for (const method of [
        'leftJoin',
        'addSelect',
        'orderBy',
        'skip',
        'take',
      ]) {
        qb[method] = jest.fn(() => qb);
      }
      qb.andWhere = jest.fn(() => qb);
      qb.getManyAndCount = jest.fn(async () => {
        const rows = [...campaignStore];
        return [rows, rows.length];
      });
      return qb;
    }),
  };

  const customerRepo = {
    find: jest.fn(
      async (options: {
        where: { id: { value: string[] }; barberId: string };
      }) => {
        const ids = options.where.id?.value ?? [];
        return customers.filter(
          customer =>
            customer.barberId === options.where.barberId &&
            ids.includes(customer.id),
        );
      },
    ),
  };

  const barberProfileRepo = {
    findOne: jest.fn(async (options: { where: { userId: number } }) => {
      if (options.where.userId === barber.userId) return barber;
      if (options.where.userId === otherBarber.userId) return otherBarber;
      return null;
    }),
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [ClubController, SmsCampaignsAdminController],
      providers: [
        { provide: ClubService, useValue: {} },
        {
          provide: SmsCampaignService,
          useValue: new SmsCampaignService(
            campaignRepo as never,
            customerRepo as never,
            barberProfileRepo as never,
            smsIrMock as never,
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
    campaignStore = [];
    smsIrMock.sendBulk.mockReset().mockResolvedValue({
      packId: 'pack-42',
      messageIds: [101, 102],
      cost: 60,
    });
    quotaMock.getAvailableSmsQuota.mockReset().mockResolvedValue(10_000);
    quotaMock.deductSms.mockReset().mockResolvedValue({});
    currentUser = { id: barber.userId, roles: [Role.Barber] };
  });

  afterAll(async () => {
    await app.close();
  });

  const submitCampaign = (body: Record<string, unknown>) =>
    request(app.getHttpServer()).post('/club/campaigns').send(body);

  it('آرایشگر کمپین ثبت می‌کند: pending + اسنپ‌شات شماره‌های خودش', async () => {
    const response = await submitCampaign({
      message: 'سلام! جشنواره فعال است',
      customerIds: [C1, C2],
    }).expect(201);

    expect(response.body.status).toBe('pending');
    expect(response.body.recipientCount).toBe(2);
    expect(response.body.recipients).toEqual([
      { fullName: 'مشتری یک', phone: '09121111111' },
      { fullName: 'مشتری دو', phone: '09352222222' },
    ]);
    expect(smsIrMock.sendBulk).not.toHaveBeenCalled(); // بدون تأیید ادمین ارسالی در کار نیست
  });

  it('مشتریِ آرایشگر دیگر قابل انتخاب نیست (۴۰۰)', async () => {
    const response = await submitCampaign({
      message: 'سلام',
      customerIds: [C1, C3],
    }).expect(400);

    expect(JSON.stringify(response.body)).toContain('پیدا نشد');
    expect(campaignStore).toHaveLength(0);
  });

  it('متن خالی یا بیش از ۱۰۰ نفر رد می‌شود', async () => {
    await submitCampaign({ message: '', customerIds: [C1] }).expect(400);

    const manyIds = Array.from(
      { length: 101 },
      (_, index) =>
        `${String(index).padStart(8, '0')}-1111-4111-8111-111111111111`,
    );
    await submitCampaign({ message: 'سلام', customerIds: manyIds }).expect(400);
  });

  it('شرط سهمیه در ثبت: بدون اشتراک یا سهمیهٔ کمتر از «پیامک × گیرنده» رد می‌شود', async () => {
    quotaMock.getAvailableSmsQuota.mockResolvedValue(null);
    const noSubscription = await submitCampaign({
      message: 'سلام',
      customerIds: [C1],
    }).expect(400);
    expect(JSON.stringify(noSubscription.body)).toContain('اشتراک پیامکی فعال');
    expect(campaignStore).toHaveLength(0);

    // ۱ پیامک باقی‌مانده؛ پیامک کوتاه ×۲ گیرنده = ۲ پیامک نیاز دارد.
    quotaMock.getAvailableSmsQuota.mockResolvedValue(1);
    const insufficient = await submitCampaign({
      message: 'سلام دوست عزیز',
      customerIds: [C1, C2],
    }).expect(400);
    expect(JSON.stringify(insufficient.body)).toContain(
      'سهمیه پیامک کافی نیست',
    );
    expect(campaignStore).toHaveLength(0);
    expect(smsIrMock.sendBulk).not.toHaveBeenCalled();
  });

  it('فهرست ادمین با نام آرایشگر و فیلتر وضعیت', async () => {
    await submitCampaign({ message: 'سلام', customerIds: [C1] }).expect(201);
    campaignStore[0].barber = barber;

    currentUser = { id: 1, roles: [Role.Admin] };
    const response = await request(app.getHttpServer())
      .get('/admin/sms-campaigns?status=pending')
      .expect(200);

    expect(response.body.data).toHaveLength(1);
    expect(response.body.data[0].salonName).toBe('سالن نمونه');
    expect(response.body.data[0].barberFullName).toBe('آرایشگر نمونه');
    expect(response.body.pagination).toEqual(
      expect.objectContaining({ page: 1, total: 1 }),
    );

    const qb = campaignRepo.createQueryBuilder.mock.results[0].value;
    expect(qb.andWhere).toHaveBeenCalledWith('campaign.status = :status', {
      status: 'pending',
    });
  });

  it('تأیید ادمین → sendBulk با شماره‌ها و متن کمپین + وضعیت sent', async () => {
    await submitCampaign({
      message: 'یادآوری نوبت فردا',
      customerIds: [C1, C2],
    }).expect(201);

    currentUser = { id: 1, roles: [Role.Admin] };
    const response = await request(app.getHttpServer())
      .patch(`/admin/sms-campaigns/${campaignStore[0].id}/approve`)
      .expect(200);

    expect(smsIrMock.sendBulk).toHaveBeenCalledWith({
      messageText: 'یادآوری نوبت فردا',
      mobiles: ['09121111111', '09352222222'],
    });
    expect(response.body.status).toBe('sent');
    expect(response.body.packId).toBe('pack-42');
    expect(campaignStore[0]).toMatchObject({
      status: 'sent',
      packId: 'pack-42',
      sentCount: 2,
      reviewedBy: 1,
    });
  });

  it('تأیید موفق، «پیامک متن × تعداد گیرنده» را از سهمیهٔ آرایشگر کم می‌کند', async () => {
    await submitCampaign({
      message: 'یادآوری نوبت فردا',
      customerIds: [C1, C2],
    }).expect(201);
    currentUser = { id: 1, roles: [Role.Admin] };

    await request(app.getHttpServer())
      .patch(`/admin/sms-campaigns/${campaignStore[0].id}/approve`)
      .expect(200);

    expect(quotaMock.deductSms).toHaveBeenCalledWith(
      barber.userId,
      countSmsSegments('یادآوری نوبت فردا') * 2,
      'ارسال گروهی باشگاه مشتریان',
    );
  });

  it('کمبود سهمیه در لحظهٔ تأیید: failed بدون هیچ ارسالی', async () => {
    await submitCampaign({
      message: 'سلام',
      customerIds: [C1, C2],
    }).expect(201);
    quotaMock.getAvailableSmsQuota.mockResolvedValue(0);
    currentUser = { id: 1, roles: [Role.Admin] };

    const response = await request(app.getHttpServer())
      .patch(`/admin/sms-campaigns/${campaignStore[0].id}/approve`)
      .expect(400);

    expect(JSON.stringify(response.body)).toContain('سهمیه پیامک کافی نیست');
    expect(smsIrMock.sendBulk).not.toHaveBeenCalled();
    expect(quotaMock.deductSms).not.toHaveBeenCalled();
    expect(campaignStore[0]).toMatchObject({
      status: 'failed',
      sendError: expect.stringContaining('سهمیه پیامک'),
    });
  });

  it('شکست ارسال → هیچ سهمیه‌ای کسر نمی‌شود', async () => {
    await submitCampaign({ message: 'سلام', customerIds: [C1] }).expect(201);
    currentUser = { id: 1, roles: [Role.Admin] };
    smsIrMock.sendBulk.mockRejectedValueOnce(
      new HttpException('ارسال گروهی پیامک با خطا مواجه شد', 502),
    );

    await request(app.getHttpServer())
      .patch(`/admin/sms-campaigns/${campaignStore[0].id}/approve`)
      .expect(502);

    expect(quotaMock.deductSms).not.toHaveBeenCalled();
    expect(campaignStore[0].status).toBe('failed');
  });

  it('اگر کسر سهمیه بعد از ارسال شکست بخورد، کمپین sent می‌ماند (بدون ارسال تکراری)', async () => {
    await submitCampaign({ message: 'سلام', customerIds: [C1] }).expect(201);
    currentUser = { id: 1, roles: [Role.Admin] };
    quotaMock.deductSms.mockRejectedValueOnce(
      new HttpException('اعتبار پیامک کافی نیست (پیامک باقی‌مانده: 0)', 400),
    );

    await request(app.getHttpServer())
      .patch(`/admin/sms-campaigns/${campaignStore[0].id}/approve`)
      .expect(200);

    expect(smsIrMock.sendBulk).toHaveBeenCalledTimes(1);
    expect(campaignStore[0]).toMatchObject({ status: 'sent', sendError: null });
  });

  it('تأیید دوبارهٔ همان کمپین ۴۰۰ می‌گیرد (ادعای شرطی وضعیت)', async () => {
    await submitCampaign({ message: 'سلام', customerIds: [C1] }).expect(201);
    currentUser = { id: 1, roles: [Role.Admin] };

    await request(app.getHttpServer())
      .patch(`/admin/sms-campaigns/${campaignStore[0].id}/approve`)
      .expect(200);
    await request(app.getHttpServer())
      .patch(`/admin/sms-campaigns/${campaignStore[0].id}/approve`)
      .expect(400);

    expect(smsIrMock.sendBulk).toHaveBeenCalledTimes(1);
  });

  it('آرایشگر (غیر ادمین) اجازهٔ تأیید ندارد (۴۰۳)', async () => {
    await submitCampaign({ message: 'سلام', customerIds: [C1] }).expect(201);
    currentUser = { id: barber.userId, roles: [Role.Barber] };

    await request(app.getHttpServer())
      .patch(`/admin/sms-campaigns/${campaignStore[0].id}/approve`)
      .expect(403);

    expect(smsIrMock.sendBulk).not.toHaveBeenCalled();
    expect(campaignStore[0].status).toBe('pending');
  });

  it('ردِ ادمین با یادداشت → rejected + reviewNote برای آرایشگر', async () => {
    await submitCampaign({
      message: 'محتوای تبلیغاتی',
      customerIds: [C1],
    }).expect(201);
    currentUser = { id: 1, roles: [Role.Admin] };

    const response = await request(app.getHttpServer())
      .patch(`/admin/sms-campaigns/${campaignStore[0].id}/reject`)
      .send({ note: 'متن مطابق قوانین نیست' })
      .expect(200);

    expect(response.body.status).toBe('rejected');
    expect(campaignStore[0]).toMatchObject({
      status: 'rejected',
      reviewNote: 'متن مطابق قوانین نیست',
      reviewedBy: 1,
    });
    expect(smsIrMock.sendBulk).not.toHaveBeenCalled();
  });

  it('شکست ارسال → failed + sendError و سپس تلاش مجدد موفق', async () => {
    await submitCampaign({ message: 'سلام', customerIds: [C1] }).expect(201);
    currentUser = { id: 1, roles: [Role.Admin] };
    const id = campaignStore[0].id;

    // سرویس پیامک در حالت واقعی BadGateway (HttpException) می‌دهد:
    smsIrMock.sendBulk.mockRejectedValueOnce(
      new HttpException('ارسال گروهی پیامک با خطا مواجه شد', 502),
    );

    await request(app.getHttpServer())
      .patch(`/admin/sms-campaigns/${id}/approve`)
      .expect(502);
    expect(campaignStore[0].status).toBe('failed');
    expect(campaignStore[0].sendError).toContain('ارسال گروهی');

    await request(app.getHttpServer())
      .patch(`/admin/sms-campaigns/${id}/retry`)
      .expect(200);
    expect(smsIrMock.sendBulk).toHaveBeenCalledTimes(2);
    expect(campaignStore[0]).toMatchObject({
      status: 'sent',
      packId: 'pack-42',
    });
  });

  it('فهرست و جزئیات آرایشگرِ صاحب کمپین', async () => {
    await submitCampaign({ message: 'سلام', customerIds: [C1] }).expect(201);

    const list = await request(app.getHttpServer())
      .get('/club/campaigns')
      .expect(200);
    expect(Array.isArray(list.body)).toBe(true);
    expect(list.body[0].message).toBe('سلام');

    const detail = await request(app.getHttpServer())
      .get(`/club/campaigns/${campaignStore[0].id}`)
      .expect(200);
    expect(detail.body.status).toBe('pending');

    // کاربر دیگر (آرایشگر دیگر) نباید کمپین را ببیند
    currentUser = { id: otherBarber.userId, roles: [Role.Barber] };
    await request(app.getHttpServer())
      .get(`/club/campaigns/${campaignStore[0].id}`)
      .expect(404);
  });
});
