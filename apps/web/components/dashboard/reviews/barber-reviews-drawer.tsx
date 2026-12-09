'use client';

import { ChevronLeft, ChevronRight, Loader2, MessageSquareQuote, Star } from 'lucide-react';
import { useState } from 'react';

import { Button } from '@/components/ui/button';
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerHeader,
  DrawerTitle,
} from '@/components/ui/drawer';
import { Skeleton } from '@/components/ui/skeleton';
import { toFa } from '@/lib/jalali';
import { useOwnBarberReviews } from '@/services/features/barber/hooks';
import {
  resolveReviewAuthorName,
  reviewAuthorInitial,
} from '@/services/features/barber/review-author';
import type { BarberReview } from '@/services/features/barber/types';

/** تعداد نظر در هر صفحه — هم‌راستا با بک‌اند (`limit` پیش‌فرض ۱۰). */
const REVIEWS_PER_PAGE = 10;

const REVIEW_DATE_FORMAT = new Intl.DateTimeFormat('fa-IR', {
  year: 'numeric',
  month: 'long',
  day: 'numeric',
});

function formatReviewDate(iso: string | null | undefined): string {
  if (!iso) return '';
  try {
    return REVIEW_DATE_FORMAT.format(new Date(iso));
  } catch {
    return '';
  }
}

/** ستاره‌های پر/خالی — بدون هیچ منطق تصمیم‌گیری، فقط نمایش. */
function RatingStars({ rating }: { rating: number }) {
  const value = Math.max(0, Math.min(5, Number(rating) || 0));
  return (
    <span
      className="inline-flex items-center gap-0.5"
      role="img"
      aria-label={`${toFa(value)} از ۵`}
    >
      {Array.from({ length: 5 }, (_, index) => (
        <Star
          key={index}
          size={12}
          // نیم‌ستاره نداریم؛ ستاره‌ها از پایین گرد می‌شوند تا ۴.۵ بیشتر
          // از حد نشان داده نشود. (بک‌اند امتیاز صحیح ۱..۵ دارد، پس این
          // فقط برای داده‌های قدیمی/ناهمخوان است.)
          className={
            index < Math.round(value)
              ? 'fill-amber-400 text-amber-400'
              : 'text-gray-200'
          }
        />
      ))}
    </span>
  );
}

function ReviewItem({ review }: { review: BarberReview }) {
  const authorName = resolveReviewAuthorName(review.customer?.fullName);
  const comment = review.comment?.trim();

  return (
    <li className="rounded-2xl border border-gray-100 bg-white p-3.5">
      <div className="flex items-center gap-2.5">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary-2/60 text-xs font-bold text-primary">
          {reviewAuthorInitial(review.customer?.fullName)}
        </span>

        <div className="min-w-0 flex-1">
          <p className="truncate text-xs font-bold text-gray-800">
            {authorName}
          </p>
          <p className="text-[10px] text-gray-400">
            {formatReviewDate(review.createdAt)}
          </p>
        </div>

        <RatingStars rating={review.rating} />
      </div>

      {/*
        نظر می‌تواند فقط امتیاز باشد و متن نداشته باشد (فیلد اختیاری است).
        در آن حالت به‌جای یک جعبهٔ خالی، همین را صریح می‌گوییم — وگرنه
        آرایشگر فکر می‌کند متن لود نشده است.
      */}
      <p className="mt-2.5 text-xs leading-6 text-gray-600 text-justify">
        {comment || (
          <span className="text-gray-400">این مشتری فقط امتیاز داده است.</span>
        )}
      </p>
    </li>
  );
}

export function BarberReviewsDrawer({
  open,
  onOpenChange,
  rating,
  reviewCount,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** میانگین امتیازِ همین حالا نمایش‌داده‌شده در کارت، تا در سر دراور هم دیده شود. */
  rating: number | null;
  reviewCount: number;
}) {
  const [page, setPage] = useState(1);

  /*
   * مسیر «خودی»: شناسه را سرور از نشست می‌خواند، پس هیچ‌وقت ۴۰۴ِ
   * «آرایشگاه یافت نشد» نمی‌دهد — حتی وقتی پروفایل هنوز عمومی نشده.
   * دراور بسته کوئری نمی‌فرستد.
   */
  const { data, isLoading, isError, isFetching } = useOwnBarberReviews(
    { page, limit: REVIEWS_PER_PAGE },
    open,
  );

  const reviews = data?.data ?? [];
  const total = data?.pagination?.total ?? reviewCount ?? 0;
  const totalPages = Math.max(1, data?.pagination?.totalPages ?? 1);

  const handleOpenChange = (next: boolean) => {
    // بستن دراور صفحه را به ۱ برمی‌گرداند تا بار بعد از ابتدا شروع شود.
    if (!next) setPage(1);
    onOpenChange(next);
  };

  return (
    <Drawer open={open} onOpenChange={handleOpenChange}>
      <DrawerContent className="max-h-[90dvh] flex flex-col">
        <DrawerHeader className="pb-2 text-right">
          <DrawerTitle className="flex items-center justify-start gap-2">
            <MessageSquareQuote size={18} className="text-primary-600" />
            نظرهای مشتریان
          </DrawerTitle>
          <DrawerDescription>
            {total > 0 ? (
              <>
                {rating != null && (
                  <span className="font-bold text-gray-700">
                    {toFa(rating.toFixed(1))} از ۵
                  </span>
                )}
                {rating != null && ' — '}
                بر اساس {toFa(total)} نظر تاییدشده
              </>
            ) : (
              'هنوز نظری ثبت نشده است'
            )}
          </DrawerDescription>
        </DrawerHeader>

        <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-6">
          {isLoading ? (
            <ul className="space-y-2.5">
              {Array.from({ length: 3 }).map((_, index) => (
                <li
                  key={index}
                  className="rounded-2xl border border-gray-100 p-3.5"
                >
                  <div className="flex items-center gap-2.5">
                    <Skeleton className="size-8 rounded-full" />
                    <div className="flex-1 space-y-1.5">
                      <Skeleton className="h-3 w-24 rounded" />
                      <Skeleton className="h-2.5 w-16 rounded" />
                    </div>
                  </div>
                  <Skeleton className="mt-3 h-3 w-full rounded" />
                </li>
              ))}
            </ul>
          ) : isError ? (
            <p className="rounded-2xl border border-dashed border-rose-200 bg-rose-50/60 p-4 text-center text-xs text-rose-700">
              خواندن نظرها ناموفق بود. لطفاً دوباره تلاش کنید.
            </p>
          ) : reviews.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-gray-200 bg-gray-50/70 p-6 text-center">
              <MessageSquareQuote
                size={22}
                className="mx-auto text-gray-300"
              />
              <p className="mt-2 text-xs text-gray-500">
                هنوز نظری ثبت نشده است.
              </p>
              <p className="mt-1 text-[11px] text-gray-400">
                مشتریانی که نوبتشان با شما انجام شده می‌توانند امتیاز و نظر
                بدهند؛ نظرها پس از تایید ادمین همین‌جا دیده می‌شوند.
              </p>
            </div>
          ) : (
            <>
              {/*
                `isFetching` هنگام رفتن به صفحهٔ بعد روشن می‌شود ولی دادهٔ
                صفحهٔ قبل هنوز هست؛ یک نوار نازک بالای لیست نشان می‌دهد
                «در حال آمدن» است تا کاربر فکر نکند کلیکش کار نکرد.
              */}
              {isFetching && (
                <p className="mb-2 flex items-center gap-1.5 text-[11px] text-gray-400">
                  <Loader2 size={12} className="animate-spin" />
                  در حال بارگذاری...
                </p>
              )}

              <ul className="space-y-2.5">
                {reviews.map(review => (
                  <ReviewItem key={review.id} review={review} />
                ))}
              </ul>
            </>
          )}
        </div>

        {totalPages > 1 && (
          <div className="flex items-center justify-between gap-2 border-t border-gray-100 px-4 py-3">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-8 text-xs"
              onClick={() => setPage(current => Math.max(1, current - 1))}
              disabled={page <= 1 || isFetching}
              data-testid="reviews-prev-page"
            >
              <ChevronRight size={14} />
              قبلی
            </Button>

            <span className="text-[11px] text-gray-500">
              صفحهٔ {toFa(page)} از {toFa(totalPages)}
            </span>

            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-8 text-xs"
              onClick={() =>
                setPage(current => Math.min(totalPages, current + 1))
              }
              disabled={page >= totalPages || isFetching}
              data-testid="reviews-next-page"
            >
              بعدی
              <ChevronLeft size={14} />
            </Button>
          </div>
        )}
      </DrawerContent>
    </Drawer>
  );
}
