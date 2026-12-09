/**
 * انتخاب گیرندگان بر اساس «گروه» در مرکز پیامک باشگاه.
 *
 * چرا ماژول جدا؟ منطق انتخاب گروه سه تصمیم دارد که هرکدام می‌تواند یک باگ
 * پرهزینه بسازد و باید مستقل از رابط کاربری تست شود:
 *
 *  ۱. **ممیزی سقف ۱۰۰ گیرنده:** سقف SMS.ir است. اگر گروه ۱۵۰ نفره باشد و
 *     بی‌سروصدا ۱۰۰ نفر انتخاب شود، آرایشگر فکر می‌کند «به همهٔ گروه رفت»
 *     در حالی که ۵۰ نفر جا مانده‌اند — یا برعکس، متن را برای گروه اشتباهی
 *     ثبت می‌کند. پس تعداد «جاافتاده» باید صریح برگردد تا رابط کاربری
 *     هشدار نشان دهد.
 *
 *  ۲. **تفکیک «افزودن» از «جایگزینی»:** اگر آرایشگر دستی چند نفر را انتخاب
 *     کرده و بعد گروهی می‌زند، دو انتظار متضاد ممکن است. رابط کاربری هر دو
 *     را ارائه می‌دهد (`mode`) و منطقش اینجاست.
 *
 *  ۳. **ترکیب با جستجو:** لیست مشتریان می‌تواند فیلتر شده باشد؛ انتخاب گروه
 *     نباید به لیست فیلترشده محدود شود (که فقط بخشی از گروه را می‌آورد).
 */

/*
 * سقف گیرندگان هر کمپین.
 *
 * ⚠️ عمداً از `types.ts` بازاستفاده می‌شود، نه یک عدد ۱۰۰ تازه. نسخهٔ اول
 * همین‌جا یک ثابت دوم ساخت و وقتی کسی روزی سقف بک‌اند را عوض کند، UI سقف
 * قدیمی را اعمال می‌کند و باگ بی‌صدا می‌شود. یک منبع حقیقت.
 */
import { SMS_CAMPAIGN_MAX_RECIPIENTS } from './types';

export const SMS_RECIPIENTS_CAP = SMS_CAMPAIGN_MAX_RECIPIENTS;

/** شکل کمینه‌ای که این ماژول از یک گروه نیاز دارد. */
export interface GroupLike {
  id: string;
  name: string;
  customersCount?: number;
}

export interface GroupSelectionResult {
  /** شناسه‌های نهایی انتخاب‌شده — ترتیب پایدار (اول موجودها، بعد تازه‌ها) */
  selectedIds: string[];
  /** چند نفر از این گروه واقعاً اضافه شدند */
  addedCount: number;
  /** چند نفر به‌خاطر سقف ۱۰۰ جا ماندند (۰ یعنی همه جا شدند) */
  overflowCount: number;
  /** آیا گروه از قبل کامل انتخاب شده بود؟ */
  alreadySelected: boolean;
  /**
   * آیا کاربر باید هشدار ببیند؟
   *
   * چرا یک فیلد صریح و نه تشخیص از متن پیام؟ نسخهٔ اول کلاس رنگ را با
   * `feedback.includes('جا نماند')` تعیین می‌کرد؛ یعنی منطق نمایش به متن
   * فارسی گره خورده بود و با هر تغییر جمله بی‌صدا می‌شکست.
   */
  hasWarning: boolean;
}

/**
 * اعضای یک گروه را به مجموعهٔ انتخاب‌شده اضافه می‌کند.
 *
 * @param currentIds شناسه‌های انتخاب‌شدهٔ فعلی
 * @param groupMemberIds همهٔ اعضای گروه (نه فقط آن‌هایی که در صفحه دیده می‌شوند)
 * @param cap سقف — برای تست قابل تغییر است، در اپ همیشه ۱۰۰
 * @param groupTotal تعداد کل اعضای گروه طبق `pagination.total` سرور.
 *
 *   ⚠️ چرا لازم است؟ اعضای گروه با `limit=100` گرفته می‌شوند. برای گروه
 *   ۱۵۰ نفره، فقط ۱۰۰ عضو به این تابع می‌رسد و بدون `groupTotal` مقدار
 *   `overflowCount` صفر می‌شد — یعنی همان «۵۰ نفر بی‌سروصدا جا ماندند» که
 *   کل این ماژول برای جلوگیری از آن نوشته شد. اختلاف `groupTotal` با تعداد
 *   اعضای دریافتی، همان اعضایی هستند که سرور به‌خاطر سقف برنگردانده است.
 */
export function addGroupMembers(
  currentIds: Iterable<string>,
  groupMemberIds: readonly string[],
  cap = SMS_RECIPIENTS_CAP,
  groupTotal = groupMemberIds.length,
): GroupSelectionResult {
  const next = new Set(currentIds);

  let addedCount = 0;
  let overflowCount = 0;

  for (const id of groupMemberIds) {
    if (next.has(id)) continue;
    if (next.size >= cap) {
      // بقیه شمرده می‌شوند تا رابط کاربری بگوید «۵۰ نفر جا نشد».
      overflowCount += 1;
      continue;
    }
    next.add(id);
    addedCount += 1;
  }

  /*
   * اعضایی که سرور اصلاً برنگرداند (به‌خاطر `limit`). اگر `groupTotal`
   * بزرگ‌تر از لیست دریافتی باشد، این‌ها هم جا مانده‌اند و باید شمرده
   * شوند — حتی اگر سقف ۱۰۰ گیرنده هنوز پر نشده باشد، چون کاربر نمی‌تواند
   * آن‌ها را انتخاب کند.
   */
  const unreturned = Math.max(0, groupTotal - groupMemberIds.length);

  return {
    selectedIds: [...next],
    addedCount,
    overflowCount: overflowCount + unreturned,
    // «کامل انتخاب شده» یعنی هیچ عضو گروهی بیرون نمانده باشد.
    alreadySelected:
      addedCount === 0 && overflowCount === 0 && unreturned === 0,
    hasWarning: overflowCount + unreturned > 0,
  };
}

/**
 * انتخاب‌شده را دقیقاً برابر اعضای گروه می‌کند (حالت «جایگزینی»).
 *
 * چرا جدا از `addGroupMembers`؟ چون «گروه را بزن» در ذهن کاربر گاهی یعنی
 * «فقط همین گروه باشد». داشتن دو تابع صریح، ابهام دکمه را از بین می‌برد و
 * هر دو مسیر جداگانه تست می‌شوند.
 */
export function replaceWithGroupMembers(
  groupMemberIds: readonly string[],
  cap = SMS_RECIPIENTS_CAP,
  groupTotal = groupMemberIds.length,
): GroupSelectionResult {
  const unique = [...new Set(groupMemberIds)];
  const kept = unique.slice(0, cap);
  // همان استدلال `addGroupMembers`: اعضایی که سرور به‌خاطر سقف نفرستاد.
  const unreturned = Math.max(0, groupTotal - unique.length);
  const overflowCount = unique.length - kept.length + unreturned;

  return {
    selectedIds: kept,
    addedCount: kept.length,
    overflowCount,
    alreadySelected: false,
    hasWarning: overflowCount > 0,
  };
}

/**
 * متن خلاصهٔ نتیجهٔ انتخاب گروه برای نمایش به کاربر.
 *
 * عمداً `null` برمی‌گرداند وقتی هیچ چیز جالبی برای گفتن نیست (گروه خالی
 * بود) تا رابط کاربری یک نوار خالی نشان ندهد.
 */
export function describeGroupSelection(
  group: GroupLike,
  result: GroupSelectionResult,
  /**
   * تعداد اعضایی که واقعاً از سرور برگشتند.
   *
   * ⚠️ چرا لازم است؟ `alreadySelected` یعنی «هیچ عضوی اضافه نشد» که دو
   * دلیل کاملاً متفاوت دارد:
   *   • لیست اعضا پر بود ولی همه از قبل انتخاب بودند → «از قبل انتخاب
   *     شده بودند» درست است.
   *   • لیست اعضا خالی برگشت → ادعای «از قبل انتخاب شده بودند» دروغ است.
   * این حالت با تست پیدا شد؛ تکیه بر `customersCount` کافی نبود چون آن
   * شمارنده می‌تواند از لیست واقعی عقب باشد (خطای شبکه، حذف هم‌زمان عضو).
   */
  memberCount = Number.POSITIVE_INFINITY,
): string | null {
  if (memberCount === 0) return null;

  if (result.alreadySelected) {
    return `همهٔ اعضای «${group.name}» از قبل انتخاب شده بودند.`;
  }

  if (result.overflowCount > 0) {
    return (
      `همهٔ اعضای «${group.name}» جا نشد: ${result.addedCount.toLocaleString('fa-IR')} نفر اضافه شد ` +
      `و ${result.overflowCount.toLocaleString('fa-IR')} نفر به‌خاطر سقف ` +
      `${SMS_RECIPIENTS_CAP.toLocaleString('fa-IR')} نفره جا ماند.`
    );
  }

  if (result.addedCount === 0) return null;

  return `همهٔ ${result.addedCount.toLocaleString('fa-IR')} عضو «${group.name}» انتخاب شد.`;
}

/**
 * آیا این گروه ارزش نمایش در فهرست را دارد؟
 *
 * گروه‌های پیش‌فرض باشگاه («همه»، «وفادار»، ...) همیشه هستند؛ گروهی که هنوز
 * عضوی ندارد انتخابش هیچ گیرنده‌ای نمی‌آورد. به‌جای حذف‌کردنشان (که کاربر
 * فکر می‌کند گروهش گم شده)، غیرفعال ولی قابل‌دیدن می‌مانند — این تابع فقط
 * تصمیم نمایش را می‌گیرد.
 */
export function isGroupSelectable(group: GroupLike): boolean {
  return (group.customersCount ?? 0) > 0;
}
