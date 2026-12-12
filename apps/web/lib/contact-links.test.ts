import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  buildGoogleMapsDirectionsUrl,
  buildSnappDestinationCopyText,
  buildSnappRideUrl,
} from './contact-links.ts';

/**
 * تست‌های لینک‌های «مسیریابی» صفحهٔ عمومی سالن (`/provider/[slug]`).
 *
 * ریشهٔ باگ: دکمهٔ اسنپ اپ را باز می‌کرد ولی مبدأ/مقصد انتخاب نمی‌شد، چون
 * لینک فقط `dest_lat`/`dest_lng` می‌فرستاد — پارامتری که اسنپ نمی‌خواند.
 * حالا لینک باید فرم سفر (`rideForm`) را با مختصات مقصد بفرستد و همان
 * مختصات، جداگانه برای کپی‌شدن روی کلیپ‌بورد آماده شود.
 */
describe('لینک مسیریابی گوگل‌مپ', () => {
  it('با مختصات، مسیر به مقصد را می‌سازد', () => {
    assert.equal(
      buildGoogleMapsDirectionsUrl({ latitude: 35.7, longitude: 51.4 }),
      'https://www.google.com/maps/dir/?api=1&destination=35.7,51.4',
    );
  });

  it('بدون مختصات ولی با آدرس، جست‌وجوی آدرس را می‌سازد', () => {
    assert.equal(
      buildGoogleMapsDirectionsUrl({ address: 'خیابان ولیعصر، تهران' }),
      `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent('خیابان ولیعصر، تهران')}`,
    );
  });

  it('بدون مختصات و بدون آدرس، رشتهٔ خالی می‌دهد', () => {
    assert.equal(buildGoogleMapsDirectionsUrl({}), '');
    assert.equal(buildGoogleMapsDirectionsUrl({ address: '   ' }), '');
  });
});

describe('لینک درخواست اسنپ', () => {
  const url = buildSnappRideUrl({ latitude: 35.7, longitude: 51.4 });

  it('مسیر pre-ride را حفظ می‌کند (همان مسیری که اپ را باز می‌کند)', () => {
    assert.match(url, /^https:\/\/app\.snapp\.taxi\/pre-ride\?/);
  });

  it('مختصات مقصد را داخل پارامتر rideForm می‌فرستد', () => {
    const params = new URL(url).searchParams;
    assert.deepEqual(JSON.parse(params.get('rideForm')!), {
      points: [{ lat: '35.7', lng: '51.4' }],
    });
  });

  it('پارامترهای قدیمی dest_lat/dest_lng را هم دارد (سازگاری)', () => {
    const params = new URL(url).searchParams;
    assert.equal(params.get('dest_lat'), '35.7');
    assert.equal(params.get('dest_lng'), '51.4');
  });

  it('مختصات صفر (نقطهٔ معتبر جغرافیایی) را دور نمی‌ریزد', () => {
    const params = new URL(buildSnappRideUrl({ latitude: 0, longitude: 0 }))
      .searchParams;
    assert.equal(params.get('dest_lat'), '0');
  });

  it('بدون مختصات، رشتهٔ خالی می‌دهد (دکمه رندر نمی‌شود)', () => {
    assert.equal(buildSnappRideUrl({}), '');
    assert.equal(buildSnappRideUrl({ latitude: 35.7 }), '');
    assert.equal(buildSnappRideUrl({ latitude: null, longitude: null }), '');
  });
});

describe('متنِ کپی‌شدهٔ مقصد برای اسنپ', () => {
  it('فقط مختصات خالص با ارقام انگلیسی می‌دهد', () => {
    assert.equal(
      buildSnappDestinationCopyText({
        latitude: 35.7001234,
        longitude: 51.4001234,
      }),
      '35.7001234,51.4001234',
    );
  });

  it('بدون مختصات، رشتهٔ خالی می‌دهد (چیزی برای کپی نیست)', () => {
    assert.equal(buildSnappDestinationCopyText({}), '');
  });
});
