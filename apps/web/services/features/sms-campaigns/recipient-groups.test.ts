import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import type { GroupLike } from './recipient-groups.ts';
import {
  addGroupMembers,
  describeGroupSelection,
  isGroupSelectable,
  replaceWithGroupMembers,
  SMS_RECIPIENTS_CAP,
} from './recipient-groups.ts';

/**
 * انتخاب گیرنده بر اساس گروه در مرکز پیامک باشگاه.
 *
 * چرا تست؟ سه سناریو می‌تواند پول/اعتبار آرایشگر یا اعتمادش را خراب کند:
 *  • گروه بزرگ‌تر از سقف ۱۰۰ باشد و *بی‌صدا* بخشی حذف شود.
 *  • انتخاب قبلی کاربر پاک شود بدون اینکه خواسته باشد.
 *  • انتخاب روی لیست فیلترشدهٔ جستجو محدود شود و فقط بخشی از گروه برود.
 */

const group: GroupLike = {
  id: 'g-1',
  name: 'مشتریان وفادار',
  customersCount: 3,
};

/** n آیدی مصنوعی می‌سازد تا سناریوهای سقف را راحت بسنجیم. */
const ids = (n: number, prefix = 'c') =>
  Array.from({ length: n }, (_, index) => `${prefix}-${index + 1}`);

describe('addGroupMembers — افزودن گروه به انتخاب فعلی', () => {
  it('اعضای گروه را به انتخاب‌های موجود اضافه می‌کند', () => {
    const result = addGroupMembers(['x-1'], ['a', 'b', 'c']);

    assert.deepEqual(result.selectedIds, ['x-1', 'a', 'b', 'c']);
    assert.equal(result.addedCount, 3);
    assert.equal(result.overflowCount, 0);
    assert.equal(result.alreadySelected, false);
    assert.equal(result.hasWarning, false);
  });

  it('اعضایی که از قبل انتخاب شده‌اند دوباره اضافه نمی‌شوند', () => {
    const result = addGroupMembers(['a', 'b'], ['a', 'b', 'c']);

    assert.deepEqual(result.selectedIds, ['a', 'b', 'c']);
    assert.equal(result.addedCount, 1); // فقط c
    assert.equal(result.overflowCount, 0);
  });

  it('اگر همه از قبل انتخاب شده باشند، alreadySelected برمی‌گردد', () => {
    const result = addGroupMembers(['a', 'b', 'c'], ['a', 'b', 'c']);

    assert.equal(result.addedCount, 0);
    assert.equal(result.overflowCount, 0);
    assert.equal(result.alreadySelected, true);
    assert.equal(result.hasWarning, false);
  });

  it('سقف ۱۰۰ را رعایت می‌کند و تعداد جاافتاده را گزارش می‌دهد', () => {
    // گروه ۱۵۰ نفره. بی‌صدا بریدنش بدترین حالت است: کاربر فکر می‌کند
    // «به همه رفت» در حالی که ۵۰ نفر پیامک نگرفته‌اند.
    const result = addGroupMembers([], ids(150));

    assert.equal(result.selectedIds.length, SMS_RECIPIENTS_CAP);
    assert.equal(result.addedCount, 100);
    assert.equal(result.overflowCount, 50);
    assert.equal(result.hasWarning, true);
    assert.equal(result.alreadySelected, false);
  });

  /*
   * ── باگ واقعی که در بازبینی پیدا شد ──
   * اعضا با `limit=100` از سرور گرفته می‌شوند. گروه ۱۵۰ نفره یعنی فقط
   * ۱۰۰ نفر به این تابع می‌رسد؛ بدون دانستن تعداد واقعی، `overflowCount`
   * صفر می‌شد و کاربر فکر می‌کرد «به همهٔ گروه رفت». این تست‌ها همان
   * سکوت را می‌بندند.
   */
  it('اعضایی که سرور به‌خاطر limit برنگرداند هم «جاافتاده» شمرده می‌شوند', () => {
    // ۱۰۰ نفر برگشت، ولی گروه ۱۵۰ عضو دارد → ۵۰ نفر اصلاً نیامده‌اند.
    const returned = ids(100, 'grp');
    const result = addGroupMembers([], returned, SMS_RECIPIENTS_CAP, 150);

    assert.equal(result.selectedIds.length, 100);
    assert.equal(result.addedCount, 100);
    // ⚠️ بدون `groupTotal` این مقدار ۰ بود — یعنی هشدار نمایش داده نمی‌شد.
    assert.equal(result.overflowCount, 50);
    assert.equal(result.hasWarning, true);
  });

  it('گروه ۱۵۰ نفره با انتخاب قبلی: هر دو نوع جاافتادن جمع می‌شوند', () => {
    /*
     * ۹۰ نفر از قبل انتخاب‌اند، پس از ۱۰۰ نفر برگشتی فقط ۱۰ نفر جا می‌شوند
     * و ۹۰ نفرشان در حلقه رد می‌شوند؛ ۵۰ نفر هم اصلاً برنگشتند.
     *   • ۹۰ + ۵۰ = ۱۴۰ نفر بیرون مانده
     *   • بررسی متقابل: ۱۵۰ عضو − ۱۰ نفرِ اضافه‌شده = ۱۴۰ ✔
     */
    const returned = ids(100, 'grp');
    const result = addGroupMembers(
      ids(90, 'prev'),
      returned,
      SMS_RECIPIENTS_CAP,
      150,
    );

    assert.equal(result.selectedIds.length, 100);
    assert.equal(result.addedCount, 10);
    assert.equal(result.overflowCount, 140);
    // عدد ثابت کافی نیست؛ حساب باید با واقعیت گروه جور باشد.
    assert.equal(result.overflowCount, 150 - result.addedCount);
    assert.equal(result.hasWarning, true);
    // با وجود هشدار، نباید «همه از قبل انتخاب بودند» بگوید.
    assert.equal(result.alreadySelected, false);
  });

  it('وقتی تعداد واقعی با لیست هم‌خوان است، عدد ساختگی اضافه نمی‌شود', () => {
    const members = ids(3);
    const result = addGroupMembers([], members, SMS_RECIPIENTS_CAP, 3);

    assert.equal(result.overflowCount, 0);
    assert.equal(result.hasWarning, false);
  });

  it('سقف شامل انتخاب‌های قبلی هم می‌شود', () => {
    // ۹۰ نفر از قبل انتخاب شده‌اند؛ از گروه ۵۰ نفره فقط ۱۰ نفر جا می‌شوند.
    const result = addGroupMembers(ids(90, 'prev'), ids(50, 'grp'));

    assert.equal(result.selectedIds.length, 100);
    assert.equal(result.addedCount, 10);
    assert.equal(result.overflowCount, 40);
    assert.equal(result.hasWarning, true);
  });

  it('وقتی سقف پر است هیچ‌کس فوراً انتخاب نمی‌شود ولی هشدار می‌آید', () => {
    const result = addGroupMembers(ids(100, 'prev'), ['a', 'b']);

    assert.equal(result.selectedIds.length, 100);
    assert.equal(result.addedCount, 0);
    assert.equal(result.overflowCount, 2);
    // ⚠️ اینجا «همه از قبل انتخاب شده‌اند» نیست، بلکه «جا نبود» است.
    assert.equal(result.alreadySelected, false);
    assert.equal(result.hasWarning, true);
  });

  it('گروه خالی هیچ تغییری نمی‌دهد', () => {
    const result = addGroupMembers(['a'], []);

    assert.deepEqual(result.selectedIds, ['a']);
    assert.equal(result.addedCount, 0);
    assert.equal(result.overflowCount, 0);
    assert.equal(result.alreadySelected, true);
  });

  it('ترتیب پایدار است (اول موجودها، بعد تازه‌ها) و تکراری نمی‌سازد', () => {
    const result = addGroupMembers(['b', 'a'], ['a', 'c', 'b', 'd']);

    assert.deepEqual(result.selectedIds, ['b', 'a', 'c', 'd']);
    assert.equal(new Set(result.selectedIds).size, result.selectedIds.length);
  });
});

describe('replaceWithGroupMembers — «فقط این گروه»', () => {
  it('انتخاب قبلی را کامل با اعضای گروه عوض می‌کند', () => {
    const result = replaceWithGroupMembers(['a', 'b', 'c']);

    assert.deepEqual(result.selectedIds, ['a', 'b', 'c']);
    assert.equal(result.addedCount, 3);
    assert.equal(result.overflowCount, 0);
  });

  it('اعضای تکراری را یکتا می‌کند', () => {
    const result = replaceWithGroupMembers(['a', 'a', 'b', 'b', 'a']);

    assert.deepEqual(result.selectedIds, ['a', 'b']);
    assert.equal(result.addedCount, 2);
  });

  it('سقف را اعمال و جاافتاده‌ها را گزارش می‌کند', () => {
    const result = replaceWithGroupMembers(ids(120));

    assert.equal(result.selectedIds.length, 100);
    assert.equal(result.addedCount, 100);
    assert.equal(result.overflowCount, 20);
    assert.equal(result.hasWarning, true);
  });

  it('«فقط این گروه» هم اعضای برنگشته را هشدار می‌دهد', () => {
    // ۱۰۰ نفر برگشت ولی گروه ۱۲۰ عضو دارد → ۲۰ نفر اصلاً نیامده‌اند.
    const result = replaceWithGroupMembers(
      ids(100, 'grp'),
      SMS_RECIPIENTS_CAP,
      120,
    );

    assert.equal(result.selectedIds.length, 100);
    assert.equal(result.overflowCount, 20);
    assert.equal(result.hasWarning, true);
  });

  it('با ۱۰۰ عضو دقیقاً همه می‌مانند و هشداری نیست', () => {
    const result = replaceWithGroupMembers(ids(100));

    assert.equal(result.selectedIds.length, 100);
    assert.equal(result.overflowCount, 0);
    assert.equal(result.hasWarning, false);
  });
});

describe('describeGroupSelection — متن بازخورد', () => {
  it('انتخاب موفق را با تعداد و نام گروه می‌گوید', () => {
    const text = describeGroupSelection(group, addGroupMembers([], ids(3)), 3);

    assert.ok(text);
    assert.match(text, /۳/);
    assert.match(text, /مشتریان وفادار/);
    assert.doesNotMatch(text, /جا نشد/);
  });

  it('جاافتادن را صریح و با ارقام فارسی می‌گوید', () => {
    const text = describeGroupSelection(
      { ...group, customersCount: 150 },
      addGroupMembers([], ids(150)),
      150,
    );

    assert.ok(text);
    assert.match(text, /۵۰/); // جاافتاده‌ها
    assert.match(text, /۱۰۰/); // سقف
    assert.match(text, /جا نشد/);
  });

  it('وقتی همه از قبل انتخاب بودند، همان را می‌گوید (نه «۰ نفر اضافه شد»)', () => {
    const text = describeGroupSelection(
      group,
      addGroupMembers(['a'], ['a']),
      1,
    );

    assert.ok(text);
    assert.match(text, /از قبل انتخاب/);
  });

  it('گروه واقعاً خالی متن بی‌معنا تولید نمی‌کند', () => {
    // گروهی که سرور می‌گوید صفر عضو دارد و لیستش هم خالی برگشته است.
    const emptyGroup: GroupLike = {
      id: 'g-empty',
      name: 'گروه تازه',
      customersCount: 0,
    };

    assert.equal(
      describeGroupSelection(emptyGroup, addGroupMembers([], []), 0),
      null,
    );
  });

  it('گروهی که ادعای عضو دارد ولی لیستش خالی برگشت، «از قبل انتخاب» نمی‌گوید', () => {
    /*
     * حالت واقعی: شمارنده از سرور ۳ می‌گوید ولی درخواست اعضا خالی برگشته
     * (مثلاً خطای شبکه یا حذف هم‌زمان اعضا). ادعای «همه از قبل انتخاب
     * شده بودند» دروغ است و کاربر فکر می‌کند ۳ نفر انتخاب شده‌اند.
     */
    const stale: GroupLike = {
      id: 'g-stale',
      name: 'گروه کهنه',
      customersCount: 3,
    };

    const result = addGroupMembers([], []);
    // منطق انتخاب همچنان alreadySelected می‌دهد (هیچ عضوی نیامد)…
    assert.equal(result.alreadySelected, true);
    // …ولی نباید به کاربر بگوییم ۳ نفر انتخاب شدند.
    assert.equal(describeGroupSelection(stale, result, 0), null);
  });
});

describe('isGroupSelectable — گروه خالی', () => {
  it('گروه با عضو قابل انتخاب است', () => {
    assert.equal(isGroupSelectable({ ...group, customersCount: 5 }), true);
  });

  it('گروه بدون عضو انتخاب نمی‌شود (ولی از فهرست حذف نمی‌شود)', () => {
    assert.equal(isGroupSelectable({ ...group, customersCount: 0 }), false);
    // وقتی شمارنده از سرور نیامده باشد، با احتیاط غیرقابل‌انتخاب است
    assert.equal(isGroupSelectable({ id: 'g', name: 'خالی' }), false);
  });
});

describe('هم‌راستایی با سقف بک‌اند', () => {
  it('سقف ۱۰۰ است — همان SMS_CAMPAIGN_MAX_RECIPIENTS', () => {
    // اگر این عدد تغییر کند، باید در `services/features/sms-campaigns/types.ts`
    // هم عوض شود؛ در غیر این صورت رابط کاربری بیشتر از سقف بک‌اند اجازه
    // انتخاب می‌دهد و ثبت کمپین ۴۰۰ می‌گیرد.
    assert.equal(SMS_RECIPIENTS_CAP, 100);
  });
});
