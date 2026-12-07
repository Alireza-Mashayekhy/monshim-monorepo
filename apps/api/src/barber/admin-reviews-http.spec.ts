import { INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import { Role } from 'src/common/enum/role.enum';
import { AllExceptionsFilter } from 'src/common/exceptions/all-exceptions.filter';
import { AuthGuard } from 'src/common/guards/auth.guard';
import { RolesGuard } from 'src/common/guards/roles.guard';
import { ResponseInterceptor } from 'src/common/interceptors/response.interceptor';
import { SessionRevocationService } from 'src/redis/session-revocation.service';
import { UsersService } from 'src/users/users.service';
import request from 'supertest';

import { BarberReviewAdminController } from './barber-review.admin.controller';
import { BarberReviewService } from './barber-review.service';

/**
 * تست رگرسیون «لیست نظرات در پنل ادمین».
 *
 * باگ گزارش‌شده: صفحهٔ `/admin/reviews` هنگام باز شدن (تب پیش‌فرض «در انتظار
 * بررسی») خطای **۴۰۰** می‌گرفت و هیچ نظری نمایش داده نمی‌شد.
 *
 * علت: کنترلر `status` را به‌صورت پارامتر جدا از `QueryDto` می‌خواند اما
 * `status` در `QueryDto` اعلام نشده بود؛ `ValidationPipe` سراسری با
 * `forbidNonWhitelisted: true` هر پارامتر اعلام‌نشده را با ۴۰۰ رد می‌کند.
 * فرانت‌اند همیشه `status=pending` (و «همه» با حذف آن، اما `search` و
 * `page`/`limit` همیشه) می‌فرستد؛ پس عملاً صفحه هرگز بارگذاری نمی‌شد.
 *
 * ⚠️ pipe دقیقاً مثل `main.ts` تنظیم شده است؛ بدون `forbidNonWhitelisted`
 * این باگ دیده نمی‌شود.
 */
describe('لیست نظرات ادمین — اعتبارسنجی کوئری و مسیر تایید/رد', () => {
  let app: INestApplication;
  let listForAdmin: jest.Mock;
  let moderate: jest.Mock;
  let adminCookie: string;

  /**
   * کلید JWT برای تست. `getAccessTokenSecret()` آن را از محیط می‌خواند؛
   * اینجا صریح ست می‌کنیم تا تست به فایل `.env` سندباکس وابسته نباشد.
   */
  const TEST_JWT_SECRET = 'admin-reviews-http-spec-secret';
  const ADMIN_ID = 1;

  const listResponse = {
    data: [
      {
        id: 'review-1',
        rating: 5,
        comment: 'عالی بود',
        status: 'pending',
        createdAt: '2026-12-01T10:00:00.000Z',
        customer: { fullName: 'مشتری نمونه' },
        barber: { salonName: 'سالن آریا' },
      },
    ],
    pagination: { page: 1, limit: 10, total: 1, totalPages: 1 },
  };

  beforeAll(async () => {
    listForAdmin = jest.fn(async () => listResponse);
    moderate = jest.fn(async () => ({
      message: 'نظر با موفقیت تایید شد',
      data: { id: 'review-1', status: 'approved' },
    }));

    const module = await Test.createTestingModule({
      controllers: [BarberReviewAdminController],
      providers: [
        { provide: BarberReviewService, useValue: { listForAdmin, moderate } },
        // گاردها واقعی هستند: تست باید مسیر احراز/نقش را هم پوشش بدهد، نه
        // اینکه با mock کردن گارد، خطاهای ۴۰۱ را پنهان کند.
        AuthGuard,
        RolesGuard,
        JwtService,
        {
          provide: UsersService,
          useValue: {
            findOne: jest.fn(async (id: number) =>
              id === ADMIN_ID
                ? {
                    id: ADMIN_ID,
                    fullName: 'مدیر',
                    phone: '09120000001',
                    roles: [Role.Admin],
                    isActive: true,
                  }
                : null,
            ),
          },
        },
        {
          provide: SessionRevocationService,
          useValue: { isSessionRevoked: jest.fn(async () => false) },
        },
      ],
    }).compile();

    app = module.createNestApplication();
    app.setGlobalPrefix('api');
    // همان تنظیمات production در `main.ts` — منبع اصلی این باگ.
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
        transformOptions: { enableImplicitConversion: true },
      }),
    );
    app.useGlobalInterceptors(new ResponseInterceptor());
    app.useGlobalFilters(new AllExceptionsFilter(app.getHttpAdapter()));
    app.use(cookieParser());
    await app.init();

    process.env.JWT_ACCESS_SECRET = TEST_JWT_SECRET;
    const token = await new JwtService().signAsync(
      { id: ADMIN_ID },
      { secret: TEST_JWT_SECRET, expiresIn: '1h' },
    );
    adminCookie = `access_token=${token}`;
  });

  beforeEach(() => {
    listForAdmin.mockClear();
    moderate.mockClear();
  });

  afterAll(async () => {
    await app.close();
  });

  const callsOf = () => listForAdmin.mock.calls as unknown as [any][];

  it('درخواست واقعی صفحه با status=pending دیگر ۴۰۰ نمی‌دهد', async () => {
    const response = await request(app.getHttpServer())
      .get('/api/admin/barber-reviews')
      .query({ page: 1, limit: 10, status: 'pending', search: '' })
      .set('Cookie', adminCookie)
      .expect(200);

    expect(response.body).toMatchObject({
      status: 200,
      message: 'success',
      // `ResponseInterceptor` آرایه را داخل `data` و صفحه‌بندی را کنار آن
      // می‌گذارد؛ فرانت‌اند (`data.data` / `data.pagination`) همان را می‌خواند.
      pagination: { page: 1, limit: 10, total: 1, totalPages: 1 },
    });
    expect(response.body.data).toHaveLength(1);
    expect(response.body.data[0]).toMatchObject({
      id: 'review-1',
      status: 'pending',
    });
    expect(callsOf()[0][0]).toMatchObject({ status: 'pending' });
  });

  it('تب‌های approved و rejected هم بدون خطا پاسخ می‌دهند', async () => {
    await request(app.getHttpServer())
      .get('/api/admin/barber-reviews?status=approved')
      .set('Cookie', adminCookie)
      .expect(200);
    await request(app.getHttpServer())
      .get('/api/admin/barber-reviews?status=rejected')
      .set('Cookie', adminCookie)
      .expect(200);

    expect(callsOf()[0][0].status).toBe('approved');
    expect(callsOf()[1][0].status).toBe('rejected');
  });

  it('تب «همه» (بدون status) هم کار می‌کند', async () => {
    await request(app.getHttpServer())
      .get('/api/admin/barber-reviews?page=1&limit=10')
      .set('Cookie', adminCookie)
      .expect(200);

    expect(callsOf()[0][0].status).toBeUndefined();
  });

  it('جستجو همراه با status پذیرفته می‌شود (همان چیزی که UI می‌فرستد)', async () => {
    await request(app.getHttpServer())
      .get('/api/admin/barber-reviews')
      .query({ page: 2, limit: 10, status: 'all', search: 'آریا' })
      .set('Cookie', adminCookie)
      .expect(200);

    // «all» یعنی فیلتر وضعیت اعمال نشود، نه اینکه مقدار خام به دیتابیس برود.
    expect(callsOf()[0][0].status).toBeUndefined();
    expect(callsOf()[0][0].search).toBe('آریا');
    expect(callsOf()[0][0].page).toBe(2);
  });

  it('مقدار نامعتبر status با ۴۰۰ روشن رد می‌شود (نه ۵۰۰)', async () => {
    await request(app.getHttpServer())
      .get('/api/admin/barber-reviews?status=nonsense')
      .set('Cookie', adminCookie)
      .expect(400);

    expect(listForAdmin).not.toHaveBeenCalled();
  });

  it('پارامتر ناشناختهٔ دیگر همچنان ۴۰۰ می‌دهد (محافظت حفظ شده)', async () => {
    await request(app.getHttpServer())
      .get('/api/admin/barber-reviews?totallyUnknown=1')
      .set('Cookie', adminCookie)
      .expect(400);

    expect(listForAdmin).not.toHaveBeenCalled();
  });

  it('تایید نظر: PATCH با status=approved کار می‌کند', async () => {
    const response = await request(app.getHttpServer())
      .patch('/api/admin/barber-reviews/review-1')
      .send({ status: 'approved', adminNote: null })
      .set('Cookie', adminCookie)
      .expect(200);

    expect(response.body.status).toBe(200);
    expect(moderate).toHaveBeenCalledWith(
      'review-1',
      expect.objectContaining({ status: 'approved' }),
    );
  });

  it('رد نظر با دلیل: PATCH با status=rejected و adminNote', async () => {
    await request(app.getHttpServer())
      .patch('/api/admin/barber-reviews/review-1')
      .send({ status: 'rejected', adminNote: 'محتوای نامناسب' })
      .set('Cookie', adminCookie)
      .expect(200);

    expect(moderate).toHaveBeenCalledWith(
      'review-1',
      expect.objectContaining({
        status: 'rejected',
        adminNote: 'محتوای نامناسب',
      }),
    );
  });

  it('وضعیت غیرمجاز (pending) در PATCH رد می‌شود', async () => {
    await request(app.getHttpServer())
      .patch('/api/admin/barber-reviews/review-1')
      .send({ status: 'pending' })
      .set('Cookie', adminCookie)
      .expect(400);

    expect(moderate).not.toHaveBeenCalled();
  });
});
