import { BarberReviewService } from './barber-review.service';
import { BarberReviewStatus } from './entities/barber-review.entity';

/**
 * نام نویسندهٔ نظر روی صفحهٔ عمومی آرایشگر.
 *
 * پیش از این `sanitizePublic` فیلد `customer` را اصلاً برنمی‌گرداند، پس
 * رابط کاربری مجبور بود برچسب ثابت «کاربر منشیم» بزند و هیچ‌کس نمی‌فهمید
 * نظر از طرف کیست. این تست‌ها هم برگشتنِ نام را می‌سنجند و هم — مهم‌تر —
 * اینکه هیچ ستون حساسی از `User` به مسیر عمومی درز نکند.
 */
describe('public review author name', () => {
  const profile = { id: 'profile-1', userId: 11 };

  function makeReview(overrides: Record<string, unknown> = {}) {
    return {
      id: 'review-1',
      barberId: profile.id,
      customerId: 22,
      rating: 5,
      comment: 'عالی بود',
      status: BarberReviewStatus.APPROVED,
      createdAt: new Date('2026-01-01T10:00:00Z'),
      /**
       * شبیه‌سازی چیزی که TypeORM با join برمی‌گرداند. فیلدهای حساس عمداً
       * این‌جا هستند تا ثابت شود `sanitizePublic` آن‌ها را بیرون نمی‌دهد.
       */
      customer: {
        id: 22,
        fullName: 'سارا کریمی',
        phone: '09123334444',
        nationalCode: '0012345678',
        email: 'sara@example.com',
        password: '$2b$10$secret-hash',
        birthDate: new Date('1995-05-05'),
        gender: 'female',
        isActive: true,
        roles: ['user'],
      },
      ...overrides,
    };
  }

  function setup(reviews: unknown[]) {
    const profileQuery: any = {
      innerJoin: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      getOne: jest.fn().mockResolvedValue(profile),
    };
    const reviewQuery: any = {
      leftJoin: jest.fn().mockReturnThis(),
      addSelect: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      skip: jest.fn().mockReturnThis(),
      take: jest.fn().mockReturnThis(),
      getManyAndCount: jest.fn().mockResolvedValue([reviews, reviews.length]),
    };
    const reviewRepo: any = {
      createQueryBuilder: jest.fn().mockReturnValue(reviewQuery),
    };
    const profileRepo: any = {
      // `resolveBarberProfile` اول با findOne پروفایل را پیدا می‌کند، بعد
      // با کوئری‌بیلدر پرچم «نمایش عمومی» را می‌سنجد. هر دو لازم است.
      findOne: jest.fn().mockResolvedValue(profile),
      createQueryBuilder: jest.fn().mockReturnValue(profileQuery),
    };

    const service = new BarberReviewService(
      reviewRepo,
      profileRepo,
      {} as never,
    );

    return { service, reviewQuery };
  }

  it('نام واقعی ثبت‌نام‌شده را برمی‌گرداند', async () => {
    const { service } = setup([makeReview()]);

    const result = await service.listApprovedForBarber('profile-1', {});
    const first = result.data[0] as Record<string, any>;

    expect(first.customer).toEqual({ id: 22, fullName: 'سارا کریمی' });
  });

  /*
   * ⚠️ مهم‌ترین تست این فایل. اگر روزی کسی `addSelect` را به
   * `leftJoinAndSelect` برگرداند (یا `sanitizePublic` را با `...review`
   * ساده کند)، هش رمز و کد ملی مشتری روی یک endpoint عمومیِ بدونِ احراز
   * هویت می‌رود. این تست جلوی آن را می‌گیرد.
   */
  it('هیچ ستون حساسی از کاربر در پاسخ عمومی نیست', async () => {
    const { service } = setup([makeReview()]);

    const result = await service.listApprovedForBarber('profile-1', {});
    const customer = (result.data[0] as Record<string, any>).customer;

    expect(Object.keys(customer).sort()).toEqual(['fullName', 'id']);
    for (const forbidden of [
      'phone',
      'password',
      'nationalCode',
      'email',
      'birthDate',
      'gender',
      'isActive',
      'roles',
    ]) {
      expect(customer).not.toHaveProperty(forbidden);
    }
  });

  it('دیتابیس را مجبور می‌کند فقط نام و شناسه را انتخاب کند', async () => {
    const { service, reviewQuery } = setup([makeReview()]);

    await service.listApprovedForBarber('profile-1', {});

    // `leftJoinAndSelect` تمام ستون‌های User (از جمله هش رمز) را می‌کشد.
    expect(reviewQuery.addSelect).toHaveBeenCalledWith([
      'customer.id',
      'customer.fullName',
    ]);
  });

  it('نام خالی را به رشتهٔ خالی تبدیل نمی‌کند و customer را نمی‌سازد', async () => {
    const { service } = setup([
      makeReview({ customer: { id: 22, fullName: '   ' } }),
    ]);

    const result = await service.listApprovedForBarber('profile-1', {});
    const first = result.data[0] as Record<string, any>;

    // تصمیم نمایش (برچسب پیش‌فرض) کار رابط کاربری است، نه API.
    expect(first.customer).toBeUndefined();
  });

  it('نظر بدون کاربرِ join‌شده را نمی‌شکند', async () => {
    const { service } = setup([makeReview({ customer: null })]);

    const result = await service.listApprovedForBarber('profile-1', {});

    expect((result.data[0] as Record<string, any>).customer).toBeUndefined();
  });

  it('فیلدهای خودِ نظر دست‌نخورده می‌مانند', async () => {
    const { service } = setup([makeReview()]);

    const result = await service.listApprovedForBarber('profile-1', {});
    const first = result.data[0] as Record<string, any>;

    expect(first).toMatchObject({
      id: 'review-1',
      rating: 5,
      comment: 'عالی بود',
    });
    expect(first.createdAt).toEqual(new Date('2026-01-01T10:00:00Z'));
  });
});
