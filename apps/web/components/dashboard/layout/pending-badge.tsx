'use client';

import { pendingBadgeLabel } from '@/lib/pending-badge';
import { cn } from '@/lib/utils';

interface Props {
  count: number;
  /** روی پس‌زمینهٔ پررنگ (آیتم فعال منو، تب انتخاب‌شده) */
  onStrong?: boolean;
  /** اندازهٔ ریز برای منوی پایین موبایل */
  size?: 'sm' | 'md';
  className?: string;
}

/**
 * بدجِ عددیِ «نوبت‌های در انتظار تایید».
 *
 * یک کامپوننت مشترک، چون همین عدد در سایدبار دسکتاپ، نوار پایین موبایل، منوی
 * «بیشتر» و تب صفحهٔ نوبت‌ها نمایش داده می‌شود؛ اختلاف ظاهری بین این‌ها
 * کاربر را گمراه می‌کند که کدام عدد معتبر است.
 *
 * `aria-hidden` نیست: عدد برای صفحه‌خوان هم معنادار است، بنابراین روی خودِ
 * متن بدج یک `aria-label` توصیفی می‌گذاریم و متن بصری «۳» را برای صفحه‌خوان
 * با آن جایگزین می‌کنیم.
 */
export default function PendingBadge({
  count,
  onStrong = false,
  size = 'md',
  className,
}: Props) {
  if (count <= 0) return null;

  // قاعدهٔ متن/سقف در `lib/pending-badge.ts` است تا تست‌پذیر باشد.
  const { label, description } = pendingBadgeLabel(count);

  return (
    <span
      aria-label={description}
      className={cn(
        'inline-flex shrink-0 items-center justify-center rounded-full font-black leading-none tabular-nums',
        size === 'sm'
          ? 'h-4 min-w-4 px-1 text-[9px]'
          : 'h-5 min-w-5 px-1.5 text-[10px]',
        onStrong ? 'bg-white/25 text-white' : 'bg-rose-500 text-white',
        className,
      )}
    >
      {label}
    </span>
  );
}
