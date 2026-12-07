import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  CHROME_DEAD_ZONE_MAX_PX,
  estimateViewportInset,
  isTextEntryElement,
  readViewportGeometry,
} from '@/lib/viewport-geometry';

/**
 * تست‌های واحد منطق «تشخیص کیبورد مجازی».
 *
 * این توابع خالص‌اند تا رفتاری که قبلاً فقط روی دستگاه واقعی دیده می‌شد
 * (و به همین دلیل چند بار اشتباه «اصلاح» شد) قابل تست شود:
 *
 *  • نوار آدرس مرورگر (کوچک‌شدن ~۶۰px) کیبورد نیست؛
 *  • pinch-zoom و auto-zoom «ناحیهٔ پوشیده» نمی‌سازند (شیت پرواز نمی‌کند)؛
 *  • نوار آدرس/ابزار (منطقهٔ مرده) آفست نمی‌گیرد، ولی کیبوردِ تأییدشده با
 *    فوکوس فیلد متنی همان لحظه و بدون آستانه اعمال می‌شود؛
 *  • روی اندروید `resizes-content` که layout viewport را کوچک می‌کند،
 *    inset صفر است و کیبورد دوبار حساب نمی‌شود؛
 *  • پن شدن viewport روی iOS (`offsetTop > 0`) درست لحاظ می‌شود.
 */

/** نمایندهٔ سادهٔ `visualViewport` برای تست. */
function vv(height: number, offsetTop = 0, scale = 1) {
  return { height, offsetTop, scale };
}

describe('estimateViewportInset (کیبورد/ناحیهٔ پوشیده، با منطقهٔ مرده)', () => {
  it('ناحیهٔ پوشیدهٔ بزرگ (کیبورد) را دقیق برمی‌گرداند', () => {
    // `bottom: 0` به layout viewport می‌چسبد؛ این عدد می‌گوید چقدر باید
    // بالا بیاییم تا لبهٔ پایین روی ناحیهٔ دید بیفتد.
    assert.equal(
      estimateViewportInset({
        viewport: vv(544),
        layoutHeight: 844,
        textFieldFocused: false,
      }),
      300,
    );
    assert.equal(
      estimateViewportInset({
        viewport: vv(844 - 200),
        layoutHeight: 844,
        textFieldFocused: false,
      }),
      200,
    );
  });

  it('نوار آدرس/ابزار (منطقهٔ مرده) آفست نمی‌گیرد تا شیت نپرد', () => {
    // همان نقطهٔ شکست راه‌حل‌های قبلی: با هر اسکرول صفحه نوار آدرس ۶۰px
    // جابه‌جا می‌شد و شیت بالا/پایین می‌پرید.
    for (const shrink of [20, 60, 100, CHROME_DEAD_ZONE_MAX_PX]) {
      assert.equal(
        estimateViewportInset({
          viewport: vv(844 - shrink),
          layoutHeight: 844,
          textFieldFocused: false,
        }),
        0,
        `shrink=${shrink}`,
      );
    }
    assert.equal(
      estimateViewportInset({
        viewport: vv(844 - CHROME_DEAD_ZONE_MAX_PX - 1),
        layoutHeight: 844,
        textFieldFocused: false,
      }),
      CHROME_DEAD_ZONE_MAX_PX + 1,
    );
  });

  it('با فوکوس روی فیلد متنی، منطقهٔ مرده اعمال نمی‌شود (کیبورد قطعی است)', () => {
    // در طول باز شدن کیبورد، شیت باید از همان فریم اول با آن بالا بیاید؛
    // اگر منطقهٔ مرده اینجا هم اعمال شود، وسط انیمیشن یک «پاپ» می‌بینیم.
    for (const shrink of [40, 80, 120]) {
      assert.equal(
        estimateViewportInset({
          viewport: vv(844 - shrink),
          layoutHeight: 844,
          textFieldFocused: true,
        }),
        shrink,
        `shrink=${shrink}`,
      );
    }
  });

  it('هنگام zoom صفر است (کوچک‌شدن از جنس بزرگ‌نمایی است، نه پوشش)', () => {
    assert.equal(
      estimateViewportInset({
        viewport: vv(422, 0, 2),
        layoutHeight: 844,
        textFieldFocused: true,
      }),
      0,
    );
  });

  it('مقدار منفی نمی‌دهد', () => {
    assert.equal(
      estimateViewportInset({
        viewport: vv(884, -40),
        layoutHeight: 844,
        textFieldFocused: false,
      }),
      0,
    );
  });
});

describe('readViewportGeometry', () => {
  it('ارتفاع را مستقل از zoom برمی‌گرداند (CSS-px)', () => {
    // Zoom 2 → visualViewport.height = 422, but the *visible CSS area* is still 844.
    const geo = readViewportGeometry(true, vv(422, 0, 2) as VisualViewport, 844);
    assert.equal(geo.height, 844);
    assert.equal(geo.inset, 0);
    assert.equal(geo.scale, 2);
  });

  it('در حالت عادی ارتفاع = ارتفاع پنجره است', () => {
    const geo = readViewportGeometry(false, vv(844) as VisualViewport, 844);
    assert.deepEqual(geo, {
      height: 844,
      top: 0,
      scale: 1,
      layoutHeight: 844,
      inset: 0,
    });
  });

  it('کیبورد باز: ارتفاع و top و inset هماهنگ‌اند', () => {
    const geo = readViewportGeometry(
      true,
      vv(544, 0) as VisualViewport,
      844,
    );
    assert.equal(geo.height, 544);
    assert.equal(geo.top, 0);
    assert.equal(geo.inset, 300);
    // لبهٔ پایین ناحیهٔ دید = top + height؛ و کیبورد = پنجره − همین مقدار.
    assert.equal(geo.top + geo.height + geo.inset, geo.layoutHeight);
  });

  it('بدون visualViewport به layout viewport برمی‌گردد', () => {
    const geo = readViewportGeometry(true, null, 844);
    assert.equal(geo.height, 844);
    assert.equal(geo.inset, 0);
  });
});

describe('isTextEntryElement', () => {
  const el = (tag: string, props: Record<string, unknown> = {}) => {
    const node = {
      tagName: tag,
      readOnly: false,
      type: tag === 'INPUT' ? 'text' : undefined,
      isContentEditable: false,
      getAttribute: (name: string) =>
        (props[name] as string | null | undefined) ?? null,
      ...props,
    };
    return node as unknown as Element;
  };

  it('null و المان‌های غیرورودی را رد می‌کند', () => {
    assert.equal(isTextEntryElement(null), false);
    assert.equal(isTextEntryElement(el('DIV')), false);
    assert.equal(isTextEntryElement(el('BUTTON')), false);
  });

  it('input و textarea متنی را قبول می‌کند', () => {
    assert.equal(isTextEntryElement(el('INPUT')), true);
    assert.equal(isTextEntryElement(el('INPUT', { type: 'tel' })), true);
    assert.equal(isTextEntryElement(el('INPUT', { type: 'number' })), true);
    assert.equal(isTextEntryElement(el('TEXTAREA')), true);
  });

  it('ورودی‌هایی که کیبورد باز نمی‌کنند را رد می‌کند', () => {
    for (const type of ['checkbox', 'radio', 'range', 'color', 'file']) {
      assert.equal(isTextEntryElement(el('INPUT', { type })), false, type);
    }
    assert.equal(isTextEntryElement(el('INPUT', { readOnly: true })), false);
    assert.equal(isTextEntryElement(el('TEXTAREA', { readOnly: true })), false);
    assert.equal(
      isTextEntryElement(el('INPUT', { inputmode: 'none' })),
      false,
    );
  });

  it('contenteditable را قبول می‌کند', () => {
    assert.equal(isTextEntryElement(el('DIV', { isContentEditable: true })), true);
  });
});
