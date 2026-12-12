/**
 * تست منطق اجراکنندهٔ مهاجرت.
 *
 * این تست‌ها از **فایل‌های واقعی `sql/`** می‌خوانند، نه رشته‌های ساختگی.
 * دلیل: باگی که این ماژول را ساخت (اجرای کل فایل به‌صورت یک‌جا و رها شدن
 * بقیهٔ `ADD COLUMN`ها روی اولین `Duplicate column`) فقط با همان ساختار
 * واقعی فایل‌ها پیدا شد.
 *
 * نکته: `scripts/migration-lib.js` یک ماژول CommonJS مستقل از Nest است تا
 * بشود بدون راه‌اندازی اپ اجرایش کرد؛ این تست فقط آن را require می‌کند.
 */
import { readFileSync } from 'fs';
import { join } from 'path';
import { DataSource } from 'typeorm';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const lib = require('../../scripts/migration-lib');

const {
  splitStatements,
  stripComments,
  analyzeFile,
  planSteps,
  runFile,
  summarizeCheck,
  isBenignError,
} = lib;

const SQL_DIR = join(__dirname, '..', '..', 'sql');
const read = (name: string) => readFileSync(join(SQL_DIR, name), 'utf8');

/** شبیه‌ساز خطای MySQL با errno مشخص. */
function mysqlError(errno: number, code: string) {
  return Object.assign(new Error(`${code}: simulated`), { errno, code });
}

describe('splitStatements — تقسیم فایل‌های واقعی', () => {
  it('فایل چنددستوری را به تعداد درست می‌شکند', () => {
    const statements = splitStatements(read('booking-manual-columns.sql'));
    // فایل ۶ دستور ALTER دارد (یکی‌شان دو ستون در یک ALTER اضافه می‌کند).
    expect(statements.length).toBe(6);
    expect(statements.every((s: any) => s.kind === 'alter-table')).toBe(true);
  });

  it('نقطه‌ویرگول و «--» داخل رشتهٔ فارسی، دستور را نمی‌شکند', () => {
    const statements = splitStatements(read('public-page-subscription.sql'));
    const insert = statements.find((s: any) => s.kind === 'insert');
    expect(insert).toBeDefined();
    // چهار پلن = چهار تایی () ، و همه در یک دستور INSERT
    expect(insert.text).toContain('public_page_trial');
    expect(insert.text).toContain('public_page_legacy');
    expect(insert.text).not.toMatch(/^\s*$/);
  });

  it('PREPARE/EXECUTE/DEALLOCATE به‌عنوان دستورهای جدا شناخته می‌شوند', () => {
    const statements = splitStatements(read('user-subscription-reserved.sql'));
    const kinds = statements.map((s: any) => s.kind);
    expect(kinds).toContain('set');
    expect(kinds).toContain('prepare');
    expect(kinds).toContain('execute');
    expect(kinds).toContain('deallocate');
  });

  it('بک‌تیک‌ها را دست‌نخورده نگه می‌دارد', () => {
    const statements = splitStatements(read('public-page-subscription.sql'));
    const insert = statements.find((s: any) => s.kind === 'insert');
    expect(insert.text).toContain('`durationDays`');
    expect(insert.text).toContain('`isActive`');
    expect(insert.text).toContain('`sortOrder`');
  });

  it('هیچ فایل واقعی به دستور خالی تقسیم نمی‌شود', () => {
    const files = [
      'barber-visibility.sql',
      'public-page.sql',
      'club-customers.sql',
      'club-automatic-sms.sql',
      'public-page-discounts.sql',
      'blog.sql',
    ];
    for (const file of files) {
      const statements = splitStatements(read(file));
      expect(statements.length).toBeGreaterThan(0);
      expect(statements.every((s: any) => s.text.trim().length > 0)).toBe(true);
    }
  });
});

describe('analyzeFile — دسته‌بندی واقعی فایل‌ها', () => {
  it('فایل‌های فقط-CREATE نیازی به تحمل تکرار ندارند', () => {
    for (const file of [
      'blog.sql',
      'club-sms-campaigns.sql',
      'sms-usage-ledger.sql',
    ]) {
      const report = analyzeFile(read(file));
      expect(report.requiresReplayTolerance).toBe(false);
      expect(report.destructive).toEqual([]);
    }
  });

  /*
   * مهاجرت ستون `applicable_plan_ids` حالا گارد دارد: `ALTER` داخل رشتهٔ
   * `PREPARE` انتخاب‌شده با `INFORMATION_SCHEMA` است. دلیلش باگ production
   * بود — اجرای دوباره نباید خطا بدهد، حتی اگر ستون از قبل واقعاً باشد.
   */
  it('مهاجرت محدودهٔ پلن کد تخفیف guarded و غیرمخرب است', () => {
    const report = analyzeFile(read('public-page-discount-plan-scope.sql'));
    expect(report.guardedAlter).toBe(true);
    expect(report.needsSession).toBe(true);
    expect(report.requiresReplayTolerance).toBe(false);
    expect(report.destructive).toEqual([]);
    // سه شرط باید صریح باشند: جدول هست؟ ستون هست؟ ستون anchor هست؟
    const sql = read('public-page-discount-plan-scope.sql');
    expect(sql.match(/INFORMATION_SCHEMA\.COLUMNS/g)).toHaveLength(2);
    expect(sql).toMatch(/ADD COLUMN applicable_plan_ids JSON NULL/);
    // فقط کد اجرایی سنجیده می‌شود، نه متن توضیحات فارسی.
    const code = stripComments(sql);
    expect(code).not.toMatch(/DROP|TRUNCATE|DELETE\s+FROM/i);
  });

  it('فایل‌های ALTER ساده به تحمل تکرار نیاز دارند', () => {
    const report = analyzeFile(read('slot-interval-minutes.sql'));
    expect(report.requiresReplayTolerance).toBe(true);
  });

  it('ALTER داخل گارد وجودی، «تکرارپذیر» شناخته می‌شود', () => {
    const report = analyzeFile(
      read('public-page-discount-starts-at-migration.sql'),
    );
    expect(report.guardedAlter).toBe(true);
    expect(report.needsSession).toBe(true);
  });

  it('hardening از RENAME COLUMN استفاده می‌کند تا نوع/پیش‌فرض ستون حفظ شود', () => {
    const sql = read('club-schema-hardening.sql');
    expect(sql).toContain(
      'ALTER TABLE customer_groups RENAME COLUMN `isDefault` TO `is_default`',
    );
    expect(sql).toContain(
      'ALTER TABLE club_sms_campaigns RENAME COLUMN `messageIds` TO `message_ids`',
    );
    expect(splitStatements(sql)).toHaveLength(16);
  });

  it('فایل DROP COLUMN به‌عنوان مخرب علامت می‌خورد', () => {
    const report = analyzeFile(read('club-customers-full-name.sql'));
    expect(report.destructive).toContain('DROP COLUMN');
  });

  it('DROP COLUMN داخل کامنت، فایل را «مخرب» نمی‌کند', () => {
    /*
     * club-customers.sql در توضیحاتش می‌نویسد که فایل *دیگری*
     * (`club-customers-full-name.sql`) عمل `DROP COLUMN firstName` را انجام
     * می‌دهد. بازبینِ نسخهٔ اول همین متن را دید و هشدار اشتباه داد — در حالی
     * که این فایل هیچ DROP واقعی ندارد. این تست جلوی برگشت آن را می‌گیرد.
     */
    const report = analyzeFile(read('club-customers.sql'));
    expect(report.destructive).toEqual([]);
    expect(read('club-customers.sql')).toContain('DROP COLUMN'); // کامنت هست
  });

  it('فایل‌های سالم هیچ نشانهٔ مخربی ندارند', () => {
    const safe = [
      'public-page-discounts.sql',
      'barber-visibility.sql',
      'blog.sql',
      'sms-usage-ledger.sql',
      'club-sms-campaigns.sql',
    ];
    for (const file of safe) {
      expect(analyzeFile(read(file)).destructive).toEqual([]);
    }
  });
});

describe('planSteps — تصمیم قبل از اجرا', () => {
  const steps = [
    { base: true, tables: ['user', 'bookings'] },
    { file: 'a.sql', requires: [] },
    { file: 'b.sql', requires: ['club_customers'] },
    { file: 'c.sql', requires: [], skipIfColumn: { table: 'x', column: 'y' } },
  ];

  it('جدول پایهٔ نبود → هیچ فایلی اجرا نمی‌شود و علتش گزارش می‌شود', () => {
    const plan = planSteps(
      { hasTable: () => false, hasColumn: () => false },
      steps,
    );
    expect(plan.blockedBase.sort()).toEqual(['bookings', 'user']);
  });

  it('جدول‌های پایه موجودند → فایل‌های بی‌پیش‌نیاز اجرا می‌شوند', () => {
    const plan = planSteps(
      {
        hasTable: (t: string) => ['user', 'bookings'].includes(t),
        hasColumn: () => false,
      },
      steps,
    );
    expect(plan.blockedBase).toEqual([]);
    expect(plan.runnable.map((s: any) => s.file)).toEqual(['a.sql', 'c.sql']);
  });

  it('پیش‌نیاز نبود → فایل رد می‌شود (نه اینکه خطا بدهد)', () => {
    const plan = planSteps(
      {
        hasTable: (t: string) => ['user', 'bookings'].includes(t),
        hasColumn: () => false,
      },
      steps,
    );
    const skippedB = plan.skipped.find((s: any) => s.file === 'b.sql');
    expect(skippedB).toBeDefined();
    expect(skippedB.reason).toContain('club_customers');
  });

  it('requireColumn نبود → فایل رد می‌شود (مهاجرت لازم نیست)', () => {
    /*
     * برای فایل مهاجرت `firstName/lastName → fullName` که در پایان ستون‌های
     * قدیمی را حذف می‌کند: اگر ستون قدیمی نباشد، اجرا خطای DROP می‌دهد (یا
     * بی‌دلیل DDL می‌زند). تنها شرط درست، وجود ستون قدیمی است.
     */
    const stepsWithReq = [
      { base: true, tables: [] },
      {
        file: 'migrate.sql',
        requires: [],
        requireColumn: { table: 't', column: 'firstName' },
      },
    ];
    const without = planSteps(
      { hasTable: () => true, hasColumn: () => false },
      stepsWithReq,
    );
    expect(without.runnable).toEqual([]);
    expect(without.skipped[0].reason).toContain('firstName');
    expect(without.skipped[0].reason).toContain('لازم نیست');

    const withOld = planSteps(
      { hasTable: () => true, hasColumn: () => true },
      stepsWithReq,
    );
    expect(withOld.runnable.map((s: any) => s.file)).toEqual(['migrate.sql']);
  });

  it('ستون از قبل هست → فایل رد می‌شود و دلیلش می‌گوید چرا', () => {
    const plan = planSteps(
      { hasTable: () => true, hasColumn: () => true },
      steps,
    );
    const skippedC = plan.skipped.find((s: any) => s.file === 'c.sql');
    expect(skippedC.reason).toContain('x.y');
  });
});

describe('runFile — قلب منطق: تحمل خطای «قبلاً انجام شده»', () => {
  const sql = `ALTER TABLE t ADD COLUMN a INT;
ALTER TABLE t ADD COLUMN b INT;
ALTER TABLE t ADD COLUMN c INT;`;

  it('وقتی هیچ ستونی نیست، هر سه دستور اجرا می‌شوند', async () => {
    const executed: string[] = [];
    const result = await runFile(sql, async s => {
      executed.push(s);
    });
    expect(result.applied).toBe(3);
    expect(result.alreadyDone).toBe(0);
    expect(result.errors).toEqual([]);
  });

  it('ستون موجود → آن دستور رد می‌شود و بقیه ادامه می‌یابند', async () => {
    const executed: string[] = [];
    const result = await runFile(sql, async s => {
      if (s.includes('ADD COLUMN b'))
        throw mysqlError(1060, 'ER_DUP_FIELDNAME');
      executed.push(s);
    });

    // ⚠️ این همان باگ نسخهٔ اول بود: اگر کل فایل یک‌جا اجرا می‌شد، پس از
    // خطای b، ستون c هرگز ساخته نمی‌شد. اینجا c باید اجرا شود.
    expect(executed.length).toBe(2);
    expect(executed[1]).toContain('ADD COLUMN c');
    expect(result.applied).toBe(2);
    expect(result.alreadyDone).toBe(1);
    expect(result.errors).toEqual([]);
  });

  it('خطای واقعی (نه تکرار) اجرا را متوقف می‌کند و گزارش می‌دهد', async () => {
    const result = await runFile(sql, async s => {
      if (s.includes('ADD COLUMN a'))
        throw mysqlError(1146, 'ER_NO_SUCH_TABLE');
    });
    expect(result.applied).toBe(0);
    expect(result.errors.length).toBe(1);
    expect(result.errors[0].error.errno).toBe(1146);
    // پس از خطای واقعی، b و c اجرا نمی‌شوند
    expect(result.perStatement.length).toBe(1);
  });

  it('dry-run هیچ دستوری اجرا نمی‌کند', async () => {
    let called = 0;
    const result = await runFile(
      sql,
      async () => {
        called++;
      },
      { dryRun: true },
    );
    expect(called).toBe(0);
    expect(result.applied).toBe(0);
    expect(result.perStatement.every((s: any) => s.status === 'dry-run')).toBe(
      true,
    );
  });

  it('روی فایل واقعی با ستون‌های تکراری، همهٔ دستورها پردازش می‌شوند', async () => {
    // دیتابیسی که سه ستون اولش از قبل هست
    const existing = new Set([
      'send_deposit_link',
      'send_sms_reminder',
      'reminder_hours',
    ]);
    const executed: string[] = [];
    const result = await runFile(
      read('booking-manual-columns.sql'),
      async s => {
        const match = s.match(/ADD COLUMN\s+`?(\w+)`?/i);
        if (match && existing.has(match[1]))
          throw mysqlError(1060, 'ER_DUP_FIELDNAME');
        executed.push(match ? match[1] : s);
      },
    );

    expect(result.errors).toEqual([]);
    expect(result.alreadyDone).toBe(3);
    // سه ستون باقی‌مانده باید اجرا شوند
    expect(executed).toEqual([
      'reminder_sent_at',
      'deposit_token',
      'deposit_paid_at',
    ]);
  });
});

describe('isBenignError', () => {
  it('کدهای «قبلاً انجام شده» بی‌خطرند', () => {
    for (const errno of [1050, 1060, 1061, 1062, 1091, 1826]) {
      expect(isBenignError(mysqlError(errno, 'x'))).toBe(true);
    }
  });

  it('کدهای واقعی خطا بی‌خطر نیستند', () => {
    for (const errno of [1146, 1054, 1045, 1265, 1064]) {
      expect(isBenignError(mysqlError(errno, 'x'))).toBe(false);
    }
  });

  it('شیء خالی/undefined باعث کرش نمی‌شود', () => {
    expect(isBenignError(undefined)).toBe(false);
    expect(isBenignError({})).toBe(false);
  });
});

describe('summarizeCheck — تفکیک مشکل واقعی از طبیعی', () => {
  it('همه OK → سبز', () => {
    const result = summarizeCheck([
      { requirement: 'a', status: 'OK' },
      { requirement: 'b', status: 'OK' },
    ]);
    expect(result.ok).toBe(true);
    expect(result.problems).toEqual([]);
  });

  it('ستون الزامیِ MISSING → مشکل واقعی', () => {
    const result = summarizeCheck([
      { requirement: 'barber_profile.slug', status: 'MISSING' },
    ]);
    expect(result.ok).toBe(false);
    expect(result.problems.map((m: any) => m.requirement)).toEqual([
      'barber_profile.slug',
    ]);
  });

  it('ستونی که گارد بوت می‌سازد، MISSING بودنش مشکل نیست', () => {
    /*
     * این ستون‌ها را `BarberService.onModuleInit` و `SettingsService.onModuleInit`
     * می‌سازند، نه فایل‌های `sql/`. اگر اسکریپت آن‌ها را «مشکل» گزارش کند،
     * اپراتور دنبال چیزی می‌گردد که هرگز با `sql/` درست نمی‌شود.
     */
    const result = summarizeCheck([
      { requirement: 'barber_profile.pending_changes', status: 'MISSING' },
      { requirement: 'site_settings.commission_mode', status: 'MISSING' },
    ]);
    expect(result.ok).toBe(true);
    expect(result.discovered.length).toBe(2);
  });

  it('SQL و خلاصه‌ساز روی قرارداد status ستون‌های قدیمی هم‌نظرند', () => {
    const checkSql = read('PRE-DEPLOY-CHECK.sql');
    expect(
      checkSql.match(/IF\(COUNT\(\*\) = 0, 'OK', 'LEGACY'\)/g),
    ).toHaveLength(2);

    const result = summarizeCheck([
      {
        requirement: 'customer_groups.isDefault (ستون قدیمی)',
        status: 'LEGACY',
      },
    ]);
    expect(result.ok).toBe(false);
    expect(result.problems[0].reason).toContain('rename');
  });

  it('ستون قدیمی camelCase که نیست (`OK` از SQL) → سالم', () => {
    const result = summarizeCheck([
      {
        requirement: 'club_sms_campaigns.messageIds (ستون قدیمی)',
        status: 'OK',
      },
    ]);
    expect(result.ok).toBe(true);
  });

  it('نتیجهٔ خالی از PRE-DEPLOY-CHECK را fail-closed می‌کند', () => {
    const result = summarizeCheck([]);
    expect(result.ok).toBe(false);
    expect(result.problems[0].status).toBe('NO_ROWS');
  });
});

describe('پوشش کامل فایل‌های sql/', () => {
  it('هر فایل sql/ یا در ترتیب اجراست یا عمداً کنار گذاشته شده', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { readdirSync } = require('fs');
    const all = readdirSync(SQL_DIR)
      .filter((f: string) => f.endsWith('.sql'))
      .sort();

    // PRE-DEPLOY-CHECK فایل بررسی است، نه مهاجرت.
    const migrations = all.filter((f: string) => f !== 'PRE-DEPLOY-CHECK.sql');

    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { STEPS } = require('../../scripts/apply-migrations.steps');
    const ordered = STEPS.filter((s: any) => s.file).map((s: any) => s.file);

    const notCovered = migrations.filter((f: string) => !ordered.includes(f));
    // تک‌تک باید در فهرست باشند — جلوی جاافتادن فایل جدید در آینده را می‌گیرد
    expect(notCovered).toEqual([]);

    // و هیچ فایل ناموجودی در فهرست نباشد
    const ghosts = ordered.filter((f: string) => !migrations.includes(f));
    expect(ghosts).toEqual([]);

    // هیچ فایلی دوبار در ترتیب نباشد
    expect(ordered.length).toBe(new Set(ordered).size);

    // ترتیب وابستگی ستون‌های UPDATE روی جدول bookings:
    //   booking-manual-columns (deposit_paid_at) → public-page (online_paid_at) → deposit-link-and-slot-holds (holds_slot)
    const idxManual = ordered.indexOf('booking-manual-columns.sql');
    const idxPublicPage = ordered.indexOf('public-page.sql');
    const idxDepositHolds = ordered.indexOf('deposit-link-and-slot-holds.sql');
    expect(idxManual).toBeLessThan(idxPublicPage);
    expect(idxPublicPage).toBeLessThan(idxDepositHolds);
  });

  it('ستون‌های ارجاع‌شده در UPDATE فایل‌های sql با متادیتای واقعی TypeORM هم‌خوانی دارند', async () => {
    const ds = new DataSource({
      type: 'mysql',
      database: 'test',
      entities: [join(__dirname, '..', '**', '*.entity.ts')],
    });
    await (ds as any).buildMetadatas();

    const colsOf = (tableName: string) =>
      new Set(
        ds.entityMetadatas
          .find(m => m.tableName === tableName)
          ?.columns.map(c => c.databaseName) ?? [],
      );

    // ۱) barber-profile-updated-at.sql: ستون تاریخ ساخت در BarberProfile نامش `createdAt` است، نه `created_at`
    const barberCols = colsOf('barber_profile');
    expect(barberCols.has('createdAt')).toBe(true);
    expect(barberCols.has('created_at')).toBe(false);
    expect(barberCols.has('updated_at')).toBe(true);

    const barberUpdatedSql = splitStatements(
      read('barber-profile-updated-at.sql'),
    );
    const barberBackfill = barberUpdatedSql.find(
      (s: any) => s.kind === 'update',
    );
    expect(barberBackfill).toBeDefined();
    expect(barberBackfill.text).toContain('`createdAt`');
    expect(barberBackfill.text).not.toMatch(/\bcreated_at\b/i);

    // ادامهٔ اجرای نیمه‌کاره: اگر ADD COLUMN updated_at قبلاً اعمال شده باشد،
    // هم UPDATE و هم MODIFY COLUMN باید در اجرای بعدی اجرا شوند.
    const executedAfterDup: string[] = [];
    const replayResult = await runFile(
      read('barber-profile-updated-at.sql'),
      async (s: string) => {
        if (/ADD\s+COLUMN\s+updated_at/i.test(s)) {
          throw mysqlError(1060, 'ER_DUP_FIELDNAME');
        }
        executedAfterDup.push(s);
      },
    );
    expect(replayResult.errors).toEqual([]);
    expect(replayResult.alreadyDone).toBe(1);
    expect(replayResult.applied).toBe(2);
    expect(executedAfterDup[0]).toMatch(/^UPDATE\s+barber_profile/i);
    expect(executedAfterDup[1]).toMatch(
      /^ALTER\s+TABLE\s+barber_profile\s+MODIFY\s+COLUMN\s+updated_at/i,
    );

    // ۲) public-page.sql: در جدول payments نام ستون‌ها `purposeId` و `paidAt` است، نه `purpose_id`/`paid_at`
    const paymentCols = colsOf('payments');
    expect(paymentCols.has('purposeId')).toBe(true);
    expect(paymentCols.has('paidAt')).toBe(true);
    expect(paymentCols.has('purpose_id')).toBe(false);
    expect(paymentCols.has('paid_at')).toBe(false);

    const publicPageSql = splitStatements(read('public-page.sql'));
    const bookingPaidBackfill = publicPageSql.find(
      (s: any) => s.kind === 'update',
    );
    expect(bookingPaidBackfill).toBeDefined();
    expect(bookingPaidBackfill.text).toContain('p.`purposeId`');
    expect(bookingPaidBackfill.text).toContain('p.`paidAt`');
    expect(bookingPaidBackfill.text).not.toMatch(/\bp\.purpose_id\b/i);
    expect(bookingPaidBackfill.text).not.toMatch(/\bp\.paid_at\b/i);
  });
});
