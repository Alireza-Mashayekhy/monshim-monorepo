/**
 * منطق خالصِ اجراکنندهٔ مهاجرت — بدون اتصال به دیتابیس.
 *
 * چرا جدا از اسکریپت؟ چون این منطق تصمیم‌های خطرناکی می‌گیرد (کدام دستور
 * قابل اجرای دوباره است، کدام خطا بی‌خطر است، کدام فایل رد می‌شود) و اگر
 * فقط داخل `scripts/apply-migrations.js` باشد، تنها راه آزمودنش اجرای واقعی
 * روی یک MySQL است. این‌جا هر تصمیم تابع خالص است و با تست سنجیده می‌شود.
 *
 * ⚠️ باگی که همین جداسازی پیدا کرد:
 *   نسخهٔ اول کل فایل را یک‌جا با `multipleStatements` اجرا می‌کرد. اگر وسط
 *   `booking-manual-columns.sql` (که ۷ دستور `ADD COLUMN` دارد) سه ستون از قبل
 *   باشند، MySQL روی **اولین** `Duplicate column` کل فایل را رها می‌کند و بقیهٔ
 *   ستون‌ها هرگز ساخته نمی‌شوند — ولی اسکریپت خطا را «از قبل اعمال شده»
 *   تفسیر می‌کرد و ادامه می‌داد. نتیجه: اسکیما نیمه‌کاره و گزارش سبز.
 *   راه‌حل: دستورها جداجدا اجرا می‌شوند.
 */

'use strict';

/* ─────────────────────────── خطاهای بی‌خطر ─────────────────────────── */

/**
 * کدهای خطای MySQL که معنی‌شان «این تغییر قبلاً اعمال شده» است.
 *
 * - 1050 ER_TABLE_EXISTS_ERROR — جدول هست
 * - 1060 ER_DUP_FIELDNAME — ستون هست
 * - 1061 ER_DUP_KEYNAME — index/key هست
 * - 1062 ER_DUP_ENTRY — ردیف تکراری
 * - 1091 ER_CANT_DROP_FIELD_OR_KEY — ستونی که می‌خواهند حذف کنند نیست
 * - 1826 ER_FK_DUP_NAME — نام کلید خارجی تکراری
 */
const BENIGN_ERRNOS = new Set([1050, 1060, 1061, 1062, 1091, 1826]);

/** آیا این خطا یعنی «قبلاً انجام شده» (و نه «شکست واقعی»)؟ */
function isBenignError(error) {
  if (!error) return false;
  return BENIGN_ERRNOS.has(error.errno);
}

/* ─────────────────────── تقسیم فایل به دستورها ─────────────────────── */

/**
 * فایل SQL را به دستورهای جداگانه می‌شکند.
 *
 * الزامات واقعی این پروژه که `split(';')` نمی‌فهمد:
 *   • کامنت `--` تا آخر خط
 *   • کامنت بلوکی `/* … *\/`
 *   • رشته‌های `'...'` که خودشان `;` و `--` دارند (توضیحات فارسی پلن‌ها)
 *   • `''` (escape استاندارد MySQL) و `\'`
 *   • بک‌تیک: `` `durationDays` ``
 *
 * @returns {{ text: string, kind: string }[]}
 */
function splitStatements(sql) {
  const statements = [];
  let current = '';
  let i = 0;
  const n = sql.length;

  while (i < n) {
    const ch = sql[i];

    // کامنت خطی: «-- » یا «--» در انتهای خط
    if (ch === '-' && sql[i + 1] === '-' &&
        (i + 2 >= n || /\s/.test(sql[i + 2]))) {
      while (i < n && sql[i] !== '\n') i++;
      continue;
    }

    // کامنت بلوکی
    if (ch === '/' && sql[i + 1] === '*') {
      i += 2;
      while (i < n && !(sql[i] === '*' && sql[i + 1] === '/')) i++;
      i += 2;
      continue;
    }

    // رشته
    if (ch === "'" || ch === '"') {
      const quote = ch;
      current += ch;
      i++;
      while (i < n) {
        if (sql[i] === '\\' && quote === "'") {
          current += sql[i] + (sql[i + 1] === undefined ? '' : sql[i + 1]);
          i += 2;
          continue;
        }
        if (sql[i] === quote) {
          if (sql[i + 1] === quote) {
            current += quote + quote;
            i += 2;
            continue;
          }
          current += quote;
          i++;
          break;
        }
        current += sql[i];
        i++;
      }
      continue;
    }

    // بک‌تیک
    if (ch === '`') {
      current += ch;
      i++;
      while (i < n && sql[i] !== '`') current += sql[i++];
      if (i < n) { current += '`'; i++; }
      continue;
    }

    // جداکننده
    if (ch === ';') {
      if (current.trim()) statements.push(makeStatement(current));
      current = '';
      i++;
      continue;
    }

    current += ch;
    i++;
  }

  if (current.trim()) statements.push(makeStatement(current));
  return statements;
}

/** نوع دستور — برای گزارش و برای تصمیم «قابل اجرای دوباره؟» */
const KIND_PATTERNS = [
  [/^SET\b/i, 'set'],
  [/^PREPARE\b/i, 'prepare'],
  [/^EXECUTE\b/i, 'execute'],
  [/^DEALLOCATE\b/i, 'deallocate'],
  [/^CREATE\s+TABLE\b/i, 'create-table'],
  [/^ALTER\s+TABLE\b/i, 'alter-table'],
  [/^CREATE\s+(UNIQUE\s+)?INDEX\b/i, 'create-index'],
  [/^INSERT\b/i, 'insert'],
  [/^UPDATE\b/i, 'update'],
  [/^DELETE\b/i, 'delete'],
  [/^DROP\b/i, 'drop'],
  [/^SELECT\b/i, 'select'],
];

function statementKind(text) {
  for (const [pattern, kind] of KIND_PATTERNS) {
    if (pattern.test(text)) return kind;
  }
  return 'other';
}

function makeStatement(raw) {
  const text = raw.trim();
  return { text, kind: statementKind(text) };
}

/* ─────────────────────── دسته‌بندی فایل‌ها ─────────────────────── */

/**
 * کامنت‌های SQL را حذف می‌کند.
 *
 * ⚠️ بدون این کار، `club-customers.sql` به‌خاطر **متن توضیحش**
 * («`club-customers-full-name.sql` ... `DROP COLUMN firstName` دارد»)
 * به‌عنوان فایل مخرب علامت می‌خورد — در حالی که هیچ DROP واقعی ندارد.
 * همین باعث شد در آزمون end-to-end هشدار اشتباه داده شود.
 */
function stripComments(sql) {
  let out = '';
  let i = 0;
  const n = sql.length;
  while (i < n) {
    const ch = sql[i];
    if (ch === '-' && sql[i + 1] === '-' &&
        (i + 2 >= n || /\s/.test(sql[i + 2]))) {
      while (i < n && sql[i] !== '\n') i++;
      continue;
    }
    if (ch === '/' && sql[i + 1] === '*') {
      i += 2;
      while (i < n && !(sql[i] === '*' && sql[i + 1] === '/')) i++;
      i += 2;
      continue;
    }
    if (ch === "'" || ch === '"') {
      const quote = ch;
      out += ch; i++;
      while (i < n) {
        if (sql[i] === '\\' && quote === "'") { out += sql[i] + (sql[i + 1] ?? ''); i += 2; continue; }
        if (sql[i] === quote) {
          if (sql[i + 1] === quote) { out += quote + quote; i += 2; continue; }
          out += quote; i++; break;
        }
        out += sql[i]; i++;
      }
      continue;
    }
    out += ch; i++;
  }
  return out;
}

/**
 * آیا این فایل «یک‌بارمصرف» است؟ یعنی دستور `ALTER TABLE` دارد که داخل گارد
 * وجودی (`SET @x := IF(EXISTS(...), 'SELECT 1', 'ALTER ...')` + PREPARE)
 * نیست.
 *
 * فایل‌های یک‌بارمصرف را نمی‌شود کورکورانه دوباره اجرا کرد؛ ولی با اجرای
 * دستور‌به‌دستور، خطای `Duplicate column` روی هر دستور بی‌خطر است و بقیه
 * همچنان اجرا می‌شوند — که همان رفتار درست است.
 */
function analyzeFile(sql) {
  const statements = splitStatements(sql);
  const kinds = new Set(statements.map(s => s.kind));
  const plain = statements.filter(s => s.kind === 'alter-table');

  // فقط SQL اجرایی بررسی می‌شود، نه کامنت‌ها.
  const code = stripComments(sql);

  // ALTER داخل رشتهٔ PREPARE است، پس در دستورهای سطح‌بالا دیده نمی‌شود.
  const altersInsidePrepare = /'[^']*ALTER\s+TABLE[^']*'/i.test(code);

  const destructive = [];
  if (/\bDROP\s+TABLE\b/i.test(code)) destructive.push('DROP TABLE');
  if (/\bDROP\s+COLUMN\b/i.test(code)) destructive.push('DROP COLUMN');
  if (/\bRENAME\s+COLUMN\b/i.test(code)) destructive.push('RENAME COLUMN');
  if (/\bDELETE\s+FROM\b/i.test(code)) destructive.push('DELETE');
  if (/\bTRUNCATE\b/i.test(code)) destructive.push('TRUNCATE');

  return {
    statements,
    statementCount: statements.length,
    kinds,
    /** `ALTER TABLE` در سطح بالا — یعنی اجرای دوباره خطای تکراری می‌دهد */
    requiresReplayTolerance: plain.length > 0,
    /** ALTER فقط داخل گارد وجودی — کاملاً idempotent */
    guardedAlter: altersInsidePrepare,
    destructive,
    needsSession: kinds.has('set') && (kinds.has('prepare') || kinds.has('execute')),
  };
}

/* ───────────────── استخراج ستون‌های CREATE TABLE ───────────────── */

/**
 * نوع‌داده‌هایی که MySQL در ابتدای تعریف یک ستون می‌پذیرد. برای تشخیص
 * «این خط تعریف ستون است یا کلید/ایندکس» استفاده می‌شود.
 */
const COLUMN_TYPE_PATTERN = /^(?:TINYINT|SMALLINT|MEDIUMINT|INT|INTEGER|BIGINT|DECIMAL|NUMERIC|FLOAT|DOUBLE|BIT|BOOLEAN|BOOL|SERIAL|DATE|DATETIME|TIMESTAMP|TIME|YEAR|CHAR|VARCHAR|BINARY|VARBINARY|TINYTEXT|TEXT|MEDIUMTEXT|LONGTEXT|ENUM|SET|JSON|GEOMETRY|POINT|LINESTRING|POLYGON)\b/i;

/** سرخط‌هایی که ستون نیستند (قید/کلید/ایندکس). */
const NON_COLUMN_HEADS = new Set([
  'primary', 'key', 'index', 'unique', 'constraint', 'foreign', 'fulltext',
  'spatial', 'check', 'partition',
]);

/**
 * بدنهٔ `CREATE TABLE (...)` را در سطح صفر (با احترام به پرانتز و رشته)
 * به تعریف‌های جدا می‌شکند. `ENUM('a','b')` و `DEFAULT 'x,y'` نباید بشکنند.
 */
function splitTopLevel(body) {
  const parts = [];
  let current = '';
  let depth = 0;
  let quote = null;
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (quote) {
      current += ch;
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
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
  if (current.trim()) parts.push(current);
  return parts;
}

/**
 * نام ستون‌هایی که یک دستور `CREATE TABLE` **اعلام** می‌کند.
 *
 * ورودی باید **یک** دستور باشد (خروجی `analyzeFile(...).statements`)، نه
 * کل فایل چنددستوری؛ برای فایل کامل از `extractCreatedTables` استفاده کنید.
 *
 * ⚠️ این فهرست «ستون‌هایی است که فایل می‌خواهد» — **نه** «ستون‌هایی که در
 * دیتابیس هست». روی جدولی که از قبل وجود دارد، `CREATE TABLE IF NOT EXISTS`
 * هیچ کاری نمی‌کند و این فهرست با واقعیت دیتابیس یکی نیست. ریشهٔ باگ ۵۰۳
 * کد تخفیف همین بود: اسکریپت این فهرست را در `columnCache` می‌ریخت و بعد
 * `skipIfColumn` فکر می‌کرد `applicable_plan_ids` هست.
 */
function extractColumnsFromCreateTable(text) {
  const open = text.indexOf('(');
  const close = text.lastIndexOf(')');
  if (open === -1 || close <= open) return [];

  const columns = [];
  for (const part of splitTopLevel(text.slice(open + 1, close))) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const head = trimmed.match(/^`?(\w+)`?/);
    if (!head) continue;
    const name = head[1];
    if (NON_COLUMN_HEADS.has(name.toLowerCase())) continue;

    const rest = trimmed.slice(head[0].length).trim();
    if (!rest) continue;
    // تعریف ستون با نوع شروع می‌شود؛ اگر با قید شروع شود، ستون نیست.
    if (!COLUMN_TYPE_PATTERN.test(rest)) continue;
    columns.push(name);
  }
  return columns;
}

/**
 * جدول‌هایی که یک فایل SQL با `CREATE TABLE` اعلام می‌کند و ستون‌های هرکدام.
 *
 * @param {string} sql
 * @returns {{ table: string, columns: string[] }[]}
 */
function extractCreatedTables(sql) {
  const tables = [];
  for (const statement of analyzeFile(sql).statements) {
    const match = statement.text.match(
      /^CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?`?(\w+)`?/i,
    );
    if (!match) continue;
    tables.push({
      table: match[1],
      columns: extractColumnsFromCreateTable(statement.text),
    });
  }
  return tables;
}

/**
 * ستون‌هایی که فایل اعلام کرده ولی **بعد از اجرا هم** در دیتابیس نیستند.
 *
 * این تابع قلب رفع باگ است: `CREATE TABLE IF NOT EXISTS` روی جدول موجود
 * هیچ ستونی اضافه نمی‌کند، پس «اجرای موفق فایل» هرگز اثبات نمی‌کند که
 * اسکیما کامل است. تنها اثبات، خواندن دوبارهٔ `INFORMATION_SCHEMA` است.
 * اگر ستونی که فایل اعلام می‌کند نبود، اسکریپت باید هشدار بدهد (و ستون
 * های لازم را از مسیر مهاجرت اختصاصی بخواهد) — نه اینکه ساکت بماند.
 *
 * @param {ReturnType<typeof extractCreatedTables>} declared
 * @param {{hasTable:(t:string)=>boolean, hasColumn:(t:string,c:string)=>boolean}} probe
 * @returns {{ table: string, columns: string[] }[]}
 */
function findMissingDeclaredColumns(declared, probe) {
  const gaps = [];
  for (const { table, columns } of declared) {
    // جدول ناموجود → همهٔ ستون‌هایش «نیست»، ولی چون فایل خودش
    // `CREATE TABLE` دارد این حالت بعد از اجرا نباید رخ دهد.
    if (!probe.hasTable(table)) {
      gaps.push({ table, columns: [...columns] });
      continue;
    }
    const missing = columns.filter(column => !probe.hasColumn(table, column));
    if (missing.length > 0) gaps.push({ table, columns: missing });
  }
  return gaps;
}

/**
 * اعلان‌های چند فایل را بر اساس نام جدول یکی می‌کند (اجتماع ستون‌ها).
 * اگر دو فایل یک جدول را با ستون‌های متفاوت اعلام کنند، اجتماعشان بررسی
 * می‌شود تا ستونی که هیچ‌کدام نساخته‌اند از قلم نیفتد.
 *
 * @param {{ table: string, columns: string[] }[][]} groups
 * @returns {{ table: string, columns: string[] }[]}
 */
function mergeDeclarations(groups) {
  /** @type {Map<string, Set<string>>} */
  const merged = new Map();
  for (const group of groups) {
    for (const { table, columns } of group) {
      if (!merged.has(table)) merged.set(table, new Set());
      for (const column of columns) merged.get(table).add(column);
    }
  }
  return [...merged.entries()].map(([table, columns]) => ({
    table,
    columns: [...columns],
  }));
}

/* ─────────────────── probe: وضعیت واقعی اسکیما ─────────────────── */

/**
 * `probe` واقعی برای تصمیم‌های skip.
 *
 * ## چرا ساخته شد (باگ production: `Unknown column 'applicable_plan_ids'`)
 *
 * نسخهٔ قبلی اسکریپت یک `columnCache` داشت و بعد از اجرای موفق هر فایل،
 * نام ستون‌ها را از **متن** `CREATE TABLE` بیرون می‌کشید و در cache
 * می‌نوشت — بدون توجه به اینکه `CREATE TABLE IF NOT EXISTS` روی جدولِ
 * ازقبل‌موجود **هیچ تغییری نمی‌دهد**. نتیجه:
 *
 *   ۱. `public-page-discounts.sql` (که ستون `applicable_plan_ids` را در متن
 *      CREATE دارد) روی دیتابیس production اجرا می‌شد؛ جدول از قبل بود، پس
 *      MySQL هیچ ستونی اضافه نمی‌کرد.
 *   ۲. اسکریپت همهٔ ستون‌های متن CREATE را «موجود» ثبت می‌کرد.
 *   ۳. `public-page-discount-plan-scope.sql` با `skipIfColumn:
 *      applicable_plan_ids` رد می‌شد — در حالی که ستون واقعاً نبود.
 *   ۴. API روی `PublicPageDiscount` می‌شکست → ۵۰۳.
 *
 * حالا تصمیم‌ها فقط از `INFORMATION_SCHEMA` همان دیتابیس می‌آیند و بعد از
 * هر تغییرِ DDL، وضعیت دوباره از دیتابیس خوانده می‌شود. متن SQL فقط برای
 * **تأیید** استفاده می‌شود (اگر ستونی که فایل اعلام می‌کند بعد از اجرا هم
 * نیست، هشدار داده می‌شود) — هرگز به‌عنوان واقعیت.
 *
 * @param {(sql: string) => Promise<any[]>} query اجرای کوئری، برگرداندن rows
 * @returns {Promise<{
 *   hasTable: (t: string) => boolean,
 *   hasColumn: (t: string, c: string) => boolean,
 *   refresh: () => Promise<void>,
 *   tables: () => string[],
 *   warnings: string[],
 * }>}
 */
async function createSchemaProbe(query) {
  const tables = new Set();
  /** @type {Map<string, Set<string>>} */
  const columns = new Map();
  const warnings = [];
  let loaded = false;

  const probe = {
    hasTable(table) {
      if (!loaded) throw new Error('schema probe پیش از refresh استفاده شد');
      return tables.has(table);
    },
    hasColumn(table, column) {
      if (!loaded) throw new Error('schema probe پیش از refresh استفاده شد');
      return columns.get(table)?.has(column) === true;
    },
    tables() {
      return [...tables];
    },
    warnings,
    async refresh() {
      try {
        const tableRows = await query(
          `SELECT TABLE_NAME AS t FROM INFORMATION_SCHEMA.TABLES
           WHERE TABLE_SCHEMA = DATABASE()`,
        );
        const columnRows = await query(
          `SELECT TABLE_NAME AS t, COLUMN_NAME AS c FROM INFORMATION_SCHEMA.COLUMNS
           WHERE TABLE_SCHEMA = DATABASE()`,
        );

        tables.clear();
        columns.clear();
        for (const row of tableRows) tables.add(row.t);
        for (const row of columnRows) {
          if (!columns.has(row.t)) columns.set(row.t, new Set());
          columns.get(row.t).add(row.c);
        }
        loaded = true;
      } catch (error) {
        // اگر خواندن اسکیما شکست خورد، وضعیت قبلی حفظ می‌شود؛ ولی تصمیم‌های
        // بعدی ممکن است کهنه باشند — این را صریح گزارش می‌کنیم.
        warnings.push(
          `خواندن وضعیت واقعی اسکیما از INFORMATION_SCHEMA ناموفق بود: ${String(
            error && error.message ? error.message : error,
          )}`,
        );
      }
    },
  };

  await probe.refresh();
  return probe;
}

/* ─────────────────────── بررسی پیش‌نیازها ─────────────────────── */

/**
 * فهرست جدول‌های پایه — از هیچ فایل `sql/` ساخته نمی‌شوند.
 *
 * اگر یکی از این‌ها نباشد، همهٔ `ALTER`ها با `ER_NO_SUCH_TABLE` می‌شکنند.
 * پس اسکریپت قبل از هر کاری این را چک می‌کند و اگر ناقص بود **هیچ فایلی**
 * اجرا نمی‌کند.
 */
const BASE_TABLES = [
  'user', 'bookings', 'barber_profile', 'subscription_plans',
  'user_subscriptions', 'cities', 'provinces',
];

/**
 * @param {{hasTable: (t:string)=>boolean, hasColumn:(t:string,c:string)=>boolean}} probe
 * @param {Array} steps
 * @returns {{ runnable: Array, skipped: Array, blockedBase: string[] }}
 */
function planSteps(probe, steps) {
  const runnable = [];
  const skipped = [];
  const blockedBase = [];
  const base = steps.find(s => s.base);

  if (base) {
    for (const table of base.tables) {
      if (!probe.hasTable(table)) blockedBase.push(table);
    }
  }

  for (const step of steps) {
    if (!step.file) continue;

    const missing = (step.requires || []).filter(t => !probe.hasTable(t));
    if (missing.length) {
      skipped.push({ file: step.file, reason: `جدول پیش‌نیاز نیست: ${missing.join('، ')}` });
      continue;
    }

    if (step.skipIfColumn &&
        probe.hasColumn(step.skipIfColumn.table, step.skipIfColumn.column)) {
      skipped.push({
        file: step.file,
        reason: `${step.skipIfColumn.table}.${step.skipIfColumn.column} از قبل هست`,
      });
      continue;
    }

    /*
     * `requireColumn`: فایل فقط وقتی معنی دارد که یک ستون **قدیمی** هنوز
     * باشد — مثلاً مهاجرت `firstName/lastName → fullName` که در پایان
     * ستون‌های قدیمی را حذف می‌کند. اگر اجرا شود و ستون قدیمی نباشد،
     * `DROP COLUMN` خطا می‌دهد؛ و اگر دوباره اجرا شود، داده‌ای برای حذف
     * نیست ولی فایل بی‌دلیل DDL می‌زند.
     */
    if (step.requireColumn &&
        !probe.hasColumn(step.requireColumn.table, step.requireColumn.column)) {
      skipped.push({
        file: step.file,
        reason: `${step.requireColumn.table}.${step.requireColumn.column} وجود ندارد — مهاجرت لازم نیست`,
      });
      continue;
    }

    runnable.push(step);
  }

  return { runnable, skipped, blockedBase };
}

/**
 * اجرای دستورهای یک فایل با تحمل خطاهای «قبلاً انجام شده».
 *
 * ⚠️ نکتهٔ کلیدی: هر دستور **جدا** اجرا می‌شود. اگر یک دستور `Duplicate
 * column` بدهد، آن یکی رد می‌شود و بقیه ادامه می‌یابند. اجرای کل فایل به‌صورت
 * یک `query()` باعث می‌شود MySQL روی اولین خطا بقیه را رها کند.
 *
 * @param {string} sql محتوای فایل
 * @param {(statement: string) => Promise<void>} execute
 * @param {{ dryRun?: boolean }} [options]
 * @returns {Promise<{ applied: number, alreadyDone: number, errors: Array, perStatement: Array }>}
 */
async function runFile(sql, execute, options = {}) {
  const { statements } = analyzeFile(sql);
  let applied = 0;
  let alreadyDone = 0;
  const errors = [];
  const perStatement = [];

  for (const statement of statements) {
    if (options.dryRun) {
      perStatement.push({ kind: statement.kind, status: 'dry-run' });
      continue;
    }
    try {
      await execute(statement.text);
      applied++;
      perStatement.push({ kind: statement.kind, status: 'applied' });
    } catch (error) {
      if (isBenignError(error)) {
        alreadyDone++;
        perStatement.push({ kind: statement.kind, status: 'already-done', errno: error.errno });
        continue;
      }
      errors.push({ statement, error });
      perStatement.push({ kind: statement.kind, status: 'failed', errno: error.errno });
      // خطای واقعی: همین فایل را رها کن (ترتیب وابستگی ممکن است به آن بند باشد)
      break;
    }
  }

  return { applied, alreadyDone, errors, perStatement };
}

/**
 * دسته‌بندی وضعیت‌های `PRE-DEPLOY-CHECK` برای ستون‌های گاردشده و legacy:
 *   ۱. ستون/جدولی که باید **باشد** → `MISSING` یعنی مشکل.
 *   ۲. جدولی که گارد بوت می‌سازد، نه `sql/` → بعد از اجرای این اسکریپت هم
 *      `MISSING` می‌ماند و طبیعی است؛ گارد در بوت می‌سازدش.
 *   ۳. ستون **قدیمی** camelCase که باید rename شده باشد → SQL برای نبودش
 *      `OK` و برای بودنش `LEGACY` می‌دهد؛ فقط `OK` سالم است.
 */
const GUARDED_AT_BOOT = [
  'barber_profile.pending_changes',
  'barber_profile.pending_status',
  'barber_profile.pending_rejection_reason',
  'site_settings.commission_mode',
  'site_settings.commission_tiers',
  'site_settings.commission_max_amount',
];

/** ردیف‌هایی که باید در PRE-DEPLOY-CHECK وضعیت `OK` داشته باشند. */
const LEGACY_MUST_BE_ABSENT = [
  'customer_groups.isDefault',
  'club_sms_campaigns.messageIds',
];

/**
 * تحلیل نتیجهٔ `PRE-DEPLOY-CHECK.sql` با تفکیک «مشکل واقعی» از «طبیعی».
 *
 * @param {Array<{requirement: string, status: string}>} rows
 */
function summarizeCheck(rows) {
  const list = Array.isArray(rows) ? rows : [];
  const isGuarded = req => GUARDED_AT_BOOT.some(g => req.startsWith(g));
  const isLegacy = req => LEGACY_MUST_BE_ABSENT.some(l => req.startsWith(l));

  const missing = [];
  const discovered = [];
  const problems = [];

  for (const row of list) {
    const req = String(row.requirement ?? '');
    const status = String(row.status ?? '').trim().toUpperCase();
    const ok = status === 'OK';
    if (isLegacy(req)) {
      // در PRE-DEPLOY-CHECK، `OK` یعنی ستون قدیمی نیست و `LEGACY` یعنی هست.
      // هر وضعیت غیر-OK برای یک ستون legacy باید fail-closed باشد.
      if (!ok) {
        problems.push({
          ...row,
          reason: 'ستون قدیمی camelCase هنوز هست (باید rename شود)',
        });
      }
      continue;
    }
    if (ok) continue;
    if (isGuarded(req) && status === 'MISSING') {
      // گارد بوت می‌سازدش — مشکل اسکریپت نیست
      discovered.push(row);
      continue;
    }
    missing.push(row);
    problems.push(row);
  }

  // اگر query اجرا شد ولی هیچ ردیفی برنگشت، «سبز» اعلام‌کردن خطرناک است.
  if (list.length === 0) {
    problems.push({
      requirement: 'PRE-DEPLOY-CHECK result',
      status: 'NO_ROWS',
      reason: 'بررسی نهایی هیچ ردیفی برنگرداند؛ نتیجه قابل تأیید نیست.',
    });
  }

  return {
    total: list.length,
    missing,
    discovered,
    problems,
    ok: problems.length === 0,
  };
}

module.exports = {
  BENIGN_ERRNOS,
  BASE_TABLES,
  isBenignError,
  splitStatements,
  stripComments,
  statementKind,
  analyzeFile,
  extractColumnsFromCreateTable,
  extractCreatedTables,
  createSchemaProbe,
  findMissingDeclaredColumns,
  mergeDeclarations,
  planSteps,
  runFile,
  summarizeCheck,
  GUARDED_AT_BOOT,
  LEGACY_MUST_BE_ABSENT,
};
