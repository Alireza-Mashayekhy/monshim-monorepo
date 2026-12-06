'use client';

import { ChevronLeft, ChevronRight } from 'lucide-react';
import Image from 'next/image';
import { useEffect, useRef, useState } from 'react';

/**
 * بنرهای تبلیغاتی هیروی صفحهٔ اصلی (جایگزین پیش‌نمایش ساختاری محصول).
 *
 * چرا اسلایدر crossfade و نه کتابخانهٔ خارجی؟ فقط سه بنر ثابت داریم و
 * نیازمندی‌ها محدود است: تعویض خودکار، نقطه‌ها و فلش‌ها. پیاده‌سازی با
 * state خالص، بدون وابستگی جدید و بدون دغدغهٔ RTL انجام می‌شود — هر سه
 * بنر روی هم هستند و فقط لایهٔ فعال opacity می‌گیرد (نه track و translateX
 * که در RTL علائم‌شان عوض می‌شود).
 *
 * رفتارها:
 * • Autoplay هر ۵ ثانیه؛ متوقف می‌شود وقتی ماوس روی بنر است، تب مخفی
 *   است، یا فوکوسِ keyboard داخل بنر باشد (`:focus-visible` تا کلیکِ
 *   معمولی autoplay را نکشد).
 * • کاربر `prefers-reduced-motion` اصلاً autoplay نمی‌گیرد؛ دستی (نقطه/
 *   فلش) سر جایش می‌ماند.
 * • بنر اول `priority` دارد (LCP صفحهٔ اصلی)؛ بقیه lazy.
 */

type Banner = { src: string; alt: string };

/** ترتیب نمایش بنرها — با فایل‌های public/marketing/hero/ یکی است. */
const BANNERS: Banner[] = [
  {
    src: '/marketing/hero/hero-grow.webp',
    alt: 'بنر منشیم: با منشیم مشتریات سالن خود را بیشتر کنید',
  },
  {
    src: '/marketing/hero/hero-reminders.webp',
    alt: 'بنر منشیم: ساماندهی نوبت‌ها با یادآوری پیامکی و ۵۰ پیامک رایگان',
  },
  {
    src: '/marketing/hero/hero-free-page.webp',
    alt: 'بنر منشیم: ساخت صفحه اختصاصی رایگان با نام خودتان',
  },
];

const AUTOPLAY_MS = 5000;

export default function HomeHeroBanners() {
  const [active, setActive] = useState(0);
  const regionRef = useRef<HTMLDivElement>(null);

  // وابستگی به `active` عمداً تایمر را بعد از انتخاب دستی هم ریست می‌کند.
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      return;
    }
    const timer = window.setInterval(() => {
      const region = regionRef.current;
      if (document.visibilityState !== 'visible') return;
      if (region?.matches(':hover')) return;
      const focused = document.activeElement;
      if (
        region &&
        focused instanceof Element &&
        region.contains(focused) &&
        focused.matches(':focus-visible')
      ) {
        return;
      }
      setActive(current => (current + 1) % BANNERS.length);
    }, AUTOPLAY_MS);
    return () => window.clearInterval(timer);
  }, [active]);

  const goPrevious = () =>
    setActive(current => (current - 1 + BANNERS.length) % BANNERS.length);
  const goNext = () => setActive(current => (current + 1) % BANNERS.length);

  return (
    <div
      ref={regionRef}
      role="region"
      aria-roledescription="carousel"
      aria-label="بنرهای تبلیغاتی منشیم"
      className="relative aspect-video w-full overflow-hidden rounded-2xl bg-white shadow-lg ring-1 ring-primary-100/60"
    >
      {BANNERS.map((banner, index) => (
        <div
          key={banner.src}
          role="group"
          aria-roledescription="slide"
          aria-label={`بنر ${index + 1} از ${BANNERS.length}`}
          aria-hidden={index !== active}
          className={`absolute inset-0 transition-opacity duration-700 ease-in-out motion-reduce:transition-none ${
            index === active ? 'opacity-100' : 'opacity-0'
          }`}
        >
          <Image
            src={banner.src}
            alt={banner.alt}
            fill
            priority={index === 0}
            sizes="(min-width: 1024px) 50vw, 100vw"
            className="object-cover"
          />
        </div>
      ))}

      {/* فلش‌ها فقط از sm به بعد (موبایل همان نقطه‌ها را دارد)؛ در RTL
          «قبلی» سمت راست و «بعدی» سمت چپ است. */}
      <button
        type="button"
        aria-label="بنر قبلی"
        onClick={goPrevious}
        className="absolute right-2 top-1/2 hidden size-9 -translate-y-1/2 place-items-center rounded-full bg-white/85 text-foreground shadow-md ring-1 ring-black/5 transition-colors hover:bg-white sm:grid"
      >
        <ChevronRight className="size-5" aria-hidden="true" />
      </button>
      <button
        type="button"
        aria-label="بنر بعدی"
        onClick={goNext}
        className="absolute left-2 top-1/2 hidden size-9 -translate-y-1/2 place-items-center rounded-full bg-white/85 text-foreground shadow-md ring-1 ring-black/5 transition-colors hover:bg-white sm:grid"
      >
        <ChevronLeft className="size-5" aria-hidden="true" />
      </button>

      {/* نقطه‌ها — پس‌زمینهٔ تیرهٔ ملایم تا روی هر بنر خوانا بماند. */}
      <div className="absolute bottom-3 left-1/2 flex -translate-x-1/2 gap-1.5 rounded-full bg-black/25 px-2.5 py-1.5 backdrop-blur-sm">
        {BANNERS.map((banner, index) => (
          <button
            key={banner.src}
            type="button"
            aria-label={`رفتن به بنر ${index + 1}`}
            aria-current={index === active}
            onClick={() => setActive(index)}
            className={`size-2.5 rounded-full transition-colors ${
              index === active
                ? 'bg-white'
                : 'bg-white/50 hover:bg-white/80'
            }`}
          />
        ))}
      </div>
    </div>
  );
}
