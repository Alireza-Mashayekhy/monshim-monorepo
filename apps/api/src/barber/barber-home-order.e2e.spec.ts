/**
 * تست یکپارچهٔ واقعی (real-SQL) برای ترتیب کارت‌های `panel/home`.
 *
 * ## درخواست کاربر
 *
 * «در صفحه panel/home ترتیب آرایشگرها باید بر حسب امتیاز باشه، بعدش حسب
 * قدیمی‌ترین‌ها باشه.»
 *
 * `panel/home` تنها فراخوان `GET /barber` است که هیچ `sort`ی نمی‌فرستد؛ پس
 * ترتیب مورد نظر باید **پیش‌فرض سمت سرور** باشد. پیش از این پیش‌فرض
 * `user.id DESC` («جدیدترین اول») بود.
 *
 * ## چرا real-SQL و نه mock
 *
 * `barber-sort.spec.ts` فقط خروجی پارسر را بررسی می‌کند؛ اگر نام ستون در
 * `orderBy` اشتباه باشد (مثلاً `user.createdAt` به‌جای `profile.createdAt`)
 * یا `ORDER BY` به کوئری نرسد، آن تست سبز می‌ماند. این‌جا دقیقاً همان کوئری
 * روی یک دیتابیس واقعی اجرا می‌شود و **ترتیب نهایی ردیف‌ها** بررسی می‌شود.
 */
import { join } from 'path';
import { Role } from 'src/common/enum/role.enum';
import { User } from 'src/users/entities/user.entity';
import { DataSource, Repository } from 'typeorm';
import { BetterSqlite3QueryRunner } from 'typeorm/driver/better-sqlite3/BetterSqlite3QueryRunner';
import { AbstractSqliteDriver } from 'typeorm/driver/sqlite-abstract/AbstractSqliteDriver';
import { DateUtils } from 'typeorm/util/DateUtils';

import { City } from '../locations/entities/city.entity';
import { Province } from '../locations/entities/province.entity';
import { Service } from '../services/entities/service.entity';
import { BarberService } from './barber.service';
import { BarberProfile } from './entities/barber.entity';

/* ─────────── پچ‌های سازگاری SQLite (فقط محیط تست) ─────────── */

const origStartTx = (BetterSqlite3QueryRunner.prototype as any)
  .startTransaction as (this: unknown, isolation?: string) => Promise<unknown>;
(
  BetterSqlite3QueryRunner.prototype as unknown as Record<string, unknown>
).startTransaction = function (this: unknown, _isolation?: string) {
  return origStartTx.call(this, undefined);
};

const origQuery = (BetterSqlite3QueryRunner.prototype as any).query as (
  this: unknown,
  sql: string,
  parameters?: unknown[],
  useStructuredResult?: boolean,
) => Promise<unknown>;
(
  BetterSqlite3QueryRunner.prototype as unknown as Record<string, unknown>
).query = function (
  this: unknown,
  sql: string,
  parameters?: unknown[],
  useStructuredResult?: boolean,
) {
  const normalized = (parameters ?? []).map(parameter =>
    parameter instanceof Date
      ? DateUtils.mixedDateToUtcDatetimeString(parameter)
      : parameter,
  );
  return origQuery.call(this, sql, normalized, useStructuredResult);
};

const origNormalizeType = (AbstractSqliteDriver.prototype as any)
  .normalizeType as (
  this: { supportedDataTypes: string[] },
  column: Record<string, unknown>,
) => string;
(
  AbstractSqliteDriver.prototype as unknown as Record<string, unknown>
).normalizeType = function (this: { supportedDataTypes: string[] }, column) {
  let type = origNormalizeType.call(this, column);
  if (type === 'timestamp') type = 'datetime';
  else if (type === 'enum') type = 'varchar';
  else if (type === 'char') type = 'character';
  if (!this.supportedDataTypes.includes(type)) type = 'text';
  return type;
};

let betterSqlite3: unknown;
try {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  betterSqlite3 = require('better-sqlite3');
} catch {
  betterSqlite3 = null;
}

const maybeDescribe = betterSqlite3 ? describe : describe.skip;

/** نمایهٔ یک سالن در سناریوی تست. */
type Fixture = {
  /** نام سالن — شناسهٔ خوانا در assertها. */
  salonName: string;
  rating: number;
  reviewCount: number;
  /** «قدیمی» بودن پروفایل: هرچه کوچک‌تر، قدیمی‌تر. */
  createdAt: string;
};

/**
 * سناریو عمداً طوری چیده شده که هر معیار بتواند مستقلاً نقض شود:
 *
 *  - `NewestExcellent` تازه‌ترین پروفایل است و امتیاز بالا دارد → اگر
 *    پیش‌فرضِ قدیمی (`user.id DESC`) برگردد، **اول** می‌شود.
 *  - `OldestExcellent` قدیمی‌ترین پروفایل با همان امتیاز → باید اول شود.
 *  - `OldestLowRated` از همه قدیمی‌تر است ولی امتیازش پایین → نباید اول شود
 *    (یعنی «قدیمی» هرگز بر «امتیاز» مقدم نیست).
 *  - `TieFew` و `TieMany` امتیاز یکسان دارند؛ اما `TieMany` نظرات بیشتری
 *    دارد → باید بالاتر بیاید.
 *  - `TieZeroA` و `TieZeroB` در همه‌چیز مساوی‌اند → فقط `profile.id` آن‌ها
 *    را قطعی می‌کند.
 */
const FIXTURES: Fixture[] = [
  {
    salonName: 'OldestLowRated',
    rating: 2,
    reviewCount: 40,
    createdAt: '2018-01-01T00:00:00.000Z',
  },
  {
    salonName: 'OldestExcellent',
    rating: 5,
    reviewCount: 10,
    createdAt: '2019-01-01T00:00:00.000Z',
  },
  {
    salonName: 'TieMany',
    rating: 4,
    reviewCount: 50,
    createdAt: '2020-01-01T00:00:00.000Z',
  },
  {
    salonName: 'TieFew',
    rating: 4,
    reviewCount: 3,
    createdAt: '2021-01-01T00:00:00.000Z',
  },
  {
    salonName: 'MidRated',
    rating: 4.5,
    reviewCount: 1,
    createdAt: '2022-01-01T00:00:00.000Z',
  },
  {
    salonName: 'NewestExcellent',
    rating: 5,
    reviewCount: 10,
    createdAt: '2024-01-01T00:00:00.000Z',
  },
  {
    salonName: 'TieZeroA',
    rating: 0,
    reviewCount: 0,
    createdAt: '2023-01-01T00:00:00.000Z',
  },
  {
    salonName: 'TieZeroB',
    rating: 0,
    reviewCount: 0,
    createdAt: '2023-01-01T00:00:00.000Z',
  },
];

maybeDescribe('GET /barber — ترتیب پیش‌فرض صفحهٔ panel/home (real SQL)', () => {
  let dataSource: DataSource;
  let service: BarberService;
  let userRepo: Repository<User>;
  let profileRepo: Repository<BarberProfile>;
  /** نگاشت نام سالن → شناسهٔ عددی کاربر (همان چیزی که ترتیب قدیمی بر آن بود). */
  let userIdBySalon: Map<string, number>;

  beforeAll(async () => {
    dataSource = new DataSource({
      type: 'better-sqlite3',
      driver: betterSqlite3,
      database: ':memory:',
      entities: [join(__dirname, '../**/*.entity.ts')],
      synchronize: true,
    });
    await dataSource.initialize();

    userRepo = dataSource.getRepository(User);
    profileRepo = dataSource.getRepository(BarberProfile);
    const cityRepo = dataSource.getRepository(City);

    service = new BarberService(userRepo, profileRepo, cityRepo);

    userIdBySalon = new Map();

    // شهر لازم است چون `findAll` همیشه شهر/استان پروفایل را join می‌کند.
    const provinceRepo = dataSource.getRepository(Province);
    const province = await provinceRepo.save(
      provinceRepo.create({ name: 'تهران', slug: 'tehran' }),
    );
    const city = await cityRepo.save(
      cityRepo.create({
        name: 'تهران',
        slug: 'tehran',
        provinceId: province.id,
      }),
    );

    for (const fixture of FIXTURES) {
      const user = await userRepo.save(
        userRepo.create({
          fullName: fixture.salonName,
          phone: `0912${String(FIXTURES.indexOf(fixture)).padStart(7, '0')}`,
          roles: [Role.Barber],
          isActive: true,
        }),
      );
      userIdBySalon.set(fixture.salonName, user.id);

      const profile = profileRepo.create({
        userId: user.id,
        salonName: fixture.salonName,
        address: 'خیابان تست',
        cityId: city.id,
        isApproved: true,
        isPubliclyVisible: true,
        rating: fixture.rating,
        reviewCount: fixture.reviewCount,
        createdAt: new Date(fixture.createdAt),
      });
      // `createdAt` ستون `@Column` ساده است (نه CreateDateColumn) پس مقداردهی
      // دستی می‌ماند؛ ولی TypeORM در insert مقدار آگاهانه‌مان را نگه می‌دارد.
      await profileRepo.insert(profile);

      // `findAll` رکوردهای بدون خدمت فعال را فیلتر می‌کند (`services.id IS NOT
      // NULL`)؛ پس هر سالن باید حداقل یک خدمت فعال داشته باشد.
      await dataSource.getRepository(Service).insert({
        name: 'کوتاهی مو',
        price: 100000 + user.id * 1000,
        durationMinutes: 30,
        isActive: true,
        barberId: user.id,
      });
    }
  }, 60_000);

  afterAll(async () => {
    await dataSource?.destroy();
  });

  /** فهرست نام سالن‌ها به ترتیبی که واقعاً از دیتابیس برگشته است. */
  async function salonOrder(
    sort?: string,
    notApproved = false,
  ): Promise<string[]> {
    const result = await service.findAll(
      { page: 1, limit: 100, ...(sort ? { sort } : {}) },
      undefined,
      notApproved,
    );
    return result.data.map(row => row.salonName);
  }

  it('داده‌های تست کامل برگشته‌اند — پیش‌نیاز بقیهٔ تست‌ها', async () => {
    const order = await salonOrder();
    expect(order.sort()).toEqual(FIXTURES.map(f => f.salonName).sort());
  });

  describe('پیش‌فرض (panel/home هیچ sortی نمی‌فرستد)', () => {
    it('امتیاز بالا اول، سپس قدیمی‌ترین پروفایل', async () => {
      const order = await salonOrder();

      /*
       * هفت سالن اول ترتیب کاملاً تعیین‌شده دارند. دو سالن آخر (`TieZeroA`
       * و `TieZeroB`) در امتیاز، تعداد نظر و تاریخ ساخت **کاملاً یکسان‌اند**
       * — تنها کلید پایانی `profile.id` است که UUID تصادفی است؛ پس برای این
       * دو فقط «حضور در انتهای فهرست» را می‌سنجیم، نه ترتیبشان را نسبت به
       * هم. قطعی‌بودنِ همین ترتیب در تست جداگانه («تکرارپذیر») بررسی می‌شود.
       */
      expect(order.slice(0, 6)).toEqual([
        // امتیاز ۵: هر دو تازه/قدیم مساوی در امتیاز (۱۰ نظر) → قدیمی‌تر اول
        'OldestExcellent',
        'NewestExcellent',
        // امتیاز ۴.۵
        'MidRated',
        // امتیاز ۴: در امتیاز مساوی، نظرات بیشتر اول
        'TieMany',
        'TieFew',
        // امتیاز ۲ — از همه قدیمی‌تر است ولی چون امتیازش پایین است اول نمی‌آید
        'OldestLowRated',
      ]);
      expect(order.slice(6).sort()).toEqual(['TieZeroA', 'TieZeroB']);
    });

    it('«قدیمی بودن» بر «امتیاز» مقدم نیست', async () => {
      const order = await salonOrder();
      expect(order.indexOf('OldestLowRated')).toBeGreaterThan(
        order.indexOf('NewestExcellent'),
      );
    });

    it('پیش‌فرض دیگر «جدیدترین اول» نیست (رگرسیون باگ گزارش‌شده)', async () => {
      const order = await salonOrder();
      const newestUserId = userIdBySalon.get('NewestExcellent')!;
      const oldestExcellentUserId = userIdBySalon.get('OldestExcellent')!;

      // در ترتیب قدیمیِ `user.id DESC`، «جدیدترین» همیشه اول بود.
      expect(order[0]).not.toBe('NewestExcellent');
      expect(newestUserId).toBeGreaterThan(oldestExcellentUserId);
      expect(order.indexOf('NewestExcellent')).toBeGreaterThan(0);
    });

    it('در امتیاز مساوی، سالن با نظرات بیشتر بالاتر است', async () => {
      const order = await salonOrder();
      expect(order.indexOf('TieMany')).toBeLessThan(order.indexOf('TieFew'));
    });

    it('ترتیب قطعی و تکرارپذیر است (بدون جابه‌جایی بین دو اجرا)', async () => {
      const first = await salonOrder();
      const second = await salonOrder();
      expect(second).toEqual(first);
    });
  });

  describe('صفحه‌بندی روی همین ترتیب', () => {
    it('صفحه‌های متوالی هیچ سالنی را جا نمی‌اندازند و تکرار نمی‌کنند', async () => {
      const paged: string[] = [];
      for (let page = 1; page <= FIXTURES.length; page++) {
        const result = await service.findAll(
          { page, limit: 3 },
          undefined,
          false,
        );
        paged.push(...result.data.map((row: any) => row.salonName));
      }

      expect(paged).toEqual(await salonOrder());
      expect(new Set(paged).size).toBe(FIXTURES.length);
    });
  });

  describe('صف تأیید ادمین (GET /admin/barber) دست‌نخورده است', () => {
    /*
     * آرایشگر تازه‌وارد هیچ نظری ندارد و امتیازش ۰ است. اگر پیش‌فرض جدید
     * («امتیاز بالا اول») روی صف تأیید هم اعمال می‌شد، درخواست تازه به
     * انتهای صف پرتاب می‌شد؛ مدیر انتظار دارد تازه‌ترین درخواست‌ها اول
     * بیایند. این تست همان رفتار قبلی را قفل می‌کند.
     */
    /*
     * صف تأیید فقط پروفایل‌های تأییدنشده/در انتظار را برمی‌گرداند؛ پس این
     * بلوک سه آرایشگر «در انتظار تأیید» مخصوص خودش می‌سازد (سناریوی
     * FIXTURES همه تأییدشده‌اند و در صف دیده نمی‌شوند).
     */
    beforeAll(async () => {
      const pending: { salon: string; rating: number }[] = [
        // قدیمی‌ترین درخواست، بالاترین امتیاز
        { salon: 'PendingOldHighRating', rating: 5 },
        { salon: 'PendingMidMedRating', rating: 3 },
        // تازه‌ترین درخواست، بدون هیچ نظر
        { salon: 'PendingNewestNoRating', rating: 0 },
      ];

      for (const [index, item] of pending.entries()) {
        const user = await userRepo.save(
          userRepo.create({
            fullName: item.salon,
            phone: `0935${String(index).padStart(7, '0')}`,
            roles: [Role.Barber],
            isActive: true,
          }),
        );
        await profileRepo.insert(
          profileRepo.create({
            userId: user.id,
            salonName: item.salon,
            address: 'خیابان تست',
            isApproved: false,
            pendingStatus: 'pending',
            rating: item.rating,
            reviewCount: 0,
            createdAt: new Date('2020-06-01T00:00:00.000Z'),
          }),
        );
      }
    });

    it('بدون sort، ترتیب همچنان جدیدترین‌ها اول است (user.id DESC)', async () => {
      const order = await salonOrder(undefined, true);

      // نیست: امتیاز بالا اول
      expect(order[0]).not.toBe('PendingOldHighRating');

      // هست: تازه‌ترین درخواست (که هیچ امتیازی ندارد) اول
      expect(order).toEqual([
        'PendingNewestNoRating',
        'PendingMidMedRating',
        'PendingOldHighRating',
      ]);
    });

    it('با sort=rating:desc، مدیر هم می‌تواند بر امتیاز مرتب کند', async () => {
      const order = await salonOrder('rating:desc', true);
      expect(order).toEqual([
        'PendingOldHighRating',
        'PendingMidMedRating',
        'PendingNewestNoRating',
      ]);
    });
  });

  describe('صفحهٔ /panel/explore (sort صریح) دست‌نخورده است', () => {
    it('sort=createdAt:desc همچنان جدیدترین پروفایل را اول می‌آورد', async () => {
      const order = await salonOrder('createdAt:desc');
      expect(order[0]).toBe('NewestExcellent');
      expect(order[order.length - 1]).toBe('OldestLowRated');
    });

    it('sort=price:asc ارزان‌ترین خدمت را اول می‌آورد', async () => {
      const order = await salonOrder('price:asc');
      // قیمت هر سالن = ۱۰۰٬۰۰۰ + user.id×۱۰۰۰ و user.id صعودی است.
      const expected = [...FIXTURES].sort(
        (a, b) =>
          userIdBySalon.get(a.salonName)! - userIdBySalon.get(b.salonName)!,
      );
      expect(order).toEqual(expected.map(f => f.salonName));
    });

    it('sort ناشناخته/تزریقی به پیش‌فرض برمی‌گردد و خطا نمی‌دهد', async () => {
      const injected = await salonOrder("rating; DROP TABLE user's--");
      expect(injected).toEqual(await salonOrder());
    });
  });
});
