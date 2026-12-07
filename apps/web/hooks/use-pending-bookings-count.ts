'use client';

import { useBarberBookings } from '@/services/features/booking/hooks';

/**
 * تعداد نوبت‌هایی که منتظر تصمیم آرایشگر هستند («در انتظار تایید»).
 *
 * چرا یک هوک مشترک؟ همین عدد در سه جای داشبورد دیده می‌شود و همه باید یک
 * مقدار و یک منبع داشته باشند:
 *   • بدج آیتم «نوبت‌ها» در سایدبار دسکتاپ و نوار پایین موبایل،
 *   • بدج تب «در انتظار تایید» در صفحهٔ نوبت‌ها،
 *   • کارت خلاصهٔ بالای همان صفحه.
 *
 * همهٔ این‌ها از **همان کلید کش** (`barber-bookings` با پارامترهای یکسان)
 * می‌خوانند، پس React Query یک درخواست می‌زند و بعد از تایید/رد یک نوبت،
 * `invalidateQueries(['barber-bookings'])` هر سه را با هم صفر/به‌روز می‌کند.
 *
 * چرا عدد فقط با تایید/رد صفر می‌شود؟ چون تا نوبت از حالت `pending` بیرون
 * نرود کارِ انجام‌نشده است؛ صرفِ باز کردن صفحه نباید آن را «انجام‌شده» جلوه
 * بدهد.
 */
export const PENDING_BOOKINGS_QUERY_PARAMS = {
  status: 'pending',
  limit: 100,
} as const;

export function usePendingBookingsCount(enabled = true) {
  const { data, isLoading } = useBarberBookings(
    { ...PENDING_BOOKINGS_QUERY_PARAMS },
    // آیتم‌های دیگر منو نباید درخواست نوبت‌ها بزنند.
    enabled,
  );

  return {
    count: data?.data?.length ?? 0,
    isLoading,
  };
}
