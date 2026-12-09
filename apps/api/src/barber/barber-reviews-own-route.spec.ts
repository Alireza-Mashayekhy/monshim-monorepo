import { BarberReviewController } from './barber-review.controller';
import { BarberReviewService } from './barber-review.service';

/**
 * دراور «نظرها» در داشبورد آرایشگر از مسیر `GET /barber/reviews/own` می‌خواند.
 *
 * دو خطر واقعی این‌جا هست و هر دو بی‌صدا هستند:
 *  ۱. **ترتیب مسیر:** اگر `@Get(':id/reviews')` قبل از `@Get('reviews/own')`
 *     ثبت شود، Nest `:id` را «reviews» می‌گیرد و بررسی «آرایشگاه یافت نشد»
 *     می‌دهد. هیچ خطای کامپایلی هم نمی‌دهد.
 *  ۲. **هم‌مرزی:** این مسیر نباید هیچ شناسه‌ای از بیرون بگیرد؛ وگرنه
 *     آرایشگر می‌تواند نظرهای دیگری را بخواند.
 */
describe('GET /barber/reviews/own', () => {
  describe('ترتیب ثبت مسیرها', () => {
    /**
     * Nest مسیرها را به ترتیب تعریف روی کلاس تطبیق می‌دهد. برای اطمینان از
     * ترتیب، از خودِ متادیتای مسیرها استفاده می‌کنیم — نه از اجرای اپ.
     */
    it('«reviews/own» قبل از «:id/reviews» ثبت شده است', () => {
      const proto = BarberReviewController.prototype as any;
      const names = Object.getOwnPropertyNames(proto);

      const ownIndex = names.findIndex(name => {
        const path = Reflect.getMetadata('path', proto[name]);
        return path === 'reviews/own';
      });
      const wildcardIndex = names.findIndex(name => {
        const path = Reflect.getMetadata('path', proto[name]);
        return path === ':id/reviews';
      });

      expect(ownIndex).toBeGreaterThanOrEqual(0);
      expect(wildcardIndex).toBeGreaterThanOrEqual(0);
      // ترتیب LESS از ۰ کوچک‌تر است، پس اگر own بعد از wildcard بیاید
      // تست می‌شکند — همان رگرسیونی که می‌خواهیم بگیریم.
      expect(ownIndex).toBeLessThan(wildcardIndex);
    });

    it('مسیر خودی از شناسهٔ کاربرِ نشست می‌خواند، نه از پارامتر مسیر', async () => {
      const listOwnReviews = jest.fn().mockResolvedValue({ data: [] });
      const controller = new BarberReviewController({
        listOwnReviews,
      } as unknown as BarberReviewService);

      await controller.listOwn({ user: { id: 77 } }, { page: 1 });

      expect(listOwnReviews).toHaveBeenCalledWith(77, { page: 1 });
    });
  });

  describe('listOwnReviews', () => {
    function setup(options: {
      profile?: unknown;
      reviews?: unknown[];
      total?: number;
    }) {
      const query: any = {
        leftJoin: jest.fn().mockReturnThis(),
        addSelect: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        skip: jest.fn().mockReturnThis(),
        take: jest.fn().mockReturnThis(),
        getManyAndCount: jest
          .fn()
          .mockResolvedValue([options.reviews ?? [], options.total ?? 0]),
      };
      const reviewRepo: any = {
        createQueryBuilder: jest.fn().mockReturnValue(query),
      };
      const profileRepo: any = {
        findOne: jest.fn().mockResolvedValue(options.profile ?? null),
      };

      const service = new BarberReviewService(
        reviewRepo,
        profileRepo,
        {} as never,
      );

      return { service, query, profileRepo };
    }

    it('فقط نظرهای تاییدشده و فقط برای پروفایل خودِ کاربر را می‌خواند', async () => {
      const { service, query } = setup({
        profile: { id: 'profile-9', userId: 77 },
        total: 1,
        reviews: [
          {
            id: 'r1',
            rating: 5,
            comment: 'عالی',
            createdAt: new Date('2026-02-01'),
            customer: { id: 5, fullName: 'سارا کریمی' },
          },
        ],
      });

      const result = await service.listOwnReviews(77, { page: 1, limit: 10 });

      // پروفایل با userId خودِ کاربر پیدا می‌شود، نه با شناسه‌ای از ورودی.
      expect(query.where).toHaveBeenCalledWith('review.barberId = :barberId', {
        barberId: 'profile-9',
      });
      expect(query.andWhere).toHaveBeenCalledWith('review.status = :status', {
        status: 'approved',
      });
      expect(result.pagination?.total).toBe(1);
    });

    it('نام نویسندهٔ نظر را برمی‌گرداند', async () => {
      const { service } = setup({
        profile: { id: 'profile-9' },
        total: 1,
        reviews: [
          {
            id: 'r1',
            rating: 4,
            comment: 'خوب بود',
            createdAt: new Date('2026-02-01'),
            customer: { id: 5, fullName: 'مریم احمدی' },
          },
        ],
      });

      const result = await service.listOwnReviews(77, {});
      const first = result.data[0] as Record<string, any>;

      expect(first.customer).toEqual({ id: 5, fullName: 'مریم احمدی' });
    });

    it('کاربرِ بدون پروفایل آرایشگر، لیست خالی می‌گیرد (نه خطا)', async () => {
      const { service } = setup({ profile: null });

      const result = await service.listOwnReviews(77, { page: 2, limit: 10 });

      // داشبورد برای هر کاربر لاگین‌شده رندر می‌شود؛ ۴۰۴ این‌جا بی‌معنی است.
      expect(result.data).toEqual([]);
      expect(result.pagination?.total).toBe(0);
      // صفحهٔ درخواستی ادعای ۰ نتیجه در صفحهٔ ۲ نمی‌سازد.
      expect(result.pagination?.totalPages).toBe(1);
    });

    it('ستون‌های حساس کاربر را از دیتابیس نمی‌کشد', async () => {
      const { service, query } = setup({ profile: { id: 'p1' } });

      await service.listOwnReviews(77, {});

      expect(query.leftJoin).toHaveBeenCalledWith(
        'review.customer',
        'customer',
      );
      expect(query.addSelect).toHaveBeenCalledWith([
        'customer.id',
        'customer.fullName',
      ]);
    });
  });
});
