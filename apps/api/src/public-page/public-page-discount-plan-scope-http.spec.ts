jest.mock('@nestjs/schedule', () => ({
  Cron: () => () => undefined,
  CronExpression: new Proxy({}, { get: () => '0 * * * *' }),
}));

import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AuthGuard } from 'src/common/guards/auth.guard';
import { RolesGuard } from 'src/common/guards/roles.guard';
import request from 'supertest';

import { PublicPageService } from './public-page.service';
import { PublicPageDiscountAdminController } from './public-page-discount.admin.controller';

/**
 * جریان کامل «کد تخفیف مخصوص یک پلن مشخص».
 *
 * سناریوی محصول: پلن «آغاز» ۵۹٬۰۰۰ تومان و پلن «پایه» ۱۶۹٬۰۰۰ تومان.
 * ادمین کد SUMMER59 را فقط روی «آغاز» محدود می‌کند. انتظار:
 *  • روی آغاز ۵۹٬۰۰۰ → تخفیف اعمال شود؛
 *  • روی پایه → خطای روشن «مخصوص پلن آغاز است»؛
 *  • روی پلن بیگانه به کاربرد (صفحهٔ اختصاصی در کد اشتراک پیامکی) → رد.
 */
describe('کد تخفیف محدود به پلن (HTTP)', () => {
  let app: INestApplication;

  const STARTER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const BASIC = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const PAGE_ONE_MONTH = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

  const plans = [
    {
      id: STARTER,
      name: 'پلن آغاز',
      planKey: 'starter',
      planType: 'sms',
      isActive: true,
      price: 59000,
      smsCount: 100,
      durationDays: 30,
    },
    {
      id: BASIC,
      name: 'پلن پایه',
      planKey: 'basic',
      planType: 'sms',
      isActive: true,
      price: 169000,
      smsCount: 300,
      durationDays: 30,
    },
    {
      id: PAGE_ONE_MONTH,
      name: 'پروفایل اختصاصی یک‌ماهه',
      planKey: 'public_page_monthly',
      planType: 'public_page',
      isActive: true,
      price: 99000,
      smsCount: 0,
      durationDays: 30,
    },
  ];

  let discountRows: any[] = [];

  /** mock کوچک که `where` را به‌اندازهٔ نیاز همین تست تفسیر می‌کند. */
  const makeRepo = () => ({
    find: jest.fn((options: any = {}) => {
      const where = options.where ?? {};
      if (Array.isArray(where)) {
        return Promise.resolve(discountRows);
      }
      // `{ id: In([...]) }` برای planRepo
      const ids: string[] | undefined = where.id?.value ?? where.id?._value;
      if (ids) return Promise.resolve(plans.filter(p => ids.includes(p.id)));
      return Promise.resolve(discountRows);
    }),
    findOne: jest.fn((options: any = {}) => {
      const where = options.where ?? {};
      if (where.code) {
        return Promise.resolve(
          discountRows.find(row => row.code === where.code) ?? null,
        );
      }
      if (where.id) {
        return Promise.resolve(
          discountRows.find(row => row.id === where.id) ?? null,
        );
      }
      return Promise.resolve(null);
    }),
    create: jest.fn((value: any) => ({ ...value })),
    save: jest.fn((value: any) => {
      const saved = {
        id: value.id ?? `disc-${discountRows.length + 1}`,
        ...value,
      };
      const index = discountRows.findIndex(row => row.id === saved.id);
      if (index >= 0) discountRows[index] = saved;
      else discountRows.push(saved);
      return Promise.resolve(saved);
    }),
    count: jest.fn().mockResolvedValue(0),
    delete: jest.fn().mockResolvedValue({ affected: 1 }),
    createQueryBuilder: jest.fn(),
  });

  const discountRepo = makeRepo();
  const planRepo = makeRepo();

  beforeAll(async () => {
    const unused = {} as never;
    const service = new PublicPageService(
      unused, // purchaseRepo
      discountRepo as never, // discountRepo
      unused, // profileRepo
      unused, // bookingRepo
      unused, // referralRepo
      unused, // barberService
      unused, // configService
      unused, // userSubscriptionService
      planRepo as never, // planRepo
      unused,
    );

    const module = await Test.createTestingModule({
      controllers: [PublicPageDiscountAdminController],
      providers: [{ provide: PublicPageService, useValue: service }],
    })
      .overrideGuard(AuthGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(RolesGuard)
      .useValue({ canActivate: () => true })
      .compile();

    app = module.createNestApplication();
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
    discountRows = [];
  });

  afterAll(async () => app.close());

  const http = () => request(app.getHttpServer());
  const base = '/admin/public-page/discounts';

  const createScoped = () =>
    http()
      .post(base)
      .send({
        code: 'SUMMER59',
        percentOff: 20,
        applicableTo: 'SUBSCRIPTION',
        applicablePlanIds: [STARTER],
      })
      .expect(201);

  it('کد را با فهرست پلن ذخیره می‌کند', async () => {
    const response = await createScoped();
    expect(response.body.applicablePlanIds).toEqual([STARTER]);
    expect(response.body.applicableTo).toBe('SUBSCRIPTION');
  });

  it('آرایهٔ خالی → null (همهٔ پلن‌ها) ذخیره می‌شود', async () => {
    const response = await http()
      .post(base)
      .send({
        code: 'ALLPLANS',
        percentOff: 10,
        applicableTo: 'SUBSCRIPTION',
        applicablePlanIds: [],
      })
      .expect(201);

    // نه []، تا ستون دیتابیس فقط یک نمایش برای «همه» داشته باشد
    expect(response.body.applicablePlanIds).toBeNull();
  });

  it('پلن صفحهٔ اختصاصی را برای کد اشتراک پیامکی رد می‌کند (۴۰۰)', async () => {
    const response = await http()
      .post(base)
      .send({
        code: 'WRONGTYPE',
        percentOff: 10,
        applicableTo: 'SUBSCRIPTION',
        applicablePlanIds: [PAGE_ONE_MONTH],
      })
      .expect(400);

    expect(JSON.stringify(response.body)).toContain('سازگار نیست');
    expect(discountRows).toHaveLength(0);
  });

  it('شناسهٔ پلن ناموجود رد می‌شود (۴۰۰)', async () => {
    await http()
      .post(base)
      .send({
        code: 'GHOST',
        percentOff: 10,
        applicableTo: 'SUBSCRIPTION',
        applicablePlanIds: ['dddddddd-dddd-4ddd-8ddd-dddddddddddd'],
      })
      .expect(400);
  });

  it('شناسهٔ نامعتبر (غیر UUID) در DTO رد می‌شود', async () => {
    await http()
      .post(base)
      .send({
        code: 'BADID',
        percentOff: 10,
        applicableTo: 'SUBSCRIPTION',
        applicablePlanIds: ['not-a-uuid'],
      })
      .expect(400);
  });

  it('ویرایش: کاربرد عوض شود و پلن قدیمی ناسازگار باشد → رد می‌شود', async () => {
    const created = await createScoped();
    const id = created.body.id;

    /*
     * کاربرد از SUBSCRIPTION به PUBLIC_PAGE می‌رود ولی پلن‌ها همان
     * پلن پیامکی می‌مانند. اگر اعتبارسنجی نشود، کد شکسته ذخیره می‌شود.
     */
    await http()
      .patch(`${base}/${id}`)
      .send({ applicableTo: 'PUBLIC_PAGE' })
      .expect(400);
  });

  it('ویرایش: پلن‌ها را می‌توان عوض کرد', async () => {
    const created = await createScoped();
    const id = created.body.id;

    const response = await http()
      .patch(`${base}/${id}`)
      .send({ applicablePlanIds: [BASIC] })
      .expect(200);

    expect(response.body.applicablePlanIds).toEqual([BASIC]);
  });

  it('ویرایش: ارسال null فیلتر را برمی‌دارد', async () => {
    const created = await createScoped();
    const id = created.body.id;

    const response = await http()
      .patch(`${base}/${id}`)
      .send({ applicablePlanIds: null })
      .expect(200);

    expect(response.body.applicablePlanIds).toBeNull();
  });
});
