'use client';

import {
  Cake,
  CalendarClock,
  Check,
  Loader2,
  MessageSquare,
  Phone,
  Sun,
  TriangleAlert,
  UserX,
} from 'lucide-react';
import { useMemo, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import {
  AUTOMATIC_SMS_PLACEHOLDERS,
  extractPlaceholders,
  renderPreview,
} from '@/services/features/sms-campaigns/automatic-types';
import {
  useAutomaticSmsSettings,
  useBirthdaySmsPreview,
  useUpdateAutomaticSmsSettings,
} from '@/services/features/sms-campaigns/hooks';

/**
 * پنل «پیامک تولد» — تنظیم متن، فعال‌سازی و دیدن متولدین امروز.
 *
 * عمداً یک تصمیم مهم را در رابط کاربری قابل‌دیدن کرده‌ایم: کسانی که
 * تاریخ تولد ندارند **بی‌صدا** از قابلیت جا می‌مانند. شمارندهٔ
 * «بدون تاریخ تولد» با رنگ هشدار کنار تعداد «متولدین امروز» نمایش داده
 * می‌شود تا آرایشگر بداند چرا رقم کوچک است.
 */
export function BirthdaySmsPanel() {
  const { data: settings, isLoading } = useAutomaticSmsSettings();
  const preview = useBirthdaySmsPreview();
  const update = useUpdateAutomaticSmsSettings();

  const [draft, setDraft] = useState<string | null>(null);
  const [showPlaceholderHelp, setShowPlaceholderHelp] = useState(false);

  const message = draft ?? settings?.birthdayMessage ?? '';
  const placeholders = useMemo(
    () =>
      AUTOMATIC_SMS_PLACEHOLDERS.birthday.map(p => ({
        ...p,
        used: extractPlaceholders(message).includes(p.key),
      })),
    [message],
  );

  const dirty = draft !== null && draft !== settings?.birthdayMessage;

  const insertPlaceholder = (key: string) => {
    setDraft(`${message}{{${key}}}`);
  };

  const handleSave = () => {
    if (!dirty) return;
    update.mutate(
      { birthdayMessage: draft ?? message },
      { onSuccess: () => setDraft(null) },
    );
  };

  if (isLoading) {
    return (
      <div className="space-y-3" aria-busy>
        <Skeleton className="h-24 rounded-2xl" />
        <Skeleton className="h-40 rounded-2xl" />
      </div>
    );
  }

  const enabled = settings?.birthdayEnabled ?? false;
  // ساعت ارسال از سرور می‌آید (پیش‌فرض ۹ صبح تهران) — هرگز هاردکد نشود.
  const sendHourLabel = (settings?.sendHour ?? 9).toLocaleString('fa-IR', {
    useGrouping: false,
  });
  const eligible = preview.data?.eligibleCount ?? 0;
  const smsCost = preview.data?.smsCost ?? 0;
  const remaining = preview.data?.smsRemaining ?? null;
  const notEnoughQuota =
    remaining !== null && smsCost > 0 && remaining < smsCost;

  return (
    <div className="space-y-4 pb-2">
      {/* ── کارت فعال‌سازی ── */}
      <section className="rounded-2xl border border-primary/20 bg-primary-2/40 p-4">
        <label className="flex items-start gap-3 cursor-pointer">
          <Switch
            checked={enabled}
            onCheckedChange={checked =>
              update.mutate({ birthdayEnabled: checked })
            }
            disabled={update.isPending}
            aria-label="فعال‌سازی پیامک تولد"
            data-testid="birthday-switch"
          />
          <span className="flex-1">
            <span className="flex items-center gap-1.5 text-sm font-black text-gray-900">
              <Cake size={16} className="text-primary-600" />
              پیامک تولد فعال باشد
            </span>
            <span className="mt-1 block text-xs leading-6 text-muted-foreground">
              {`هر روز ساعت ${sendHourLabel}:۰۰ صبح، برای مشتریانی که امروز تولدشان است به‌صورت خودکار پیامک می‌رود. هر مشتری در هر سال فقط `}
              <b>یک</b>
              {` پیامک می‌گیرد.`}
            </span>
          </span>
        </label>
      </section>

      {/* ── آمار امروز ── */}
      <section className="grid grid-cols-2 gap-2">
        <StatTile
          icon={<Cake size={15} />}
          label="تولد امروز"
          value={
            preview.isLoading ? '…' : eligible.toLocaleString('fa-IR')
          }
          tone={eligible > 0 ? 'success' : 'muted'}
          testId="birthday-today-count"
        />
        <StatTile
          icon={<Phone size={15} />}
          label="سهمیهٔ پیامک"
          value={
            remaining === null ? 'نامعلوم' : remaining.toLocaleString('fa-IR')
          }
          tone={notEnoughQuota ? 'danger' : 'muted'}
          testId="birthday-quota"
        />
      </section>

      {notEnoughQuota && (
        <p
          className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs leading-6 text-rose-700"
          role="alert"
        >
          <TriangleAlert size={14} className="mt-1 shrink-0" />
          <span>
            سهمیهٔ پیامک شما برای ارسال تولدِ امروز کافی نیست (
            {smsCost.toLocaleString('fa-IR')} پیامک لازم است،{' '}
            {remaining.toLocaleString('fa-IR')} باقی مانده). با تمدید اشتراک
            پیامکی، ارسال فردا از سر گرفته می‌شود.
          </span>
        </p>
      )}

      {/* ── هشدار «بدون تاریخ تولد» ── */}
      {(preview.data?.excludedCount ?? 0) > 0 && (
        <p className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs leading-6 text-amber-800">
          <UserX size={14} className="mt-1 shrink-0" />
          <span>
            {preview.data!.excludedCount.toLocaleString('fa-IR')} مشتری از این
            قابلیت جا می‌مانند؛ بیشترشان <b>تاریخ تولد ثبت‌شده ندارند</b>.
            برای فعال‌شدن پیامک‌شان، از صفحهٔ باشگاه مشتریان ویرایششان کنید.
          </span>
        </p>
      )}

      {/* ── متن پیامک ── */}
      <section className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-gray-900">متن پیامک</h3>
          <button
            type="button"
            onClick={() => setShowPlaceholderHelp(v => !v)}
            className="text-xs font-medium text-primary-700 hover:underline"
          >
            {showPlaceholderHelp ? 'بستن راهنما' : 'متغیرها چطور کار می‌کنند؟'}
          </button>
        </div>

        <Textarea
          value={message}
          onChange={event => setDraft(event.target.value)}
          rows={3}
          maxLength={500}
          placeholder="مثلاً: {{customerName}} عزیز، تولدت مبارک!"
          aria-label="متن پیامک تولد"
          data-testid="birthday-message"
        />

        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] text-muted-foreground">
            افزودن متغیر:
          </span>
          {placeholders.map(p => (
            <button
              key={p.key}
              type="button"
              onClick={() => insertPlaceholder(p.key)}
              className={`rounded-full border px-2 py-0.5 text-[11px] font-medium transition-colors ${
                p.used
                  ? 'border-primary/40 bg-primary-2 text-primary-700'
                  : 'border-gray-200 text-gray-600 hover:border-primary/40 hover:bg-primary-2/50'
              }`}
              data-testid={`placeholder-${p.key}`}
            >
              {p.label}
              {p.used && <Check size={10} className="ms-0.5 inline" />}
            </button>
          ))}
        </div>

        {showPlaceholderHelp && (
          <div className="rounded-xl border border-gray-200 bg-gray-50 p-3 text-[11px] leading-6 text-gray-600">
            هر متغیر با مقدار همان مشتری جای‌گذاری می‌شود؛ مثلاً{' '}
            <code className="rounded bg-white px-1 font-mono">{`{{customerName}}`}</code>{' '}
            برای «سارا» به «سارا» تبدیل می‌شود. متغیر ناشناخته (مثل{' '}
            <code className="rounded bg-white px-1 font-mono">{`{{نام}}`}</code>)
            ذخیره نمی‌شود.
          </div>
        )}

        {/* پیش‌نمایش زنده */}
        <div className="rounded-xl border border-gray-200 p-3">
          <p className="mb-1 flex items-center gap-1.5 text-[11px] font-medium text-gray-500">
            <MessageSquare size={12} />
            پیش‌نمایش برای «سارا»
          </p>
          <p className="text-xs leading-6 text-gray-800 whitespace-pre-wrap">
            {renderPreview(message, {
              customerName: 'سارا',
              salonName: 'سالن شما',
            })}
          </p>
        </div>

        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] text-muted-foreground">
            {message.length.toLocaleString('fa-IR')}/۵۰۰
          </span>
          <Button
            size="sm"
            onClick={handleSave}
            disabled={!dirty || update.isPending || message.trim().length < 5}
            data-testid="save-birthday-message"
          >
            {update.isPending && <Loader2 size={14} className="animate-spin" />}
            ذخیرهٔ متن
          </Button>
        </div>
      </section>

      {/* ── فهرست متولدین امروز ── */}
      <section className="space-y-2">
        <h3 className="flex items-center gap-1.5 text-sm font-bold text-gray-900">
          <CalendarClock size={15} className="text-primary-600" />
          متولدین امروز
        </h3>

        {preview.isLoading ? (
          <Skeleton className="h-16 rounded-xl" />
        ) : (preview.data?.recipients.filter(r => !r.exclusionReason).length ??
            0) === 0 ? (
          <div className="rounded-xl border border-dashed border-gray-200 p-4 text-center text-xs text-gray-500">
            امروز تولد هیچ‌کدام از مشتری‌ها نیست.
            <span className="mt-1 block text-[11px] text-gray-400">
              هر روز صبح همین‌جا متولدین آن روز را می‌بینید.
            </span>
          </div>
        ) : (
          <ul className="divide-y overflow-hidden rounded-xl border">
            {preview.data!.recipients
              .filter(r => !r.exclusionReason)
              .map(recipient => (
                <li
                  key={recipient.customerId}
                  className="flex items-start gap-2.5 p-3"
                  data-testid="birthday-recipient"
                >
                  <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-rose-50 text-xs font-bold text-rose-600">
                    {recipient.fullName.trim().charAt(0)}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-xs font-bold text-gray-800">
                      {recipient.fullName}
                    </span>
                    <span
                      className="block text-[11px] text-gray-500"
                      dir="ltr"
                    >
                      {recipient.phone}
                    </span>
                  </span>
                  <span className="shrink-0 rounded-full bg-rose-50 px-2 py-0.5 text-[10px] font-bold text-rose-600">
                    🎂 امروز
                  </span>
                </li>
              ))}
          </ul>
        )}
      </section>

      <p className="flex items-start gap-2 rounded-xl bg-gray-50 p-3 text-[11px] leading-6 text-gray-500">
        <Sun size={13} className="mt-1 shrink-0" />
        <span>
          ارسال خودکار است؛ نیازی به تأیید ادمین نیست. متن را خودتان
          می‌نویسید و می‌توانید هر لحظه با کلید بالا خاموشش کنید.
        </span>
      </p>
    </div>
  );
}

function StatTile({
  icon,
  label,
  value,
  tone,
  testId,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  tone: 'success' | 'danger' | 'muted';
  testId?: string;
}) {
  const toneClass =
    tone === 'success'
      ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
      : tone === 'danger'
        ? 'border-rose-200 bg-rose-50 text-rose-700'
        : 'border-gray-200 bg-white text-gray-700';

  return (
    <div className={`rounded-xl border p-3 ${toneClass}`} data-testid={testId}>
      <span className="flex items-center gap-1.5 text-[11px] font-medium opacity-80">
        {icon}
        {label}
      </span>
      <span className="mt-1 block text-lg font-black tabular-nums">
        {value}
      </span>
    </div>
  );
}
