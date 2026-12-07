'use client';

import { useEffect } from 'react';

import {
  isTextEntryElement,
  readViewportGeometry,
  VIEWPORT_VAR_HEIGHT,
  VIEWPORT_VAR_KEYBOARD,
  VIEWPORT_VAR_TOP,
} from '@/lib/viewport-geometry';

/**
 * «فضای واقعاً قابل‌مشاهده» را به‌صورت متغیر CSS روی `<html>` نگه می‌دارد:
 *
 * - `--vvh`   : ارتفاع فضای قابل‌مشاهده به CSS-px (با باز شدن کیبورد کوچک
 *               می‌شود، بارفتن نوار آدرس هم کمی تغییر می‌کند، و **مستقل از
 *               zoom** است).
 * - `--vv-top`: فاصلهٔ بالای آن از بالای صفحه (وقتی مرورگر صفحه را پن می‌کند).
 * - `--kb`    : ارتفاع تقریبی کیبورد مجازی؛ **فقط** وقتی واقعاً باز است،
 *               وگرنه دقیقاً `0px`.
 *
 * چرا متغیر CSS و نه state؟
 * در iOS هنگام باز/بسته شدن کیبورد، `visualViewport` ده‌ها بار در ثانیه
 * `resize`/`scroll` می‌دهد. اگر هر بار state عوض کنیم کل فرم داخل شیت
 * re-render می‌شود و همان لحظه‌ای که کاربر در حال تایپ است لگ می‌زند. اینجا
 * فقط یک استایل روی `<html>` نوشته می‌شود و هیچ re-renderی رخ نمی‌دهد.
 *
 * چرا `--kb` از «خالی شدن ارتفاع» تشخیص داده نمی‌شود؟
 * چون نوار آدرس مرورگر، pinch-zoom و auto-zoom هم ارتفاع را کم می‌کنند؛
 * جزئیات در `lib/viewport-geometry.ts`. خلاصه: zoom اصلاً کیبورد نیست،
 * کوچک‌شدن کمتر از ۱۶۰px فقط با فوکوس روی فیلد متنی «کیبورد کوچک» است، و
 * روی اندروید `resizes-content` هم inset صفر می‌شود (شیت به‌طور طبیعی روی
 * کیبورد می‌نشیند).
 *
 * ## پاک‌سازی
 * شنونده‌ها فقط در `useEffect` نصب می‌شوند و در cleanup حذف می‌شوند؛ علاوه
 * بر آن هنگام unmount متغیرها به مقدار «بدون کیبورد/بدون پن» برگردانده
 * می‌شوند تا هیچ استایل جاافتاده‌ای باقی نماند.
 *
 * مصرف‌کننده‌ها: `components/ui/drawer.tsx`، `components/ui/dialog.tsx` و
 * `components/ui/sheet.tsx` از طریق utility های `overlay-fit` و
 * `overlay-center`؛ و `search.tsx`.
 */
export function useViewportVars() {
  useEffect(() => {
    const viewport = window.visualViewport;
    const root = document.documentElement;

    // فوکوس «مورد انتظار» را همین‌جا نگه می‌داریم: مرورگر روی اندروید قبل از
    // تغییر ارتفاع، `focusin` را fire می‌کند؛ در iOS گاهی `resize` جلوتر است.
    // پس هم `focusin`/`focusout` و هم هر `resize`/`scroll` یک sync می‌خواهند.
    const sync = () => {
      const focused = isTextEntryElement(document.activeElement);
      const geometry = readViewportGeometry(focused);
      const height = `${geometry.height}px`;
      const top = `${geometry.top}px`;
      // `--kb` = فاصلهٔ لبهٔ پایین شیت از لبهٔ پایین **layout viewport**.
      // چون `bottom: 0` روی `fixed` به layout viewport می‌چسبد (نه ناحیهٔ
      // دید)، این تنها راه مطمئن برای «نشستن روی کیبورد» در همهٔ موتورهاست.
      const keyboard = `${geometry.inset}px`;

      // فقط وقتی بنویس که مقدارِ گردشده واقعاً عوض شده باشد؛ در اسکرول عادی
      // هیچ‌کدام تغییر نمی‌کند و در نتیجه صفر نوشتن و صفر style recalc
      // (این متغیرها ارثی‌اند و نوشتنشان style recalc کامل صفحه می‌خواهد).
      if (root.style.getPropertyValue(VIEWPORT_VAR_HEIGHT) !== height) {
        root.style.setProperty(VIEWPORT_VAR_HEIGHT, height);
      }
      if (root.style.getPropertyValue(VIEWPORT_VAR_TOP) !== top) {
        root.style.setProperty(VIEWPORT_VAR_TOP, top);
      }
      if (root.style.getPropertyValue(VIEWPORT_VAR_KEYBOARD) !== keyboard) {
        root.style.setProperty(VIEWPORT_VAR_KEYBOARD, keyboard);
      }
    };

    let frame = 0;
    const schedule = () => {
      if (frame) return;
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        sync();
      });
    };

    // وقتی فیلد متنی فوکوس می‌گیرد، مرورگر با **گام‌های میانی** viewport را
    // هم‌اندازه می‌کند (iOS: پن + کوچک‌شدن؛ اندروید: کوچک‌شدن کادر چیدمان).
    // اگر فقط به `resize` اتکا کنیم و آن رویداد در موتورِ خاصی دیر/تجمعی
    // برسد، شیت برای یک فریم روی کادر قدیمی می‌ماند و «پرش» دیده می‌شود.
    // اینجا بعد از فوکوس، چند فریم پشت‌سرهم sync می‌کنیم (بدون interval و
    // بدون listener اضافه) تا اندازهٔ نهایی حتماً نوشته شود.
    // یک «پنجرهٔ کوتاهِ» حدوداً ۱ ثانیه‌ای؛ هر تماس، شمارنده را از نو می‌کند
    // تا با چند فوکوس پشت‌سرهم، تایمرهای روی هم انباشته نشوند.
    let settleFrames = 0;
    let settleTimer = 0;

    const stopSettling = () => {
      if (settleFrames) window.cancelAnimationFrame(settleFrames);
      if (settleTimer) window.clearTimeout(settleTimer);
      settleFrames = 0;
      settleTimer = 0;
    };

    const settle = () => {
      if (settleFrames) window.cancelAnimationFrame(settleFrames);
      sync();
      settleFrames = window.requestAnimationFrame(() => {
        settleFrames = window.requestAnimationFrame(() => {
          settleFrames = 0;
          sync();
        });
      });
      if (settleTimer) window.clearTimeout(settleTimer);
      settleTimer = window.setTimeout(() => {
        settleTimer = 0;
        sync();
      }, 480);
    };

    const onFocusIn = () => {
      schedule();
      stopSettling();
      settle();
    };

    sync();

    // `passive` تضمین می‌کند این شنونده‌ها هرگز اسکرول را بلاک نکنند.
    if (viewport) {
      viewport.addEventListener('resize', schedule, { passive: true });
      viewport.addEventListener('scroll', schedule, { passive: true });
    }
    window.addEventListener('resize', schedule, { passive: true });
    window.addEventListener('orientationchange', schedule, { passive: true });

    // کیبورد فقط برای فیلدهای متنی باز می‌شود؛ پس فوکوس «نشانهٔ اصلی» است.
    // این دو شنونده در فاز capture نصب می‌شوند تا کامل بودن فوکوس را از دست
    // ندهیم، اما هیچ رفتار مرورگر را cancel نمی‌کنند.
    // `focusin` فوراً، `focusout` با یک rAF تأخیر (ممکن است فوکوس بلافاصله به
    // فیلد بعدی برود و کیبورد بسته نشود).
    document.addEventListener('focusin', onFocusIn, true);
    document.addEventListener('focusout', schedule, true);

    return () => {
      if (frame) window.cancelAnimationFrame(frame);
      stopSettling();

      if (viewport) {
        viewport.removeEventListener('resize', schedule);
        viewport.removeEventListener('scroll', schedule);
      }
      window.removeEventListener('resize', schedule);
      window.removeEventListener('orientationchange', schedule);
      document.removeEventListener('focusin', onFocusIn, true);
      document.removeEventListener('focusout', schedule, true);

      // بدون این، اگر Provider پیش از پایان گذار کیبورد unmount شود،
      // `--kb`/`--vv-top` با مقدار قدیمی روی `<html>` می‌مانند و اوورلی
      // بعدی با «کیبورد باز» شروع می‌کند.
      root.style.removeProperty(VIEWPORT_VAR_HEIGHT);
      root.style.removeProperty(VIEWPORT_VAR_TOP);
      root.style.removeProperty(VIEWPORT_VAR_KEYBOARD);
    };
  }, []);
}
