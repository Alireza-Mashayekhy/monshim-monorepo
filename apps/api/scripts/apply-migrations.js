#!/usr/bin/env node
/**
 * اجراکنندهٔ idempotent فایل‌های `sql/` — به ترتیب وابستگی واقعی.
 *
 * ## چه مشکلی را حل می‌کند
 *
 * ۲۳ فایل در `apps/api/sql/` هست؛ ۱۵ تای‌شان `ALTER TABLE ... ADD COLUMN`
 * ساده‌اند و اجرای دوباره‌شان `Duplicate column` می‌دهد. ترتیب هم مهم است
 * (`club-automatic-sms.sql` کلید خارجی به `club_customers` دارد، پس
 * `club-customers.sql` باید اول اجرا شود). اجرای دستیِ ۲۳ فایل با ترتیب درست
 * و تشخیص «کدام یکی قبلاً اجرا شده» هم خطاپذیر است و هم خسته‌کننده.
 *
 * ## چه می‌کند
 *
 *   ۱. **قبل از هر چیز** تأیید می‌کند که جدول‌های پایه موجودند؛ اگر نه،
 *      **هیچ فایلی** اجرا نمی‌کند و با پیام روشن خارج می‌شود.
 *   ۲. هر فایل را به ترتیب صحیح اجرا می‌کند (نه حروف الفبا).
 *   ۳. دستورها را **یکی‌یکی** اجرا می‌کند: خطای «قبلاً انجام شده» را رد
 *      می‌کند و بقیهٔ دستورها ادامه می‌یابند. (اجرای کل فایل به‌صورت یک‌جا
 *      باعث می‌شد MySQL روی اولین `Duplicate column` بقیهٔ `ADD COLUMN`ها را
 *      رها کند — اسکیما نیمه‌کاره و گزارش سبز.)
 *   ۴. خطای واقعی را صریح گزارش می‌کند و با کد خروج غیرصفر خارج می‌شود.
 *   ۵. در پایان `PRE-DEPLOY-CHECK.sql` را اجرا می‌کند؛ `MISSING` واقعی،
 *      ستون `LEGACY` یا اجرای ناموفق/بی‌نتیجهٔ check هم exit code غیرصفر دارد.
 *
 * ## استفاده
 *
 *   # دیدن اینکه چه چیزی اجرا می‌شود — بدون تغییر هیچ چیز
 *   node scripts/apply-migrations.js --dry-run
 *
 *   # اجرای واقعی (جدول‌های پایه باید موجود باشند)
 *   node scripts/apply-migrations.js
 *
 *   # فقط یک فایل و بعدش (مثلاً بعد از خطای شبکه)
 *   node scripts/apply-migrations.js --from club-customers.sql
 *
 *   # اطمینان از اینکه مهاجرت روی دیتابیس production اجرا می‌شود
 *   node scripts/apply-migrations.js --expect-database monshim
 *
 *   # ادامه‌دادن با وجود خطا (خطرناک — فقط اگر مطمئنید)
 *   node scripts/apply-migrations.js --force
 *
 * ## پیکربندی
 *
 * همان متغیرهای محیطی اپ، از `apps/api/.env` یا محیط پروسه:
 *   DATABASE_HOST, DATABASE_PORT, DATABASE_USERNAME, DATABASE_PASSWORD,
 *   DATABASE_NAME
 *
 * ## چه کاری **نمی‌کند
 *
 *  • بکاپ نمی‌گیرد. **قبل از اجرا بکاپ بگیرید.**
 *  • جدول‌های پایه را نمی‌سازد (آن‌ها از نصب اولیه می‌آیند). برای نصب تازه
 *    سرویس را در محیط غیر-production یک‌بار بالا بیاورید تا `synchronize`
 *    آن‌ها را بسازد.
 *  • هیچ `DROP`/`RENAME`ای خارج از فایل‌های `sql/` نمی‌زند.
 */

'use strict';

const fs = require('fs');
const path = require('path');

const { STEPS } = require('./apply-migrations.steps');
const {
  analyzeFile,
  createSchemaProbe,
  extractCreatedTables,
  findMissingDeclaredColumns,
  mergeDeclarations,
  planSteps,
  runFile,
  summarizeCheck,
} = require('./migration-lib');

const SQL_DIR = path.join(__dirname, '..', 'sql');

/* ─────────────────────────── رنگ‌ها ─────────────────────────── */

const tty = process.stdout.isTTY && !process.env.NO_COLOR;
const C = {
  reset: '\x1b[0m', dim: '\x1b[2m', bold: '\x1b[1m', red: '\x1b[31m',
  green: '\x1b[32m', yellow: '\x1b[33m', blue: '\x1b[34m', cyan: '\x1b[36m',
};
const paint = (c, t) => (tty ? `${C[c]}${t}${C.reset}` : t);

const log = m => process.stdout.write(m + '\n');
const ok = m => log(`  ${paint('green', '✔')} ${m}`);
const info = m => log(`  ${paint('dim', '·')} ${paint('dim', m)}`);
const warn = m => log(`  ${paint('yellow', '!')} ${m}`);
const bad = m => log(`  ${paint('red', '✖')} ${m}`);

/* ─────────────────────────── main ─────────────────────────── */

async function main() {
  const argv = process.argv.slice(2);
  const flags = {
    dryRun: argv.includes('--dry-run'),
    force: argv.includes('--force'),
    status: argv.includes('--status'),
    from: (() => {
      const i = argv.indexOf('--from');
      return i !== -1 ? argv[i + 1] : null;
    })(),
    expectedDatabase: (() => {
      const i = argv.indexOf('--expect-database');
      return i === -1 ? null : (argv[i + 1] ?? '');
    })(),
  };

  // .env از apps/api (همان جایی که سرویس می‌خواند)، سپس از cwd.
  // `quiet: true` تا dotenv v17 پیام تبلیغاتی خودش را چاپ نکند.
  const dotenv = require('dotenv');
  const apiDir = path.join(__dirname, '..');
  const quiet = { quiet: true };
  dotenv.config({ path: path.join(apiDir, '.env'), ...quiet });
  dotenv.config({ path: path.join(process.cwd(), '.env'), ...quiet });

  const cfg = {
    host: process.env.DATABASE_HOST,
    port: Number(process.env.DATABASE_PORT || 3306),
    user: process.env.DATABASE_USERNAME,
    password: process.env.DATABASE_PASSWORD ?? '',
    database: process.env.DATABASE_NAME,
  };

  log('');
  log(paint('bold', '════════════════════════════════════════════════════════════'));
  log(paint('bold', '  اجرای فایل‌های SQL مونشیم'));
  log(paint('bold', '════════════════════════════════════════════════════════════'));

  // ── پیکربندی
  if (!cfg.host || !cfg.user || !cfg.database) {
    log('');
    bad('پیکربندی دیتابیس ناقص است:');
    for (const k of ['DATABASE_HOST', 'DATABASE_PORT', 'DATABASE_USERNAME',
      'DATABASE_PASSWORD', 'DATABASE_NAME']) {
      const set = process.env[k] !== undefined && process.env[k] !== '';
      log(`     ${set ? paint('green', '✔') : paint('red', '✖')} ${k}`);
    }
    log(`\n  ${paint('dim', 'منبع: apps/api/.env یا متغیرهای محیط پروسه')}\n`);
    process.exit(2);
  }

  if (flags.expectedDatabase !== null && !flags.expectedDatabase) {
    log('');
    bad('برای --expect-database باید نام دیتابیس را هم وارد کنید.');
    process.exit(2);
  }
  if (flags.expectedDatabase && flags.expectedDatabase !== cfg.database) {
    log('');
    bad(
      `دیتابیس تنظیم‌شده «${cfg.database}» با دیتابیس مورد انتظار ` +
        `«${flags.expectedDatabase}» یکی نیست؛ هیچ تغییری اعمال نشد.`,
    );
    log(`  ${paint('dim', 'DATABASE_NAME را بررسی کنید و بعد دوباره اجرا کنید.')}\n`);
    process.exit(2);
  }

  log('');
  log(`  میزبان  : ${cfg.user}@${cfg.host}:${cfg.port}`);
  log(`  دیتابیس : ${paint('bold', cfg.database)}`);
  log(`  حالت    : ${flags.dryRun
    ? paint('yellow', 'dry-run — هیچ تغییری اعمال نمی‌شود')
    : paint('green', 'اجرای واقعی')}`);
  if (flags.from) log(`  شروع از : ${flags.from}`);

  // ── اتصال
  let mysql;
  try {
    mysql = require('mysql2/promise');
  } catch {
    bad('پکیج mysql2 پیدا نشد. `pnpm install` را از ریشهٔ مخزن اجرا کنید.');
    process.exit(2);
  }

  let conn;
  try {
    conn = await mysql.createConnection({
      host: cfg.host, port: cfg.port, user: cfg.user,
      password: cfg.password, database: cfg.database,
      connectTimeout: 15000,
      // هر دستور جدا فرستاده می‌شود (runFile)، پس نیازی به multipleStatements
      // نیست. برای PREPARE/EXECUTE همان نشست کافی است.
    });
  } catch (error) {
    log('');
    bad(`اتصال به دیتابیس شکست خورد: ${error.message}`);
    log(`  ${paint('dim', 'MySQL بالا است؟ پورت/فایروال؟ اعتبارنامه در .env؟')}\n`);
    process.exit(2);
  }

  const hints = [];

  try {
    const [[versionRow]] = await conn.query('SELECT VERSION() AS v');
    ok(`متصل شد — MySQL ${versionRow.v}`);
    const major = parseInt(String(versionRow.v).split('.')[0], 10);
    if (major < 8) {
      warn(`MySQL ${versionRow.v} قدیمی است؛ ستون‌های JSON ممکن است ایراد بدهند.`);
      hints.push('MySQL 8.0+ توصیه می‌شود.');
    }

    // ── وضعیت فعلی
    /*
     * ⚠️ تصمیم‌های skip (`skipIfColumn` / `requireColumn` / `requires`) فقط
     * بر اساس **وضعیت واقعی INFORMATION_SCHEMA** گرفته می‌شوند.
     *
     * نسخهٔ قبلی یک `columnCache` داشت که بعد از هر فایل، ستون‌های متن
     * `CREATE TABLE` را در آن می‌نوشت. روی جدولی که از قبل وجود دارد،
     * `CREATE TABLE IF NOT EXISTS` هیچ ستونی اضافه نمی‌کند — پس cache
     * «ستون‌هایی که واقعاً نیستند» را موجود فرض می‌کرد و
     * `public-page-discount-plan-scope.sql` رد می‌شد. نتیجه در production:
     *
     *   QueryFailedError: Unknown column 'PublicPageDiscount.applicable_plan_ids'
     *
     * حالا بعد از تغییرات هر فایل، `probe.refresh()` وضعیت را دوباره از
     * دیتابیس می‌خواند؛ متن SQL فقط برای «تأیید» استفاده می‌شود، نه واقعیت.
     */
    const probe = await createSchemaProbe(async sql => {
      const [rows] = await conn.query(sql);
      return Array.isArray(rows) ? rows : [];
    });
    log('');
    info(`${probe.tables().length} جدول در دیتابیس وجود دارد.`);

    // ── جدول‌های پایه
    let steps = STEPS;
    if (flags.from) {
      const idx = steps.findIndex(s => s.file === flags.from);
      if (idx === -1) {
        log('');
        bad(`فایل «${flags.from}» در فهرست ترتیب نیست.`);
        log('');
        process.exit(2);
      }
      steps = steps.slice(idx);
    }

    /*
     * ⚠️ پیش‌نیازها **داخل حلقه** سنجیده می‌شوند، نه یک‌جا قبل از آن.
     * دلیل واقعی: `club-customers.sql` خودش جدول `club_customers` را می‌سازد و
     * سه فایل بعدی به آن نیاز دارند. اگر همه را از قبل بسنجیم، آن سه فایل
     * «پیش‌نیاز نیست» تشخیص داده و رد می‌شوند — در حالی که با ترتیب درست
     * کاملاً قابل اجرا هستند. این ایراد در آزمون end-to-end پیدا شد.
     */
    const basePlan = planSteps(probe, STEPS.filter(s => s.base));

    if (basePlan.blockedBase.length) {
      log('');
      bad('جدول‌های پایه موجود نیستند — هیچ فایلی اجرا نشد:');
      for (const t of basePlan.blockedBase) log(`     ${paint('red', '✖')} ${t}`);
      log('');
      log('  این جدول‌ها از هیچ فایل `sql/` ساخته نمی‌شوند و باید از نصب اولیه');
      log('  موجود باشند. برای نصب تازه، سرویس را در محیط غیر-production');
      log(`  یک‌بار بالا بیاورید (${paint('cyan', 'NODE_ENV=development')}) تا synchronize`);
      log('  آن‌ها را بسازد، بعد این اسکریپت را اجرا کنید.');
      log('');
      process.exit(3);
    }

    // ── --status: فقط گزارش وضعیت، بدون اجرای هیچ فایلی
    if (flags.status) {
      log('');
      log(paint('bold', '── وضعیت فایل‌ها (بدون اجرا) ──'));
      const hasTable = tb => probe.hasTable(tb);
      for (const step of steps) {
        if (!step.file) continue;
        const missingReq = (step.requires || []).filter(tb => !hasTable(tb));
        if (missingReq.length) {
          info(`${step.file} — پیش‌نیاز نیست: ${missingReq.join('، ')}`);
          continue;
        }
        if (step.skipIfColumn &&
            probe.hasColumn(step.skipIfColumn.table, step.skipIfColumn.column)) {
          ok(`${step.file} — قبلاً اعمال شده`);
          continue;
        }
        if (step.requireColumn &&
            !probe.hasColumn(step.requireColumn.table, step.requireColumn.column)) {
          ok(`${step.file} — لازم نیست (ستون قدیمی نیست)`);
          continue;
        }
        warn(`${step.file} — احتمالاً اجرا نشده`);
      }
      log('');
      process.exitCode = 0;
      return;
    }

    log('');
    log(paint('bold', '── اجرا ──'));

    let totalApplied = 0;
    let totalAlready = 0;
    const failures = [];
    let preDeployFailed = false;
    /** جدول‌هایی که در همین اجرا **واقعاً** ساخته شدند (برای گزارش). */
    const createdNow = new Set();
    // ستون‌های «اعلام‌شده ولی ناموجود» — در پایان باعث exit code غیرصفر می‌شوند.
    const schemaGaps = new Set();
    /** اعلان‌های CREATE TABLE فایل‌هایی که واقعاً اجرا شدند. */
    const executedDeclarations = [];
    // تصمیم‌های پیش‌نیاز/skip همیشه از probe زندهٔ دیتابیس می‌آیند.
    const hasTable = tb => probe.hasTable(tb);

    /*
     * ستون/جدول‌هایی که `PRE-DEPLOY-CHECK.sql` صریحاً می‌خواهد
     * (`table.column` یا `table (table)`). برای تفکیک «شکاف مسدودکننده» از
     * «ستونی که گارد بوت می‌سازد» استفاده می‌شود.
     */
    const preDeployRequirements = new Set();
    {
      const checkPath = path.join(SQL_DIR, 'PRE-DEPLOY-CHECK.sql');
      if (fs.existsSync(checkPath)) {
        const checkSql = fs.readFileSync(checkPath, 'utf8');
        for (const m of checkSql.matchAll(/'(\w+)\.(\w+)[^']*'/g)) {
          preDeployRequirements.add(`${m[1]}.${m[2]}`);
        }
        for (const m of checkSql.matchAll(/'(\w+) \(table/g)) {
          preDeployRequirements.add(`جدول ${m[1]}`);
        }
      }
    }

    for (const step of steps) {
      if (!step.file) continue;

      // پیش‌نیاز جدولی — با در نظر گرفتن جدول‌هایی که همین الان ساخته شدند
      const missingReq = (step.requires || []).filter(tb => !hasTable(tb));
      if (missingReq.length) {
        info(`${step.file} — جدول پیش‌نیاز نیست: ${missingReq.join('، ')}`);
        continue;
      }

      if (step.skipIfColumn &&
          probe.hasColumn(step.skipIfColumn.table, step.skipIfColumn.column)) {
        info(`${step.file} — ${step.skipIfColumn.table}.${step.skipIfColumn.column} از قبل هست`);
        continue;
      }

      if (step.requireColumn &&
          !probe.hasColumn(step.requireColumn.table, step.requireColumn.column)) {
        info(`${step.file} — ${step.requireColumn.table}.${step.requireColumn.column} نیست؛ مهاجرت لازم نیست`);
        continue;
      }

      const filePath = path.join(SQL_DIR, step.file);
      if (!fs.existsSync(filePath)) {
        warn(`${step.file} — فایل پیدا نشد.`);
        continue;
      }

      const sql = fs.readFileSync(filePath, 'utf8');
      const report = analyzeFile(sql);
      // جدول‌هایی که این فایل با CREATE TABLE اعلام می‌کند (و ستون‌هایشان).
      // ⚠️ این «قصد فایل» است، نه واقعیت دیتابیس؛ فقط برای تأیید بعدی.
      const declaredTables = extractCreatedTables(sql);

      if (report.destructive.length) {
        warn(`${step.file} شامل ${report.destructive.join('، ')} است.`);
      }

      if (flags.dryRun) {
        info(`[dry-run] ${step.file} — ${report.statementCount} دستور`);
        continue;
      }

      process.stdout.write(`  ${paint('blue', '▸')} ${step.file} … `);

      const result = await runFile(sql, async statement => {
        await conn.query(statement);
      });

      totalApplied += result.applied;
      totalAlready += result.alreadyDone;

      if (result.errors.length === 0) {
        log(paint('green', `✔ ${result.applied} دستور`)
          + (result.alreadyDone ? paint('dim', ` (${result.alreadyDone} از قبل بود)`) : ''));

        /*
         * ⚠️ وضعیت واقعی اسکیما را **دوباره از دیتابیس** بخوان.
         *
         * همین‌جاست که باگ قبلی بود: cache از متن `CREATE TABLE` پر می‌شد،
         * در حالی که `CREATE TABLE IF NOT EXISTS` روی جدول موجود هیچ
         * ستونی اضافه نمی‌کند. پس تصمیم‌های skip فایل‌های بعدی (مثلاً
         * `public-page-discount-plan-scope.sql`) با واقعیت جور نبود و
         * ستون `applicable_plan_ids` هرگز ساخته نمی‌شد → ۵۰۳.
         */
        const beforeTables = new Set(probe.tables());
        await probe.refresh();
        for (const { table } of declaredTables) {
          if (!beforeTables.has(table) && probe.hasTable(table)) {
            createdNow.add(table);
          }
        }

        // تأیید: هر ستونی که فایل اعلام کرده واقعاً ساخته شد؟
        // روی جدول ازقبل‌موجود، نبودِ ستون «باگ شناخته‌شده» است و باید
        // مسیر مهاجرت اختصاصی (مثل public-page-discount-plan-scope.sql)
        // آن را بسازد — نه اینکه ساکت بماند.
        executedDeclarations.push(declaredTables);
        for (const { table, columns } of findMissingDeclaredColumns(
          declaredTables,
          probe,
        )) {
          warn(
            `${table}: ستون(ها)ی اعلام‌شده در این فایل ساخته نشد: ${columns.join('، ')}`,
          );
          /*
           * فقط هشدار — این فایل تنها «اعلام» می‌کند و ممکن است فایل مهاجرت
           * بعدی همین اجرا ستون را بسازد. شکافِ واقعی در پایان اجرا و پس از
           * خواندن دوبارهٔ INFORMATION_SCHEMA تعیین می‌شود (پایین‌تر).
           */
        }
      } else {
        log(paint('red', '✖'));
        for (const { statement, error } of result.errors) {
          bad(`${error.code || ''} ${error.message}`);
          if (process.env.DEBUG_SQL) {
            log(paint('dim', `     >> ${statement.text.slice(0, 200)}`));
          }
        }
        failures.push({ file: step.file, errors: result.errors });
        if (!flags.force) {
          log('');
          log(`  ${paint('dim', 'متوقف شد. برای ادامه با وجود خطا: --force')}`);
          break;
        }
      }
    }

    /*
     * ── تأیید اسکیما از روی دیتابیس (حتی اگر فایلی ناموفق بوده باشد)
     *
     * چرا مستقل از PRE-DEPLOY-CHECK؟ چون ریشهٔ باگ production این بود که
     * گزارشِ سبز هیچ ارتباطی با واقعیت نداشت: `CREATE TABLE IF NOT EXISTS`
     * اجرا می‌شد، اسکریپت «موفق» می‌گفت، ولی ستون `applicable_plan_ids`
     * در جدول نبود. حالا همهٔ ستون‌هایی که فایل‌های اجراشده اعلام کرده‌اند
     * یک‌بار دیگر روی دیتابیس واقعی سنجیده می‌شوند و هر شکاف، exit code را
     * غیرصفر می‌کند.
     */
    if (!flags.dryRun && executedDeclarations.length) {
      await probe.refresh();
      const stillMissing = findMissingDeclaredColumns(
        mergeDeclarations(executedDeclarations),
        probe,
      );

      schemaGaps.clear();
      const guardCovered = [];
      for (const gap of stillMissing) {
        if (!probe.hasTable(gap.table)) {
          schemaGaps.add(`جدول ${gap.table}`);
          continue;
        }
        for (const column of gap.columns) {
          const key = `${gap.table}.${column}`;
          /*
           * چه چیزی «شکست» است و چه چیزی نه؟
           *
           *  • ستونی که `PRE-DEPLOY-CHECK.sql` هم می‌خواهد (مثل
           *    `public_page_discounts.applicable_plan_ids`): شکاف واقعی است،
           *    چون نه migration ساختنش و نه چک تأییدش سبز نیست → exit ۱.
           *  • ستونی که فقط در `CREATE TABLE` اعلام شده و چک لازمش ندارد
           *    (مثل `expires_at`): گارد بوت (`GlobalSchemaGuard`) آن را
           *    می‌سازد؛ مسدودکردن deploy برایش هشدار اشتباه می‌شد.
           */
          if (preDeployRequirements.has(key)) {
            schemaGaps.add(key);
          } else {
            guardCovered.push(key);
          }
        }
      }

      if (guardCovered.length) {
        info(
          `${guardCovered.length} ستون اعلام‌شده در CREATE TABLE هنوز نیست و گارد بوت ` +
            `می‌سازدش: ${guardCovered.join('، ')}`,
        );
      }

      if (schemaGaps.size) {
        log('');
        log(paint('bold', '── تأیید اسکیما از روی دیتابیس ──'));
        for (const gap of schemaGaps) bad(`${gap} در دیتابیس نیست.`);
        hints.push(
          'ستون‌هایی که با CREATE TABLE IF NOT EXISTS ساخته نشدند (جدول از قبل بود) ' +
            'باید با یک مهاجرت ALTER idempotent اضافه شوند (نمونه: ' +
            'sql/public-page-discount-plan-scope.sql).',
        );
      }
    }

    // ── تأیید نهایی
    if (!flags.dryRun && failures.length === 0) {
      log('');
      log(paint('bold', '── تأیید نهایی (PRE-DEPLOY-CHECK) ──'));
      const checkPath = path.join(SQL_DIR, 'PRE-DEPLOY-CHECK.sql');
      if (fs.existsSync(checkPath)) {
        try {
          const rows = await runCheck(conn, fs.readFileSync(checkPath, 'utf8'));
          const summary = summarizeCheck(rows);

          if (summary.discovered.length) {
            info(`${summary.discovered.length} ستون به‌وسیلهٔ گارد بوت ساخته می‌شود — نه مشکل migration.`);
          }

          if (summary.ok) {
            ok(`هیچ مشکل واقعی نمانده (${summary.total} بررسی).`);
          } else {
            // اگر شکافی از قبل در حلقه هم دیده شده، دوباره چاپ نشود.
            preDeployFailed = true;
            bad(`${summary.problems.length} مورد واقعاً مشکل دارد:`);
            for (const row of summary.problems) {
              log(`     ${paint('red', '✖')} ${row.requirement}`);
              if (row.reason) log(`        ${paint('dim', row.reason)}`);
            }
            hints.push('این ردیف‌ها را طبق sql/README-ORDER.md برطرف کنید.');
          }
        } catch (error) {
          preDeployFailed = true;
          bad(`PRE-DEPLOY-CHECK اجرا نشد: ${error.message}`);
          hints.push('تا اجرای موفق PRE-DEPLOY-CHECK، deploy را ادامه ندهید.');
        }
      } else {
        preDeployFailed = true;
        bad('فایل sql/PRE-DEPLOY-CHECK.sql پیدا نشد؛ نتیجهٔ مهاجرت تأیید نشد.');
      }
    }

    // ── خلاصه
    log('');
    log(paint('bold', '── خلاصه ──'));
    if (flags.dryRun) {
      log(`  ${paint('yellow', 'dry-run')} — هیچ تغییری اعمال نشد.`);
    } else {
      log(`  ${paint('green', `دستورهای اعمال‌شده: ${totalApplied}`)}`
        + `   ${paint('dim', `از قبل بود: ${totalAlready}`)}`);
    }
    if (failures.length) {
      log(`  ${paint('red', `فایل‌های ناموفق: ${failures.length}`)}`);
      for (const f of failures) log(`     ${f.file}`);
    }
    if (createdNow.size) {
      log(`  ${paint('green', `جدول‌های تازه‌ساخته‌شده: ${createdNow.size}`)}`
        + paint('dim', ` (${[...createdNow].join('، ')})`));
    }
    if (schemaGaps.size) {
      log(`  ${paint('red', `شکاف واقعی اسکیما: ${schemaGaps.size}`)}`);
      for (const gap of schemaGaps) log(`     ${paint('red', '✖')} ${gap}`);
    }
    if (hints.length) {
      log('');
      log(`  ${paint('yellow', 'راهنما:')}`);
      for (const h of hints) log(`     • ${h}`);
    }
    log('');

    process.exitCode =
      failures.length || preDeployFailed || schemaGaps.size ? 1 : 0;
  } finally {
    await conn.end().catch(() => {});
  }
}

/**
 * `PRE-DEPLOY-CHECK.sql` یک `UNION` بزرگ است و یک resultSet برمی‌گرداند.
 *
 * ⚠️ `conn.query` در mysql2 آرایهٔ `[rows, fields]` برمی‌گرداند؛ بدون
 * `[rows]` صفِ فیلدها گرفته می‌شود و هر `requirement` می‌شود `undefined`.
 * این در آزمون end-to-end با سرور جعلی پیدا شد (که همان قرارداد mysql2 را
 * رعایت می‌کند) — یعنی در MySQL واقعی هم همین باگ بود.
 */
async function runCheck(conn, sql) {
  const [rows] = await conn.query(sql);
  if (!Array.isArray(rows)) return [];
  // اگر `multipleStatements` روشن باشد نتیجه آرایه‌ای از resultSetهاست.
  if (rows.length && Array.isArray(rows[0]) && !('requirement' in (rows[0][0] ?? {}))) {
    return rows[rows.length - 1];
  }
  return rows;
}

main().catch(error => {
  bad(`خطای غیرمنتظره: ${error && error.stack ? error.stack : error}`);
  process.exit(1);
});
