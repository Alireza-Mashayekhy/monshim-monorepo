/**
 * تست رگرسیون باگ ۵۰۳ کد تخفیف:
 * `Unknown column 'PublicPageDiscount.applicable_plan_ids' in 'field list'`
 *
 * ## سناریوی واقعی production
 *
 *   ۱. جدول `public_page_discounts` از قبل وجود دارد (بدون ستون
 *      `applicable_plan_ids`).
 *   ۲. `public-page-discounts.sql` اجرا می‌شود که فقط
 *      `CREATE TABLE IF NOT EXISTS` دارد → MySQL **هیچ ستونی اضافه نمی‌کند**.
 *   ۳. اجراکنندهٔ قبلی ستون‌های متن CREATE را در `columnCache` می‌ریخت، پس
 *      فکر می‌کرد ستون هست.
 *   ۴. `public-page-discount-plan-scope.sql` (که تنها مسیر ساخت ستون است)
 *      با `skipIfColumn` رد می‌شد.
 *   ۵. API روی `PublicPageDiscount` می‌شکست → ۵۰۳.
 *
 * این تست همان حالت را بازسازی می‌کند و تأیید می‌کند که:
 *   • `extractCreatedTables` ستون‌های اعلام‌شده را درست می‌خواند (ولی واقعیت نیست)،
 *   • `probe` فقط چیزی را «موجود» می‌داند که در INFORMATION_SCHEMA هست،
 *   • فایل مهاجرت با `skipIfColumn` دیگر رد نمی‌شود،
 *   • بعد از اجرای مهاجرت، probe ستون را می‌بیند و اجرای دوباره امن است،
 *   • `findMissingDeclaredColumns` شکاف را قبل از رفع و نبودش را بعد از رفع گزارش می‌کند.
 */
import { readFileSync } from 'fs';
import { join } from 'path';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const lib = require('../../scripts/migration-lib');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { STEPS } = require('../../scripts/apply-migrations.steps');

const {
  analyzeFile,
  createSchemaProbe,
  extractColumnsFromCreateTable,
  extractCreatedTables,
  findMissingDeclaredColumns,
  mergeDeclarations,
  planSteps,
} = lib;

const SQL_DIR = join(__dirname, '..', '..', 'sql');
const read = (name: string) => readFileSync(join(SQL_DIR, name), 'utf8');

/** گام واقعی مهاجرت ستون محدودهٔ پلن — همان چیزی که runner اجرا می‌کند. */
const SCOPE_STEP = STEPS.find(
  (step: any) => step.file === 'public-page-discount-plan-scope.sql',
);
/** گام واقعی ساخت جدول کد تخفیف. */
const DISCOUNTS_STEP = STEPS.find(
  (step: any) => step.file === 'public-page-discounts.sql',
);

/**
 * دیتابیس جعلیِ حداقلی که MySQL را با دقت کافی شبیه‌سازی می‌کند:
 *   • `CREATE TABLE IF NOT EXISTS` روی جدول موجود **هیچ کاری نمی‌کند**
 *     (همان نکته‌ای که اجراکنندهٔ قبلی را فریب می‌داد)،
 *   • `ALTER TABLE ... ADD COLUMN x JSON NULL [AFTER y]` ستون را اضافه می‌کند،
 *   • `ADD COLUMN` تکراری خطای ۱۰۶۰ (همان کد بی‌خطر واقعی) می‌دهد،
 *   • `INFORMATION_SCHEMA.*` از وضعیت واقعی خوانده می‌شود.
 */
function fakeDatabase(initial: Record<string, string[]>) {
  /** @type {Map<string, string[]>} */
  const tables = new Map(
    Object.entries(initial).map(([table, columns]) => [table, [...columns]]),
  );

  const db = {
    tables,
    async query(sql: string) {
      const text = sql.replace(/\s+/g, ' ').trim();

      // قرارداد `createSchemaProbe`: آرایهٔ ردیف‌ها (نه [rows, fields]).
      if (/FROM INFORMATION_SCHEMA\.TABLES/i.test(text)) {
        return [...tables.keys()].map(t => ({ t }));
      }
      if (/FROM INFORMATION_SCHEMA\.COLUMNS/i.test(text)) {
        return [...tables.entries()].flatMap(([t, columns]) =>
          columns.map(c => ({ t, c })),
        );
      }

      // فقط CREATE TABLE IF NOT EXISTS بدون تغییر روی جدول موجود.
      const create = text.match(/^CREATE TABLE IF NOT EXISTS [`]?(\w+)[`]?/i);
      if (create) {
        const table = create[1];
        if (tables.has(table)) return [{ warningStatus: 0 }];
        tables.set(
          table,
          extractColumnsFromCreateTable(text).filter(
            (c: string) => c !== 'PRIMARY',
          ),
        );
        return [{ warningStatus: 0 }];
      }

      // `SELECT 1` / دستور انتخاب‌شده با IF(EXISTS(...)) — بی‌اثر.
      if (/^SELECT (1|'[^']*')/i.test(text)) return [{ ok: 1 }];

      const alter = text.match(
        /^ALTER TABLE [`]?(\w+)[`]? ADD COLUMN [`]?(\w+)[`]?/i,
      );
      if (alter) {
        const [, table, column] = alter;
        const columns = tables.get(table);
        if (!columns) {
          throw Object.assign(new Error(`ER_NO_SUCH_TABLE ${table}`), {
            errno: 1146,
          });
        }
        if (columns.includes(column)) {
          throw Object.assign(new Error(`ER_DUP_FIELDNAME ${column}`), {
            errno: 1060,
          });
        }
        const after = text.match(/\bAFTER [`]?(\w+)[`]?/i);
        const at = after ? columns.indexOf(after[1]) + 1 : columns.length;
        columns.splice(at > 0 ? at : columns.length, 0, column);
        return [{ warningStatus: 0 }];
      }

      // بقیهٔ دستورها (SELECT 1 و PREPARE/EXECUTE/DEALLOCATE) بی‌اثرند.
      return [{ ok: 1 }];
    },
  };

  return db;
}

/**
 * اجرای فایل مهاجرت گارددار (`SET @x = IF(EXISTS(...), 'SELECT 1', 'ALTER ...')`
 * + PREPARE/EXECUTE) روی دیتابیس جعلی — همان قراردادی که MySQL دارد:
 * اگر ستون واقعاً هست هیچ تغییری نمی‌دهد، وگرنه `ALTER ... ADD COLUMN` را
 * اجرا می‌کند.
 */
async function executeGuardedMigration(
  db: ReturnType<typeof fakeDatabase>,
  file: string,
) {
  const { statements } = analyzeFile(read(file));
  const variables = new Map<string, string>();
  const prepared = new Map<string, string>();

  /** تقسیم آرگومان‌های سطح-صفرِ یک فراخوانی. */
  const splitArgs = (input: string): string[] => {
    const parts: string[] = [];
    let depth = 0;
    let quote: string | null = null;
    let current = '';
    for (const ch of input) {
      if (quote) {
        current += ch;
        if (ch === quote) quote = null;
        continue;
      }
      if (ch === "'") {
        quote = ch;
        current += ch;
        continue;
      }
      if (ch === '(') depth++;
      if (ch === ')') depth--;
      if (ch === ',' && depth === 0) {
        parts.push(current);
        current = '';
        continue;
      }
      current += ch;
    }
    parts.push(current);
    return parts;
  };

  /** ارزیابی `EXISTS(SELECT 1 FROM INFORMATION_SCHEMA… )` روی دیتابیس جعلی. */
  const evalExists = (condition: string): boolean => {
    const match = condition.match(
      /EXISTS\s*\(\s*SELECT 1 FROM INFORMATION_SCHEMA\.(TABLES|COLUMNS)[\s\S]*?TABLE_NAME = '(\w+)'(?:[\s\S]*?COLUMN_NAME = '(\w+)')?/i,
    );
    if (!match) throw new Error('شرط EXISTS ناشناخته: ' + condition);
    const [, kind, table, column] = match;
    if (kind.toUpperCase() === 'TABLES') return db.tables.has(table);
    return (db.tables.get(table) ?? []).includes(column);
  };

  /** ارزیابی عبارت SQL محدود به IF/EXISTS/رشته (همان چیزی که فایل‌ها دارند). */
  const evalExpr = (expr: string): string => {
    const text = expr.trim();
    if (text.startsWith("'")) {
      return text.slice(1, -1).replace(/''/g, "'");
    }
    if (/^IF\s*\(/i.test(text)) {
      const args = splitArgs(
        text.slice(text.indexOf('(') + 1, text.lastIndexOf(')')),
      );
      return evalExpr(evalExists(args[0]) ? args[1] : args[2]);
    }
    throw new Error('عبارت ناشناخته: ' + text);
  };

  for (const statement of statements) {
    const text = statement.text.replace(/\s+/g, ' ').trim();

    const set = text.match(/^SET @(\w+) = ([\s\S]+)$/i);
    if (set) {
      variables.set(set[1], evalExpr(set[2]));
      continue;
    }

    const prepare = text.match(/^PREPARE (\w+) FROM @(\w+)$/i);
    if (prepare) {
      prepared.set(prepare[1], variables.get(prepare[2]) ?? 'SELECT 1');
      continue;
    }

    const execute = text.match(/^EXECUTE (\w+)$/i);
    if (execute) {
      await db.query(prepared.get(execute[1]) ?? 'SELECT 1');
    }
  }
}

/** ستون‌های واقعی جدول پس از اجرای یک فایل، با همان semantics MySQL. */
async function executeFile(db: ReturnType<typeof fakeDatabase>, file: string) {
  const { statements } = analyzeFile(read(file));
  for (const statement of statements) {
    // فقط دستورهای سطح‌بالای DDL را اجرا می‌کنیم؛ PREPARE/EXECUTE در
    // شبیه‌ساز همان اثر ALTERِ داخل رشته را دارند و در تست جدا سنجیده
    // می‌شوند (تست real-SQL). این‌جا هدف، حالت «جدول از قبل بود» است.
    if (statement.kind === 'create-table') {
      await db.query(statement.text);
    }
  }
}

describe('extractCreatedTables — خواندن ستون‌های اعلام‌شده', () => {
  it('ستون‌های public-page-discounts.sql را کامل می‌خواند', () => {
    const [table] = extractCreatedTables(read('public-page-discounts.sql'));
    expect(table.table).toBe('public_page_discounts');
    expect(table.columns).toContain('applicable_plan_ids');
    expect(table.columns).toContain('applicable_to');
    expect(table.columns).toContain('starts_at');
    // کلید/ایندکس/قید نباید ستون شمرده شوند.
    expect(table.columns).not.toContain('PRIMARY');
    expect(table.columns).not.toContain('UNIQUE');
    expect(table.columns).not.toContain('KEY');
  });

  it('ENUM با کاما و DEFAULT رشته‌ای، تقسیم ستون‌ها را نمی‌شکند', () => {
    const columns = extractColumnsFromCreateTable(`
      CREATE TABLE t (
        id CHAR(36) NOT NULL,
        status ENUM('reserved','active','expired') NOT NULL DEFAULT 'active',
        note VARCHAR(120) NOT NULL DEFAULT 'a,b',
        PRIMARY KEY (id),
        CONSTRAINT fk FOREIGN KEY (id) REFERENCES u (id)
      )
    `);
    expect(columns).toEqual(['id', 'status', 'note']);
  });

  it('جدول‌های چندگانهٔ یک فایل جدا گزارش می‌شوند', () => {
    const tables = extractCreatedTables(read('public-page-discounts.sql'));
    expect(tables.map((t: any) => t.table)).toEqual([
      'public_page_discounts',
      'discount_usages',
    ]);
  });
});

describe('probe — فقط وضعیت واقعی دیتابیس', () => {
  it('ستونِ موجود در متن CREATE ولی غایب از دیتابیس، «موجود» نیست', async () => {
    const db = fakeDatabase({
      public_page_discounts: ['id', 'code', 'applicable_to'],
    });
    const probe = await createSchemaProbe(sql => db.query(sql));

    expect(probe.hasTable('public_page_discounts')).toBe(true);
    expect(probe.hasColumn('public_page_discounts', 'applicable_to')).toBe(
      true,
    );
    expect(
      probe.hasColumn('public_page_discounts', 'applicable_plan_ids'),
    ).toBe(false);
  });

  it('refresh بعد از DDL، وضعیت را از دیتابیس می‌خواند (نه از حافظه)', async () => {
    const db = fakeDatabase({ public_page_discounts: ['id'] });
    const probe = await createSchemaProbe(sql => db.query(sql));
    expect(
      probe.hasColumn('public_page_discounts', 'applicable_plan_ids'),
    ).toBe(false);

    db.tables.get('public_page_discounts')!.push('applicable_plan_ids');
    await probe.refresh();
    expect(
      probe.hasColumn('public_page_discounts', 'applicable_plan_ids'),
    ).toBe(true);
  });
});

describe('رگرسیون: جدول قدیمی + CREATE TABLE IF NOT EXISTS → مهاجرت نباید skip شود', () => {
  /** اسکیمای واقعی جدول قدیمی: بدون applicable_plan_ids. */
  const legacySchema = () => ({
    public_page_discounts: [
      'id',
      'code',
      'percent_off',
      'is_active',
      'applicable_to',
      'max_total_uses',
      'max_uses_per_user',
      'used_count',
      'starts_at',
      'expires_at',
      'created_at',
      'updated_at',
    ],
  });

  it('گام مهاجرت با skipIfColumn روی وضعیت واقعی تصمیم می‌گیرد', async () => {
    const db = fakeDatabase(legacySchema());

    // ۱) اجرای public-page-discounts.sql — جدول موجود است، پس هیچ ستونی اضافه نمی‌شود.
    await executeFile(db, 'public-page-discounts.sql');
    const probe = await createSchemaProbe(sql => db.query(sql));
    expect(
      probe.hasColumn('public_page_discounts', 'applicable_plan_ids'),
    ).toBe(false);

    // ۲) تصمیم اجرا: فایل مهاجرت **نباید** رد شود.
    const plan = planSteps(probe, [DISCOUNTS_STEP, SCOPE_STEP].filter(Boolean));
    expect(plan.runnable.map((s: any) => s.file)).toContain(
      'public-page-discount-plan-scope.sql',
    );
    expect(plan.skipped.map((s: any) => s.file)).not.toContain(
      'public-page-discount-plan-scope.sql',
    );
  });

  it('اجرای واقعی ALTER، ستون را می‌سازد و اجرای دوباره بی‌خطر است', async () => {
    const db = fakeDatabase(legacySchema());
    await executeFile(db, 'public-page-discounts.sql');

    // همان ALTER ای که فایل guarded اجرا می‌کند (JSON NULL AFTER applicable_to).
    await db.query(
      'ALTER TABLE public_page_discounts ADD COLUMN applicable_plan_ids JSON NULL AFTER applicable_to',
    );
    const after = await createSchemaProbe(sql => db.query(sql));
    expect(
      after.hasColumn('public_page_discounts', 'applicable_plan_ids'),
    ).toBe(true);
    // ستون تازه دقیقاً کنار applicable_to است (هم‌تراز با جدول تازه‌ساخته).
    const columns = db.tables.get('public_page_discounts')!;
    expect(columns.indexOf('applicable_plan_ids')).toBe(
      columns.indexOf('applicable_to') + 1,
    );

    // ۳) اجرای دوباره: plan باید فایل را skip کند (ستون واقعاً هست).
    const plan = planSteps(after, [SCOPE_STEP]);
    expect(plan.runnable).toEqual([]);
    expect(plan.skipped[0].reason).toContain('applicable_plan_ids');
  });

  it('فایل مهاجرت guarded است: اجرای دوباره Duplicate column نمی‌دهد', () => {
    const report = analyzeFile(read('public-page-discount-plan-scope.sql'));
    // ALTER داخل رشتهٔ PREPARE انتخاب‌شده با INFORMATION_SCHEMA است.
    expect(report.guardedAlter).toBe(true);
    expect(report.requiresReplayTolerance).toBe(false);
    expect(report.destructive).toEqual([]);
  });
});

describe('مهاجرت ستون‌های جاماندهٔ جدول قدیمی (legacy-columns)', () => {
  const legacyTables = () => ({
    public_page_discounts: [
      'id',
      'code',
      'percent_off',
      'is_active',
      'created_at',
      'updated_at',
    ],
    discount_usages: ['id', 'discount_id', 'user_id', 'created_at'],
  });

  it('همهٔ ستون‌های جاماندهٔ entity را می‌سازد', async () => {
    const db = fakeDatabase(legacyTables());
    await executeGuardedMigration(
      db,
      'public-page-discounts-legacy-columns.sql',
    );

    const discounts = db.tables.get('public_page_discounts')!;
    expect(discounts).toEqual(
      expect.arrayContaining([
        'applicable_to',
        'max_total_uses',
        'max_uses_per_user',
        'used_count',
        'expires_at',
      ]),
    );
    const usages = db.tables.get('discount_usages')!;
    expect(usages).toEqual(
      expect.arrayContaining(['purpose', 'payment_id', 'discount_amount']),
    );
    // هیچ ستون موجودی حذف نشده (داده حفظ می‌شود).
    for (const column of legacyTables().public_page_discounts) {
      expect(discounts).toContain(column);
    }
  });

  it('نوع/nullable/default با تعریف entity یکی است', () => {
    const sql = read('public-page-discounts-legacy-columns.sql');
    // ستون‌های entity: PublicPageDiscount
    expect(sql).toContain(
      "applicable_to VARCHAR(20) NOT NULL DEFAULT ''PUBLIC_PAGE''",
    );
    expect(sql).toContain('max_total_uses INT UNSIGNED NULL DEFAULT NULL');
    expect(sql).toContain('max_uses_per_user INT UNSIGNED NULL DEFAULT NULL');
    expect(sql).toContain('used_count INT UNSIGNED NOT NULL DEFAULT 0');
    expect(sql).toContain('expires_at DATETIME(6) NULL DEFAULT NULL');
    // ستون‌های entity: PublicPageDiscountUsage
    expect(sql).toContain('purpose VARCHAR(20) NOT NULL');
    expect(sql).toContain('payment_id CHAR(36) NULL');
    expect(sql).toContain('discount_amount INT UNSIGNED NOT NULL');
  });

  it('اجرای دوباره هیچ تغییری نمی‌دهد (idempotent)', async () => {
    const db = fakeDatabase(legacyTables());
    await executeGuardedMigration(
      db,
      'public-page-discounts-legacy-columns.sql',
    );
    const afterFirst = JSON.parse(JSON.stringify([...db.tables]));

    await executeGuardedMigration(
      db,
      'public-page-discounts-legacy-columns.sql',
    );
    const afterSecond = JSON.parse(JSON.stringify([...db.tables]));

    expect(afterSecond).toEqual(afterFirst);
  });

  it('روی نصب تازه (جدول کامل) هیچ دستور ALTER اجرا نمی‌کند', async () => {
    const declared = extractCreatedTables(read('public-page-discounts.sql'));
    const db = fakeDatabase(
      Object.fromEntries(declared.map((t: any) => [t.table, t.columns])),
    );
    const before = JSON.parse(JSON.stringify([...db.tables]));

    await executeGuardedMigration(
      db,
      'public-page-discounts-legacy-columns.sql',
    );
    expect(JSON.parse(JSON.stringify([...db.tables]))).toEqual(before);
  });

  it('اگر جدول‌ها نباشند خطا نمی‌دهد', async () => {
    const db = fakeDatabase({ other: ['id'] });
    await expect(
      executeGuardedMigration(db, 'public-page-discounts-legacy-columns.sql'),
    ).resolves.toBeUndefined();
    expect(db.tables.has('public_page_discounts')).toBe(false);
  });
});

describe('نصب تازه و ستون ازقبل‌موجود', () => {
  it('نصب تازه: جدول در CREATE ساخته می‌شود و ستون هم هست → مهاجرت skip می‌شود', async () => {
    const db = fakeDatabase({});
    await executeFile(db, 'public-page-discounts.sql');

    const probe = await createSchemaProbe(sql => db.query(sql));
    expect(probe.hasTable('public_page_discounts')).toBe(true);
    expect(
      probe.hasColumn('public_page_discounts', 'applicable_plan_ids'),
    ).toBe(true);

    const plan = planSteps(probe, [SCOPE_STEP]);
    expect(plan.runnable).toEqual([]);
  });

  it('ستون ازقبل‌موجود: اجرای مهاجرت هیچ تغییری نمی‌دهد و اسکیما دست‌نخورده می‌ماند', async () => {
    const columns = ['id', 'code', 'applicable_to', 'applicable_plan_ids'];
    const db = fakeDatabase({ public_page_discounts: [...columns] });

    const probe = await createSchemaProbe(sql => db.query(sql));
    expect(
      probe.hasColumn('public_page_discounts', 'applicable_plan_ids'),
    ).toBe(true);

    const plan = planSteps(probe, [SCOPE_STEP]);
    expect(plan.runnable).toEqual([]);
    expect(db.tables.get('public_page_discounts')).toEqual(columns);
  });

  it('جدول موجود نیست: مهاجرت اجرا نمی‌شود (پیش‌نیاز رد می‌شود) و خطا نمی‌دهد', async () => {
    const db = fakeDatabase({ other_table: ['id'] });
    const probe = await createSchemaProbe(sql => db.query(sql));

    const plan = planSteps(probe, [SCOPE_STEP]);
    expect(plan.runnable).toEqual([]);
    expect(plan.skipped[0].reason).toContain('public_page_discounts');
  });
});

describe('apply-migrations.js — منبع تصمیم‌ها', () => {
  /*
   * قفل سطح-منبع: اجراکننده باید تصمیم‌های skip را از `createSchemaProbe`
   * بگیرد و بعد از هر فایل، وضعیت را دوباره از دیتابیس بخواند.
   *
   * چرا این تست لازم است؟ چون باگ اصلی «بدون خطا» بود: اسکریپت ستون‌ها را از
   * متن CREATE در یک Map محلی می‌ریخت و همه‌چیز سبز به‌نظر می‌رسید. هیچ
   * تست رفتاری‌ای که فقط خروجی را ببیند نمی‌گرفت که *منبع* حقیقت اشتباه است؛
   * این تست کاربرد دوبارهٔ الگوی غلط (`columnCache`) را ناممکن می‌کند.
   */
  const runnerSource = readFileSync(
    join(__dirname, '..', '..', 'scripts', 'apply-migrations.js'),
    'utf8',
  );

  it('هیچ cache ستونی از متن CREATE نمی‌سازد', () => {
    // هر نامی که این نقش را بازی کند ممنوع است (cache محلی ستون‌ها).
    expect(runnerSource).not.toMatch(/columnCache\s*=/);
    expect(runnerSource).not.toMatch(/columnCache\.set/);
  });

  it('probe را از createSchemaProbe می‌سازد و بعد از هر فایل refresh می‌کند', () => {
    expect(runnerSource).toContain('createSchemaProbe');
    expect(runnerSource).toContain('await probe.refresh()');
    // refresh باید داخل حلقهٔ اجرا هم باشد (بعد از هر فایل)، نه فقط اول/آخر.
    const loop = runnerSource.slice(
      runnerSource.indexOf('for (const step of steps)'),
      runnerSource.indexOf('// ── تأیید نهایی'),
    );
    expect(loop).toContain('await probe.refresh()');
  });

  it('شکاف واقعی اسکیما باعث exit code غیرصفر می‌شود', () => {
    expect(runnerSource).toMatch(
      /process\.exitCode =[\s\S]{0,140}preDeployFailed[\s\S]{0,80}schemaGaps/,
    );
  });
});

describe('findMissingDeclaredColumns — تأیید واقعی بعد از اجرا', () => {
  it('ستون اعلام‌شدهٔ غایب را پیدا می‌کند (حالت باگ)', async () => {
    const db = fakeDatabase({ public_page_discounts: ['id', 'code'] });
    const probe = await createSchemaProbe(sql => db.query(sql));

    const gaps = findMissingDeclaredColumns(
      extractCreatedTables(read('public-page-discounts.sql')),
      probe,
    );
    const gap = gaps.find((g: any) => g.table === 'public_page_discounts');
    expect(gap).toBeDefined();
    expect(gap.columns).toContain('applicable_plan_ids');
  });

  it('بعد از اجرای مهاجرت، شکافی نمی‌ماند', async () => {
    const declared = extractCreatedTables(read('public-page-discounts.sql'));
    const db = fakeDatabase(
      Object.fromEntries(declared.map((t: any) => [t.table, t.columns])),
    );
    const probe = await createSchemaProbe(sql => db.query(sql));

    const gaps = findMissingDeclaredColumns(
      extractCreatedTables(read('public-page-discounts.sql')),
      probe,
    );
    expect(gaps).toEqual([]);
  });

  it('mergeDeclarations ستون‌های چند اعلان از یک جدول را یکی می‌کند', () => {
    const merged = mergeDeclarations([
      [{ table: 't', columns: ['a', 'b'] }],
      [{ table: 't', columns: ['b', 'c'] }],
    ]);
    expect(merged).toEqual([{ table: 't', columns: ['a', 'b', 'c'] }]);
  });
});
