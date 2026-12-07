'use client';

import { cn } from 'cn';
import * as React from 'react';
import { Drawer as DrawerPrimitive } from 'vaul';

/**
 * ⚠️ `repositionInputs={false}` — مدیریت کیبورد به‌صورت مرکزی انجام می‌شود.
 *
 * vaul به‌صورت پیش‌فرض هنگام باز شدن کیبورد، روی خودِ المان شیت استایل
 * اینلاین `bottom`/`height` می‌نویسد (`visualViewport` listener داخلی‌اش).
 * این رفتار چند مشکل جدی داشت:
 *
 *   ۱. `bottom` را با `innerHeight - visualViewport.height` حساب می‌کند و
 *      `visualViewport.offsetTop` را نادیده می‌گیرد؛ وقتی مرورگر iOS هنگام
 *      فوکوس، viewport بصری را جابه‌جا می‌کند، شیت بیش از حد بالا می‌رود.
 *   ۲. پرچم داخلی `keyboardIsOpen` با هر تغییر بیش از ۶۰px «toggle» می‌شود؛
 *      در طول انیمیشن باز/بسته شدن کیبورد چند بار برعکس می‌شود و باعث
 *      پرش ارتفاع شیت می‌شود («گاهی درست، گاهی به‌هم می‌ریزد»).
 *   ۳. نوشتن اینلاین با به‌روزرسانی متغیرهای CSS در دو مسیر مجزا رقابت
 *      می‌کند و هر کدام زودتر برسد نتیجهٔ متفاوتی می‌دهد.
 *
 * به‌جای آن، ارتفاع/موقعیت شیت فقط از طریق متغیرهای CSSِ `useViewportVars`
 * (روی `<html>`) مدیریت می‌شود:
 *
 *   • `bottom: var(--kb)` → لبهٔ پایین شیت روی لبهٔ بالای کیبورد
 *     (درست برای هر دو حالت `resizes-visual`/`resizes-content`)؛
 *   • `max-height` از `overlay-fit` (`--vvh`) → شیت هرگز از فضای
 *     قابل‌مشاهده بلندتر نمی‌شود، و چون `--vvh` ارتفاع را مستقل از zoom
 *     (CSS-px مقیاس ۱) می‌دهد، با pinch-zoom هم می‌شود.
 *
 * هر دو در *یک* بازنویسی استایل (همان rAF داخل `useViewportVars`) اعمال
 * می‌شوند؛ پس حین باز شدن کیبورد فقط یک re-layout داریم و پرش نداریم.
 *
 * `usePreventScroll` داخلی vaul (ترفند فوکوس iOS از react-aria) هم فقط وقتی
 * `repositionInputs` روشن باشد فعال می‌شود؛ قفل صفحه همچنان توسط
 * `RemoveScroll` خود Radix انجام می‌شود (همان‌طور که در Dialog/Sheet های
 * معمولی shadcn هم هست) و چون vaul در این مسیر به `window.scrollTo` دست
 * نمی‌زند، اسکرول صفحه هم دست‌نخورده می‌ماند.
 *
 * برای رفتار قدیمی vaul می‌توان هر جا لازم شد `repositionInputs` را دوباره
 * روشن کرد؛ اما پیش‌فرض سراسری اپ «خاموش» است.
 *
 * `autoFocus={false}` هم عمداً پیش‌فرض است: vaul به‌صورت پیش‌فرض
 * `onOpenAutoFocus` را cancel می‌کند (هیچ فیلدی فوکوس نمی‌شود)؛ همان رفتار
 * قبلی حفظ می‌شود تا باز شدن شیت هرگز کیبورد را باز نکند.
 */
function Drawer({
  ...props
}: React.ComponentProps<typeof DrawerPrimitive.Root>) {
  return (
    <DrawerPrimitive.Root
      data-slot="drawer"
      repositionInputs={false}
      {...props}
    />
  );
}

function DrawerTrigger({
  ...props
}: React.ComponentProps<typeof DrawerPrimitive.Trigger>) {
  return <DrawerPrimitive.Trigger data-slot="drawer-trigger" {...props} />;
}

function DrawerPortal({
  ...props
}: React.ComponentProps<typeof DrawerPrimitive.Portal>) {
  return <DrawerPrimitive.Portal data-slot="drawer-portal" {...props} />;
}

function DrawerClose({
  ...props
}: React.ComponentProps<typeof DrawerPrimitive.Close>) {
  return <DrawerPrimitive.Close data-slot="drawer-close" {...props} />;
}

function DrawerOverlay({
  className,
  ...props
}: React.ComponentProps<typeof DrawerPrimitive.Overlay>) {
  return (
    <DrawerPrimitive.Overlay
      data-slot="drawer-overlay"
      className={cn(
        'fixed inset-0 z-50 bg-black/10 supports-backdrop-filter:backdrop-blur-xs data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0',
        className,
      )}
      {...props}
    />
  );
}

function DrawerContent({
  className,
  children,
  ref: forwardedRef,
  ...props
}: React.ComponentProps<typeof DrawerPrimitive.Content>) {
  const contentRef = React.useRef<HTMLDivElement>(null);

  const setRef = React.useCallback(
    (node: HTMLDivElement | null) => {
      contentRef.current = node;

      if (typeof forwardedRef === 'function') {
        forwardedRef(node);
      } else if (forwardedRef) {
        (forwardedRef as React.RefObject<HTMLDivElement | null>).current =
          node;
      }
    },
    [forwardedRef],
  );

  return (
    <DrawerPortal data-slot="drawer-portal">
      <DrawerOverlay />
      <DrawerPrimitive.Content
        ref={setRef}
        data-slot="drawer-content"
        // لبهٔ پایین/بالای شیت به viewport بصری قلاب می‌شود (نه layout viewport):
        //   bottom = var(--kb)  → بالای کیبورد/ناحیهٔ مرورگر
        //   top    = var(--vv-top) → زیر سرصفحهٔ بصری وقتی viewport پَن شده
        // در حالت عادی هر دو صفرند، یعنی دقیقاً همان `bottom-0`/`inset-y-0` قبلی.
        // ارتفاع هم از `overlay-fit` (`--vvh`) می‌آید تا شیت هرگز از فضای
        // قابل‌مشاهده بلندتر نشود؛ در یک re-layout با بقیه اعمال می‌شود.
        // ⚠️ ارتفاع شیت با `max-height` (overlay-fit) از بالا محدود می‌شود و
        // بدنهٔ اسکرول‌پذیر `DrawerBody` با `min-h-0`/`flex-auto` فضای
        // باقی‌مانده را می‌گیرد؛ پس هدر و فوتر هیچ‌وقت از کادر بیرون نمی‌زنند.
        className={cn(
          'group/drawer-content fixed z-50 flex h-auto min-h-0 flex-col bg-white text-sm text-popover-foreground data-[vaul-drawer-direction=bottom]:inset-x-0 data-[vaul-drawer-direction=bottom]:bottom-[var(--kb,0px)] data-[vaul-drawer-direction=bottom]:overlay-fit data-[vaul-drawer-direction=bottom]:rounded-t-xl data-[vaul-drawer-direction=bottom]:border-t data-[vaul-drawer-direction=left]:top-[var(--vv-top,0px)] data-[vaul-drawer-direction=left]:bottom-[var(--kb,0px)] data-[vaul-drawer-direction=left]:start-0 data-[vaul-drawer-direction=left]:w-3/4 data-[vaul-drawer-direction=left]:rounded-e-xl data-[vaul-drawer-direction=left]:border-e data-[vaul-drawer-direction=right]:top-[var(--vv-top,0px)] data-[vaul-drawer-direction=right]:bottom-[var(--kb,0px)] data-[vaul-drawer-direction=right]:end-0 data-[vaul-drawer-direction=right]:w-3/4 data-[vaul-drawer-direction=right]:rounded-s-xl data-[vaul-drawer-direction=right]:border-s data-[vaul-drawer-direction=top]:inset-x-0 data-[vaul-drawer-direction=top]:top-[var(--vv-top,0px)] data-[vaul-drawer-direction=top]:overlay-fit data-[vaul-drawer-direction=top]:rounded-b-xl data-[vaul-drawer-direction=top]:border-b data-[vaul-drawer-direction=left]:sm:max-w-sm data-[vaul-drawer-direction=right]:sm:max-w-sm',
          className,
        )}
        {...props}
      >
        <div className="mx-auto mt-4 hidden h-2 w-[100px] shrink-0 rounded-full bg-primary-2 group-data-[vaul-drawer-direction=bottom]/drawer-content:block" />
        <DrawerBody>{children}</DrawerBody>
      </DrawerPrimitive.Content>
    </DrawerPortal>
  );
}

function DrawerBody({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="drawer-body"
      className={cn(
        // فقط ناحیهٔ امن پایین دستگاه. ⚠️ عمداً فضای خالی به اندازهٔ کیبورد
        // اضافه نمی‌شود: پدینگ، ارتفاع ناحیهٔ *اسکرول* را بالا می‌برد و
        // `scrollIntoView` فیلد را داخل کادر می‌آورد ولی خود کادر کوتاه
        // می‌ماند؛ نتیجه «فضای خالی بزرگ در پایین» دقیقاً همان Anti-patternی
        // است که باید از آن پرهیز شود.
        'flex min-h-0 flex-auto flex-col overflow-x-hidden overflow-y-auto overscroll-contain touch-pan-y pb-[env(safe-area-inset-bottom)]',
        className,
      )}
      {...props}
    />
  );
}

function DrawerHeader({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="drawer-header"
      className={cn(
        'flex flex-col gap-0.5 p-4 group-data-[vaul-drawer-direction=bottom]/drawer-content:text-center group-data-[vaul-drawer-direction=top]/drawer-content:text-center md:gap-0.5 md:text-start',
        className,
      )}
      {...props}
    />
  );
}

function DrawerFooter({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="drawer-footer"
      className={cn('mt-auto flex flex-col gap-2 p-4', className)}
      {...props}
    />
  );
}

function DrawerTitle({
  className,
  ...props
}: React.ComponentProps<typeof DrawerPrimitive.Title>) {
  return (
    <DrawerPrimitive.Title
      data-slot="drawer-title"
      className={cn(
        'font-heading text-base font-medium text-foreground',
        className,
      )}
      {...props}
    />
  );
}

function DrawerDescription({
  className,
  ...props
}: React.ComponentProps<typeof DrawerPrimitive.Description>) {
  return (
    <DrawerPrimitive.Description
      data-slot="drawer-description"
      className={cn('text-sm text-muted-foreground', className)}
      {...props}
    />
  );
}

export {
  Drawer,
  DrawerBody,
  DrawerClose,
  DrawerContent,
  DrawerDescription,
  DrawerFooter,
  DrawerHeader,
  DrawerOverlay,
  DrawerPortal,
  DrawerTitle,
  DrawerTrigger,
};
