import type { ReactNode } from 'react';

import { cn } from '@/lib/utils';

/**
 * کاشیِ اکشنِ «مسیریابی/درخواست سفر» در صفحهٔ عمومی سالن
 * (`/provider/[slug]`).
 *
 * چرا کامپوننت جدا؟
 *   • دکمه‌های گوگل‌مپ و اسنپ باید **دقیقاً** یک ظاهر داشته باشند؛ کپی‌کردن
 *     کلاس‌ها در دو جا یعنی اولین تغییرِ ظاهر، دو تکه‌ی ناهماهنگ می‌سازد.
 *   • دکمهٔ اسنپ علاوه بر لینک، رفتار سمت کلاینت دارد (کپی مقصد + توست)، پس
 *     در `snapp-ride-button.tsx` به‌صورت کلاینت رندر می‌شود و همین کاشی را
 *     ایمپورت می‌کند. این فایل خودش دایرکتیو `'use client'` ندارد تا هم در
 *     Server Component و هم در Client Component قابل استفاده باشد.
 *
 * اندازه‌ها عمداً بزرگ‌اند (ارتفاع حداقل ۷۶px، آیکون ۴۴px، عنوان ۱۵px):
 * این دو دکمه آخرین قدمِ کاربر پیش از ترکِ سایت‌اند و باید راحت و واضح
 * دیده و لمس شوند — نسخهٔ قبلی با `h-12` و عنوانِ بلندِ یک‌خطی، متن را
 * می‌شکست و کوچک به نظر می‌رسید.
 */
export type RouteActionTone = 'primary' | 'snapp';

const TONE_STYLES: Record<
  RouteActionTone,
  {
    base: string;
    icon: string;
    title: string;
    subtitle: string;
  }
> = {
  primary: {
    base: 'bg-primary text-white shadow-lg shadow-primary/20 ring-1 ring-primary/30 hover:bg-primary/92 hover:shadow-primary/25',
    icon: 'bg-white/15 text-white',
    title: 'text-white',
    subtitle: 'text-white/80',
  },
  snapp: {
    base: 'bg-emerald-50 text-emerald-950 ring-1 ring-emerald-200 hover:bg-emerald-100/80 hover:ring-emerald-300 shadow-xs',
    icon: 'bg-white text-emerald-600 shadow-xs',
    title: 'text-emerald-950',
    subtitle: 'text-emerald-800/75',
  },
};

const BASE_CLASS =
  'group flex min-h-19 w-full items-center gap-3 rounded-2xl px-3.5 py-3.5 text-start transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-primary/40';

export default function RouteActionTile({
  href,
  onClick,
  tone,
  icon,
  title,
  subtitle,
  className,
}: {
  href: string;
  onClick?: () => void;
  tone: RouteActionTone;
  icon: ReactNode;
  title: string;
  subtitle?: string;
  className?: string;
}) {
  const styles = TONE_STYLES[tone];

  const content = (
    <>
      <span
        aria-hidden="true"
        className={cn(
          'flex size-11 shrink-0 items-center justify-center rounded-xl transition-transform group-hover:scale-105',
          styles.icon,
        )}
      >
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <span
          className={cn(
            'block text-[15px] font-black leading-6 sm:text-base',
            styles.title,
          )}
        >
          {title}
        </span>
        {subtitle && (
          <span
            className={cn(
              'mt-0.5 block text-[11px] font-semibold leading-5 sm:text-xs',
              styles.subtitle,
            )}
          >
            {subtitle}
          </span>
        )}
      </span>
    </>
  );

  return (
    <a
      href={href}
      onClick={onClick}
      target="_blank"
      rel="noopener noreferrer"
      className={cn(BASE_CLASS, styles.base, className)}
    >
      {content}
    </a>
  );
}
