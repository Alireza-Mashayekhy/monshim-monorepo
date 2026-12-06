import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

/**
 * قرارداد بنرهای هیروی صفحهٔ اصلی.
 *
 * مسیرهای `src` که `HomeHeroBanners` ارجاع می‌دهد باید واقعاً در `public/`
 * موجود باشند: TypeScript به فایل‌های static وارد نمی‌شود و یک غلط تایپی
 * یا فایل جامانده فقط در production به‌صورت 404 بی‌صدا ظاهر می‌شود.
 */

const componentSource = readFileSync(
  new URL('./home-hero-banners.tsx', import.meta.url),
  'utf8',
);
const publicDir = new URL('../../../public/', import.meta.url);

function extract(pattern: RegExp): string[] {
  return [...componentSource.matchAll(pattern)].map(match => match[1]);
}

describe('بنرهای هیروی صفحهٔ اصلی', () => {
  const sources = extract(/src:\s*'([^']+\.webp)'/g);
  const alts = extract(/alt:\s*'([^']+)'/g);

  it('دقیقاً سه بنر تعریف شده است', () => {
    assert.equal(sources.length, 3);
  });

  it('هر مسیر src در public/ فایل واقعی دارد', () => {
    for (const src of sources) {
      assert.ok(src.startsWith('/'), `مسیر بنر باید مطلق باشد: ${src}`);
      const file = fileURLToPath(new URL(`.${src}`, publicDir));
      assert.ok(existsSync(file), `فایل بنر پیدا نشد: ${src}`);
    }
  });

  it('هر بنر متن جایگزین (alt) فارسی معنادار دارد', () => {
    assert.equal(alts.length, 3);
    for (const alt of alts) {
      assert.ok(alt.trim().length > 10, `alt خیلی کوتاه است: ${alt}`);
    }
  });
});
