'use client';

import {
  CalendarClock,
  CalendarDays,
  CheckCheck,
  CircleSlash,
  Loader2,
  MessageSquare,
  Search,
  Send,
  Sparkles,
  Sun,
  TriangleAlert,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { useMemo, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { useDebounce } from '@/hooks/use-debounce';
import { useClubCustomers } from '@/services/features/club/hooks';
import {
  AUTOMATIC_SMS_PLACEHOLDERS,
  extractPlaceholders,
  renderPreview,
} from '@/services/features/sms-campaigns/automatic-types';
import {
  useAutomaticSmsSettings,
  useCreateWinbackSms,
  useUpdateAutomaticSmsSettings,
  useWinbackSmsPreview,
} from '@/services/features/sms-campaigns/hooks';
import {
  DATE_PRESETS,
  formatPersianLong,
  formatPersianShort,
  maxScheduledIso,
  tehranTodayIso,
} from '@/services/features/sms-campaigns/winback-date';

const MAX_RECIPIENTS = 100;

/**
 * پنل «پیامک ترمیم».
 *
 * دو بخش دارد:
 * ۱. **تنظیم خودکار ماهانه:** یک روز در ماه + بازهٔ «چند روز نیامده»؛
 *    در آن روز خودکار برای واجدها می‌رود.
 * ۲. **ارسال دستی با تاریخ:** مشتریان را انتخاب کن، واجدها را ببین و
 *    ثبت کن (بعد از تأیید ادمین می‌رود).
 *
 * ⚠️ نکتهٔ طراحی: مشتریِ «تازه‌آمده» در فهرست انتخاب **غیرفعال** نشان
 * داده می‌شود، نه اینکه پنهان شود. پنهان‌کردن باعث می‌شد آرایشگر فکر کند
 * مشتری از باشگاه حذف شده؛ غیرفعال نشان‌دادن با دلیل («۲ روز پیش آمده»)
 * همان چیزی است که جلوی «چرا برای او نرفت؟» را می‌گیرد.
 */
export function WinbackSmsPanel() {
  const settings = useAutomaticSmsSettings();
  const update = useUpdateAutomaticSmsSettings();
  const createWinback = useCreateWinbackSms();

  const [search, setSearch] = useState('');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [minDays, setMinDays] = useState<number | null>(null);
  const [draftMessage, setDraftMessage] = useState<string | null>(null);
  const [scheduledOn, setScheduledOn] = useState<string>('');

  const debouncedSearch = useDebounce(search, 400);
  const customers = useClubCustomers({
    limit: MAX_RECIPIENTS,
    ...(debouncedSearch.trim() ? { search: debouncedSearch.trim() } : {}),
  });
  const list = useMemo(() => customers.data?.data ?? [], [customers.data]);

  // تاریخ «امروز» به وقت تهران — نه وقت مرورگر؛ ممکن است کاربر خارج باشد.
  const todayIso = useMemo(() => tehranTodayIso(), []);
  const dateCeiling = useMemo(() => maxScheduledIso(todayIso), [todayIso]);

  const effectiveMinDays = minDays ?? settings.data?.winbackMinDays ?? 60;
  const effectiveMessage =
    draftMessage ?? settings.data?.winbackMessage ?? '';

  /*
   * انتخاب‌ها به‌صورت یک رشتهٔ پایدار (`a,b,c`) در state می‌مانند، نه
   * آرایه. چرا؟ `useMemo` با وابستگی `[...selectedIds]` در هر رندر یک
   * آرایهٔ تازه می‌سازد و memo بی‌اثر می‌شود؛ بدتر، لینتر آن را به‌درستی
   * به‌عنوان وابستگی غیرقابل‌تحلیل رد می‌کند. رشته هم ارزان است و هم
   * مقایسه‌اش قابل‌اتکا.
   */
  const selectedKey = useMemo(
    () => [...selectedIds].sort().join(','),
    [selectedIds],
  );

  const previewDto = useMemo(
    () => ({
      customerIds: selectedKey ? selectedKey.split(',') : [],
      minDaysSinceLastVisit: effectiveMinDays,
      message: effectiveMessage,
    }),
    [selectedKey, effectiveMinDays, effectiveMessage],
  );

  const preview = useWinbackSmsPreview(previewDto, selectedIds.size > 0);

  const eligibleIds = useMemo(() => {
    const map = new Map(
      (preview.data?.recipients ?? []).map(r => [
        r.customerId,
        r.exclusionReason,
      ]),
    );
    return map;
  }, [preview.data]);

  const toggle = (id: string) => {
    setSelectedIds(previous => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else if (next.size < MAX_RECIPIENTS) next.add(id);
      return next;
    });
  };

  const selectEligibleOnly = () => {
    if (!preview.data) return;
    setSelectedIds(
      new Set(
        preview.data.recipients
          .filter(r => !r.exclusionReason)
          .map(r => r.customerId),
      ),
    );
  };

  const eligibleCount = preview.data?.eligibleCount ?? 0;
  const excludedCount = preview.data?.excludedCount ?? 0;
  const cost = preview.data?.smsCost ?? 0;
  const remaining = preview.data?.smsRemaining ?? null;
  const notEnough = remaining !== null && cost > remaining;

  const canSubmit =
    eligibleCount > 0 &&
    !notEnough &&
    effectiveMessage.trim().length >= 5 &&
    Boolean(scheduledOn) &&
    !createWinback.isPending;

  const handleSubmit = () => {
    if (!canSubmit) return;
    createWinback.mutate(
      { ...previewDto, scheduledOn },
      {
        onSuccess: () => {
          setSelectedIds(new Set());
          setScheduledOn('');
        },
      },
    );
  };

  const placeholders = AUTOMATIC_SMS_PLACEHOLDERS.winback.map(p => ({
    ...p,
    used: extractPlaceholders(effectiveMessage).includes(p.key),
  }));

  if (settings.isLoading) {
    return (
      <div className="space-y-3" aria-busy>
        <Skeleton className="h-28 rounded-2xl" />
        <Skeleton className="h-40 rounded-2xl" />
      </div>
    );
  }

  const autoEnabled = settings.data?.winbackEnabled ?? false;

  return (
    <div className="space-y-4 pb-2">
      {/* ── تنظیم خودکار ماهانه ── */}
      <section className="rounded-2xl border border-primary/20 bg-primary-2/40 p-4 space-y-3">
        <label className="flex items-start gap-3 cursor-pointer">
          <Switch
            checked={autoEnabled}
            onCheckedChange={checked =>
              update.mutate({ winbackEnabled: checked })
            }
            disabled={update.isPending}
            aria-label="فعال‌سازی پیامک ترمیم خودکار"
            data-testid="winback-switch"
          />
          <span className="flex-1">
            <span className="flex items-center gap-1.5 text-sm font-black text-gray-900">
              <Sparkles size={16} className="text-primary-600" />
              ترمیم خودکار ماهانه
            </span>
            <span className="mt-1 block text-xs leading-6 text-muted-foreground">
              در روز انتخابی هر ماه، برای مشتریانی که مدت‌ها نیامده‌اند
              به‌صورت خودکار پیامک می‌رود.
            </span>
          </span>
        </label>

        <div className="grid grid-cols-2 gap-2">
          <label className="rounded-xl border border-gray-200 bg-white p-2.5">
            <span className="flex items-center gap-1.5 text-[11px] font-medium text-gray-500">
              <CalendarDays size={12} />
              روز ماه
            </span>
            <select
              value={settings.data?.winbackDayOfMonth ?? 1}
              onChange={event =>
                update.mutate({ winbackDayOfMonth: Number(event.target.value) })
              }
              className="mt-1 w-full bg-transparent text-sm font-bold text-gray-900 outline-none"
              aria-label="روز ماه برای اجرای ترمیم"
              data-testid="winback-day"
            >
              {Array.from({ length: 28 }, (_, index) => index + 1).map(day => (
                <option key={day} value={day}>
                  {day.toLocaleString('fa-IR')}
                </option>
              ))}
            </select>
          </label>

          <label className="rounded-xl border border-gray-200 bg-white p-2.5">
            <span className="flex items-center gap-1.5 text-[11px] font-medium text-gray-500">
              <UserCheck size={12} />
              حداقل بی‌خبری
            </span>
            <select
              value={effectiveMinDays}
              onChange={event => setMinDays(Number(event.target.value))}
              className="mt-1 w-full bg-transparent text-sm font-bold text-gray-900 outline-none"
              aria-label="حداقل روزهای نیامدن"
              data-testid="winback-min-days"
            >
              {[30, 45, 60, 90, 120, 180, 365].map(days => (
                <option key={days} value={days}>
                  {days.toLocaleString('fa-IR')} روز
                </option>
              ))}
            </select>
          </label>
        </div>

        {effectiveMinDays !== (settings.data?.winbackMinDays ?? 60) && (
          <Button
            size="sm"
            variant="outline"
            className="w-full"
            onClick={() => update.mutate({ winbackMinDays: effectiveMinDays })}
            disabled={update.isPending}
          >
            ذخیرهٔ بازهٔ {effectiveMinDays.toLocaleString('fa-IR')} روزه
          </Button>
        )}
      </section>

      {/* ── انتخاب مشتریان ── */}
      <section className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <h3 className="flex items-center gap-1.5 text-sm font-bold text-gray-900">
            <Users size={15} className="text-primary-600" />
            انتخاب مشتریان
            <span className="text-primary-600" data-testid="winback-selected">
              ({selectedIds.size.toLocaleString('fa-IR')})
            </span>
          </h3>
          {eligibleCount > 0 && eligibleCount !== selectedIds.size && (
            <button
              type="button"
              onClick={selectEligibleOnly}
              className="text-xs font-medium text-primary-700 hover:underline"
              data-testid="select-eligible"
            >
              انتخاب واجدها ({eligibleCount.toLocaleString('fa-IR')})
            </button>
          )}
        </div>

        <div className="relative">
          <Search
            size={15}
            className="pointer-events-none absolute end-3 top-1/2 -translate-y-1/2 text-gray-400"
          />
          <Input
            value={search}
            onChange={event => setSearch(event.target.value)}
            placeholder="جستجو در نام یا شماره..."
            className="pe-9"
            aria-label="جستجوی مشتریان"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch('')}
              className="absolute start-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600"
              aria-label="پاک کردن جستجو"
            >
              <X size={14} />
            </button>
          )}
        </div>

        <div className="max-h-64 divide-y overflow-y-auto rounded-xl border">
          {customers.isLoading ? (
            <div className="space-y-2 p-3" aria-busy>
              <Skeleton className="h-6 rounded" />
              <Skeleton className="h-6 rounded" />
            </div>
          ) : list.length === 0 ? (
            <p className="p-4 text-center text-xs text-gray-500">
              مشتری‌ای پیدا نشد.
            </p>
          ) : (
            list.map(customer => {
              const selected = selectedIds.has(customer.id);
              const reason = eligibleIds.get(customer.id);
              const known = eligibleIds.has(customer.id);
              const blocked = known && Boolean(reason);

              return (
                <label
                  key={customer.id}
                  className={`flex items-center gap-3 px-3 py-2.5 ${
                    blocked
                      ? 'cursor-not-allowed opacity-60'
                      : 'cursor-pointer hover:bg-gray-50'
                  }`}
                  data-testid="winback-customer-row"
                  data-blocked={blocked ? 'true' : 'false'}
                >
                  <input
                    type="checkbox"
                    checked={selected}
                    onChange={() => toggle(customer.id)}
                    className="size-4 rounded border-gray-300 accent-primary-600"
                    data-testid="winback-customer-checkbox"
                  />
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate text-xs font-bold text-gray-800">
                      {customer.fullName}
                    </span>
                    <span className="text-[11px] text-gray-500" dir="ltr">
                      {customer.phone}
                    </span>
                  </span>
                  {blocked ? (
                    <span className="shrink-0 rounded-full bg-gray-100 px-2 py-0.5 text-[10px] font-medium text-gray-500">
                      {reason}
                    </span>
                  ) : selected ? (
                    <CheckCheck
                      size={14}
                      className="shrink-0 text-emerald-600"
                    />
                  ) : null}
                </label>
              );
            })
          )}
        </div>

        {selectedIds.size > 0 && preview.isLoading && (
          <p className="flex items-center gap-1.5 text-[11px] text-gray-500">
            <Loader2 size={12} className="animate-spin" />
            در حال بررسی آخرین مراجعهٔ مشتریان...
          </p>
        )}

        {selectedIds.size > 0 && !preview.isLoading && (
          <div className="flex flex-wrap items-center gap-2 text-[11px]">
            <span className="rounded-full bg-emerald-50 px-2 py-0.5 font-bold text-emerald-700">
              {eligibleCount.toLocaleString('fa-IR')} واجد
            </span>
            {excludedCount > 0 && (
              <span className="flex items-center gap-1 rounded-full bg-gray-100 px-2 py-0.5 font-medium text-gray-600">
                <CircleSlash size={10} />
                {excludedCount.toLocaleString('fa-IR')} حذف می‌شود — دلیل هر
                ردیف کنارش نوشته شده
              </span>
            )}
            <span className="text-gray-500">
              {cost.toLocaleString('fa-IR')} پیامک از سهمیه کم می‌شود
            </span>
          </div>
        )}

        {notEnough && (
          <p
            className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs leading-6 text-rose-700"
            role="alert"
          >
            <TriangleAlert size={14} className="mt-1 shrink-0" />
            <span>
              سهمیه کافی نیست: {cost.toLocaleString('fa-IR')} پیامک لازم است و{' '}
              {remaining === null
                ? 'اشتراک پیامکی فعالی ندارید'
                : `${remaining.toLocaleString('fa-IR')} باقی مانده`}
              .
            </span>
          </p>
        )}
      </section>

      {/* ── تاریخ ارسال ── */}
      <section className="space-y-2">
        <h3 className="flex items-center gap-1.5 text-sm font-bold text-gray-900">
          <CalendarClock size={15} className="text-primary-600" />
          چه روزی ارسال شود؟
        </h3>

        <div className="rounded-2xl border border-primary/25 bg-gradient-to-br from-primary-2 to-white p-3">
          <div className="grid grid-cols-2 gap-2">
            {DATE_PRESETS.map(preset => {
              const iso = preset.build(todayIso);
              const active = scheduledOn === iso;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => setScheduledOn(iso)}
                  className={`rounded-xl border px-2 py-2 text-[11px] font-bold transition-all ${
                    active
                      ? 'border-primary-500 bg-primary-600 text-white shadow-sm'
                      : 'border-gray-200 bg-white text-gray-600 hover:border-primary/50'
                  }`}
                  data-testid={`date-preset-${preset.id}`}
                >
                  {preset.label}
                  <span
                    className={`mt-0.5 block text-[10px] font-medium ${
                      active ? 'text-white/80' : 'text-gray-400'
                    }`}
                  >
                    {formatPersianShort(iso)}
                  </span>
                </button>
              );
            })}
          </div>

          <label className="mt-2 flex items-center gap-2 rounded-xl border border-gray-200 bg-white px-3 py-2">
            <span className="shrink-0 text-[11px] font-medium text-gray-500">
              یا تاریخ دقیق:
            </span>
            <input
              type="date"
              value={scheduledOn}
              min={todayIso}
              max={dateCeiling}
              onChange={event => setScheduledOn(event.target.value)}
              className="min-w-0 flex-1 bg-transparent text-xs font-bold text-gray-900 outline-none"
              aria-label="تاریخ ارسال پیامک ترمیم"
              data-testid="winback-date"
            />
          </label>

          <p className="mt-2 flex items-center gap-1.5 text-[10.5px] leading-5 text-gray-500">
            <Sun size={11} className="shrink-0 text-amber-500" />
            {scheduledOn
              ? `ارسال در ${formatPersianLong(scheduledOn)}، ساعت ۹ صبح — بدون نیاز به تأیید ادمین.`
              : 'یک روز انتخاب کنید؛ پیامک آن روز ساعت ۹ صبح تهران خودکار می‌رود.'}
          </p>
        </div>
      </section>

      {/* ── متن ── */}
      <section className="space-y-2">
        <h3 className="flex items-center gap-1.5 text-sm font-bold text-gray-900">
          <MessageSquare size={15} className="text-primary-600" />
          متن پیامک ترمیم
        </h3>
        <Textarea
          value={effectiveMessage}
          onChange={event => setDraftMessage(event.target.value)}
          rows={3}
          maxLength={500}
          placeholder="مثلاً: {{customerName}} عزیز، دلمان برایت تنگ شده! آخرین مراجعه‌ات {{lastVisit}} بود."
          aria-label="متن پیامک ترمیم"
          data-testid="winback-message"
        />
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] text-muted-foreground">
            افزودن متغیر:
          </span>
          {placeholders.map(p => (
            <button
              key={p.key}
              type="button"
              onClick={() =>
                setDraftMessage(`${effectiveMessage}{{${p.key}}}`)
              }
              className={`rounded-full border px-2 py-0.5 text-[11px] font-medium transition-colors ${
                p.used
                  ? 'border-primary/40 bg-primary-2 text-primary-700'
                  : 'border-gray-200 text-gray-600 hover:border-primary/40 hover:bg-primary-2/50'
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>
        <div className="rounded-xl border border-gray-200 p-3">
          <p className="mb-1 text-[11px] font-medium text-gray-500">
            پیش‌نمایش برای «سارا»
          </p>
          <p className="text-xs leading-6 text-gray-800 whitespace-pre-wrap">
            {renderPreview(effectiveMessage, {
              customerName: 'سارا',
              salonName: 'سالن شما',
              lastVisit: '۱۴۰۴/۰۵/۱۲',
            })}
          </p>
        </div>
        {draftMessage !== null &&
          draftMessage !== settings.data?.winbackMessage && (
            <Button
              size="sm"
              variant="outline"
              className="w-full"
              onClick={() =>
                update.mutate(
                  { winbackMessage: draftMessage },
                  { onSuccess: () => setDraftMessage(null) },
                )
              }
              disabled={update.isPending}
            >
              ذخیرهٔ این متن به‌عنوان متن پیش‌فرض
            </Button>
          )}
      </section>

      {/* ── ارسال ── */}
      <Button
        className="w-full gap-2"
        onClick={handleSubmit}
        disabled={!canSubmit}
        data-testid="submit-winback"
      >
        {createWinback.isPending ? (
          <Loader2 size={16} className="animate-spin" />
        ) : (
          <Send size={16} />
        )}
        {scheduledOn
          ? `زمان‌بندی برای ${eligibleCount.toLocaleString('fa-IR')} مشتری — ${formatPersianShort(scheduledOn)}`
          : `زمان‌بندی ارسال (${eligibleCount.toLocaleString('fa-IR')} مشتری)`}
      </Button>

      <p className="rounded-xl bg-gray-50 p-3 text-[11px] leading-6 text-gray-500">
        مشتریانی که در بازهٔ انتخابی مراجعه کرده‌اند خودکار از فهرست حذف
        می‌شوند تا پیامک بی‌مورد نرود. هر مشتری برای همان روز فقط یک‌بار
        زمان‌بندی می‌شود، حتی اگر دوباره ثبت کنید.
      </p>
    </div>
  );
}
