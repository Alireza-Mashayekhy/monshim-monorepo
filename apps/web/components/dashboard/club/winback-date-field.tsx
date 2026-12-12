'use client';

import {
  CalendarDays,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';
import { useMemo, useState } from 'react';

import {
  FA_MONTHS,
  FA_WEEKDAYS,
  getMonthGrid,
  gregorianToJalali,
  parseISODateLocal,
  toFa,
  toISODate,
} from '@/lib/jalali';
import { cn } from '@/lib/utils';
import {
  addJalaliMonths,
  formatPersianLong,
  isWithinSchedulingRange,
} from '@/services/features/sms-campaigns/winback-date';

export type JalaliMonthView = { jy: number; jm: number };

/**
 * انتخابگر «تاریخ دقیق شمسی» برای پیامک ترمیم.
 *
 * چرا `<input type="date">` کنار گذاشته شد؟
 *   • آن ورودی همیشه تاریخ **میلادی** مرورگر را نشان می‌داد؛ آرایشگر ایرانی
 *     باید «۲۹ آذر ۱۴۰۴» را ببیند، نه `2025-12-20`.
 *   • ظاهرش هم دستِ ما نبود (فونت/اندازه/رنگ در هر مرورگر متفاوت) و در کنار
 *     کاشی‌های میان‌بر تاریخ، ناهماهنگ دیده می‌شد.
 *
 * قرارداد داده تغییر نکرده: مقدار ورودی/خروجی همان `YYYY-MM-DD` **میلادی**
 * است (چیزی که API و cron می‌فهمند)؛ فقط نمایش و انتخاب شمسی است.
 *
 * تقویم عمداً **درجا** باز می‌شود (نه popover شناور): این پنل داخل Drawer با
 * `overflow` باز می‌شود و popover همان‌جا بریده می‌شد.
 */
export function WinbackDateField({
  value,
  onChange,
  todayIso,
  maxIso,
}: {
  /** تاریخ انتخاب‌شده به شکل `YYYY-MM-DD` میلادی؛ رشتهٔ خالی = انتخاب نشده. */
  value: string;
  onChange: (isoDate: string) => void;
  /** امروز به وقت تهران (کفِ بازه). */
  todayIso: string;
  /** سقف بازهٔ مجاز. */
  maxIso: string;
}) {
  const [open, setOpen] = useState(false);

  /**
   * ماهی که تقویم نشان می‌دهد. مبنا: تاریخ انتخاب‌شده، و اگر نبود امروز —
   * باز کردن تقویم روی «امروز» طبیعی‌ترین حالت است، نه روی ماهی که کاربر
   * دفعهٔ قبل نگاه کرده بود.
   */
  const anchorMonth = useMemo<JalaliMonthView>(() => {
    const base = isWithinSchedulingRange(value, todayIso, maxIso)
      ? value
      : todayIso;
    return gregorianToJalali(parseISODateLocal(base));
  }, [maxIso, todayIso, value]);

  /*
   * ماهِ در حال نمایش. هم‌زمان با «باز کردن» در همان رویداد کلیک از
   * `anchorMonth` پر می‌شود (نه با `useEffect`)؛ ست‌کردن state داخل افکت یک
   * رندر آبشاریِ بی‌دلیل می‌ساخت.
   */
  const [view, setView] = useState<JalaliMonthView>(anchorMonth);

  return (
    <div
      className="space-y-1.5"
      onKeyDown={event => {
        if (event.key === 'Escape') setOpen(false);
      }}
    >
      <button
        type="button"
        onClick={() => {
          if (!open) setView(anchorMonth);
          setOpen(current => !current);
        }}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label="انتخاب تاریخ ارسال (تقویم شمسی)"
        data-testid="winback-date"
        className={cn(
          'flex w-full items-center gap-2 rounded-xl border bg-white px-3 py-2.5 text-start transition',
          'focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-primary/40',
          open
            ? 'border-primary shadow-sm ring-1 ring-primary/20'
            : 'border-gray-200 hover:border-primary/50',
        )}
      >
        <CalendarDays size={16} className="shrink-0 text-primary" />
        <span
          className={cn(
            'min-w-0 flex-1 truncate text-xs font-bold',
            value ? 'text-gray-900' : 'text-gray-400',
          )}
        >
          {value ? formatPersianLong(value) : 'انتخاب تاریخ شمسی'}
        </span>
        <ChevronDown
          size={15}
          className={cn(
            'shrink-0 text-gray-400 transition-transform',
            open && 'rotate-180',
          )}
        />
      </button>

      {open && (
        <WinbackDateCalendar
          view={view}
          onViewChange={setView}
          value={value}
          onChange={isoDate => {
            onChange(isoDate);
            setOpen(false);
          }}
          todayIso={todayIso}
          maxIso={maxIso}
        />
      )}
    </div>
  );
}

/**
 * تقویم ماهانهٔ شمسی (کنترل‌شده). جدا از `WinbackDateField` است تا در
 * پیش‌نمایش/تست بتوان همان تقویم را بدون بازکردن فیلد رندر کرد.
 */
export function WinbackDateCalendar({
  view,
  onViewChange,
  value,
  onChange,
  todayIso,
  maxIso,
}: {
  view: JalaliMonthView;
  onViewChange: (view: JalaliMonthView) => void;
  value: string;
  onChange: (isoDate: string) => void;
  todayIso: string;
  maxIso: string;
}) {
  const weeks = useMemo(() => getMonthGrid(view.jy, view.jm), [view]);

  // کلید ماه برای مقایسه: jy*12 + (jm-1) — ترتیب زمانی و بدون سرریز سال.
  const monthKey = (jy: number, jm: number) => jy * 12 + (jm - 1);
  const minMonth = gregorianToJalali(parseISODateLocal(todayIso));
  const maxMonth = gregorianToJalali(parseISODateLocal(maxIso));
  const canGoPrev =
    monthKey(view.jy, view.jm) > monthKey(minMonth.jy, minMonth.jm);
  const canGoNext =
    monthKey(view.jy, view.jm) < monthKey(maxMonth.jy, maxMonth.jm);

  return (
    <div
      role="dialog"
      aria-label="تقویم انتخاب روز ارسال"
      data-testid="winback-date-calendar"
      className="rounded-xl border border-primary/20 bg-white p-2.5 shadow-xs"
    >
      <div className="mb-2 flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => onViewChange(addJalaliMonths(view.jy, view.jm, -1))}
          disabled={!canGoPrev}
          aria-label="ماه قبل"
          className="flex size-9 items-center justify-center rounded-lg bg-primary/10 text-primary transition hover:bg-primary/15 disabled:cursor-not-allowed disabled:opacity-30"
        >
          <ChevronRight size={18} />
        </button>

        <span className="text-sm font-black text-gray-900">
          {FA_MONTHS[view.jm - 1]} {toFa(view.jy)}
        </span>

        <button
          type="button"
          onClick={() => onViewChange(addJalaliMonths(view.jy, view.jm, 1))}
          disabled={!canGoNext}
          aria-label="ماه بعد"
          className="flex size-9 items-center justify-center rounded-lg bg-primary/10 text-primary transition hover:bg-primary/15 disabled:cursor-not-allowed disabled:opacity-30"
        >
          <ChevronLeft size={18} />
        </button>
      </div>

      <div className="mb-1 grid grid-cols-7">
        {FA_WEEKDAYS.map(day => (
          <span
            key={day}
            aria-hidden="true"
            className="text-center text-[10px] font-bold text-gray-400"
          >
            {day}
          </span>
        ))}
      </div>

      <div className="grid grid-cols-7 gap-1">
        {weeks.flat().map(cell => {
          const iso = toISODate(cell.date);
          const allowed =
            cell.isInMonth && isWithinSchedulingRange(iso, todayIso, maxIso);
          const selected = value === iso;
          const isToday = iso === todayIso;

          return (
            <button
              key={iso}
              type="button"
              disabled={!allowed}
              onClick={() => onChange(iso)}
              aria-current={isToday ? 'date' : undefined}
              aria-pressed={selected}
              aria-label={`${toFa(cell.jd)} ${FA_MONTHS[cell.jm - 1]} ${toFa(cell.jy)}`}
              data-testid={`winback-date-day-${iso}`}
              className={cn(
                'flex aspect-square items-center justify-center rounded-lg text-xs font-bold transition-colors',
                'focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-primary/40',
                selected
                  ? 'bg-primary text-white shadow-sm shadow-primary/25'
                  : allowed
                    ? 'text-gray-800 hover:bg-primary-2'
                    : 'cursor-not-allowed text-gray-300',
                !selected && isToday && 'ring-1 ring-primary/40',
              )}
            >
              {toFa(cell.jd)}
            </button>
          );
        })}
      </div>
    </div>
  );
}
