'use client';

import { Car } from 'lucide-react';
import { toast } from 'sonner';

import RouteActionTile from './route-action-tile';

/**
 * دکمهٔ «درخواست سفر با اسنپ» در صفحهٔ عمومی سالن (`/provider/[slug]`).
 *
 * ریشهٔ باگِ قبلی: لینک فقط `dest_lat`/`dest_lng` می‌فرستاد؛ اسنپ این
 * پارامترها را نمی‌خواند، پس اپ باز می‌شد ولی مبدأ/مقصد خالی می‌ماند.
 * اسنپ هم Deep Link رسمی برای «انتخاب مبدأ و مقصد» منتشر نکرده است، بنابراین
 * این دکمه دو کار می‌کند:
 *
 *   ۱. مقصد (مختصات `lat,lng`) هم‌زمان روی کلیپ‌بورد کپی می‌شود تا کاربر
 *      حتی اگر اسنپ مقصد را خودکار انتخاب نکرد، با یک پیست در کادر مقصد
 *      تمامش کند — این بخش در هر حالت تضمینی کار می‌کند.
 *   ۲. لینک `pre-ride` با پارامتر فرم سفر (`rideForm`) باز می‌شود تا اگر
 *      نسخهٔ وب/اپ اسنپ آن را پشتیبانی کند، مقصد بدون هیچ کاری انتخاب شود.
 *
 * مبدأ را اسنپ خودش از GPS دستگاه می‌گیرد؛ فرستادنِ «مبدأ حدسی» از سمت ما
 * یعنی انتخاب خودکارِ آدرس اشتباه برای کاربر.
 *
 * کپی عمداً `await` نمی‌شود تا پیش از ترکِ صفحه/بازشدن اپ (که ممکن است
 * تب را معلق کند) شروع شده باشد؛ خطای کلیپ‌بورد (بدون دسترسی یا مرورگر
 * قدیمی) هم بی‌صدا نادیده گرفته می‌شود، چون لینک در هر حال باز می‌شود.
 */
export default function SnappRideButton({
  href,
  destination,
  className,
}: {
  href: string;
  /** مختصات مقصد به شکل `lat,lng`؛ همان چیزی که روی کلیپ‌بورد می‌رود. */
  destination: string;
  className?: string;
}) {
  const handleClick = () => {
    if (!destination || typeof navigator === 'undefined') return;
    if (!navigator.clipboard?.writeText) return;

    navigator.clipboard.writeText(destination).then(
      () => {
        toast.success('مقصد سفر کپی شد', {
          description:
            'اگر اسنپ مقصد را خودکار انتخاب نکرد، همین مقدار را در کادر مقصد پیست کنید.',
          duration: 6000,
        });
      },
      () => {
        // دسترسی کلیپ‌بورد مسدود است؛ پیام خطا لازم نیست، لینک باز می‌شود.
      },
    );
  };

  return (
    <RouteActionTile
      href={href}
      onClick={handleClick}
      tone="snapp"
      icon={<Car size={20} />}
      title="درخواست اسنپ"
      subtitle="مقصد کپی می‌شود و اسنپ باز می‌شود"
      className={className}
    />
  );
}
