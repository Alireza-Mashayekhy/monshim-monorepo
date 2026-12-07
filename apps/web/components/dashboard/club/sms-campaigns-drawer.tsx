'use client';

import {
  Cake,
  Loader2,
  MessageSquare,
  Plus,
  Search,
  Send,
  Sparkles,
  Users,
  X,
} from 'lucide-react';
import { useMemo, useState } from 'react';

import { BirthdaySmsPanel } from '@/components/dashboard/club/birthday-sms-panel';
import { WinbackSmsPanel } from '@/components/dashboard/club/winback-sms-panel';
import { SmsStatusBadge } from '@/components/shared/sms-status-badge';
import { Button } from '@/components/ui/button';
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerHeader,
  DrawerTitle,
} from '@/components/ui/drawer';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { useDebounce } from '@/hooks/use-debounce';
import { useClubCustomers } from '@/services/features/club/hooks';
import {
  useCreateSmsCampaign,
  useSmsCampaigns,
} from '@/services/features/sms-campaigns/hooks';
import {
  countSmsSegments,
  SMS_CAMPAIGN_MAX_MESSAGE_LENGTH,
  SMS_CAMPAIGN_MAX_RECIPIENTS,
  SmsCampaign,
} from '@/services/features/sms-campaigns/types';
import {
  useCurrentUserSubscription,
  useUserSubscriptions,
} from '@/services/features/subscription/hooks';

interface SmsCampaignsDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

const formatDate = (value: string | null | undefined) => {
  if (!value) return '';
  const date = new Date(value);
  return `${date.toLocaleDateString('fa-IR')} ${date.toLocaleTimeString('fa-IR', {
    hour: '2-digit',
    minute: '2-digit',
  })}`;
};

/**
 * مرکز پیامک باشگاه مشتریان (پنل آرایشگر) — سه تب در یک دراور:
 *
 *  • **ارسال گروهی**: جریان قبلی، بدون تغییر. کمپین pending می‌سازد و
 *    پس از تأیید ادمین ارسال می‌شود.
 *  • **تولد**: پیامک خودکار روز تولد، ساعت ۹ صبح تهران (بدون تأیید ادمین).
 *  • **ترمیم**: پیامک خودکار ماهانه + ارسال دستی برای مشتریان انتخاب‌شده
 *    (با تأیید ادمین، چون متن دلخواه است).
 *
 * چرا تب و نه صفحهٔ جدید؟ کاربر «باشگاه مشتریان» را باز می‌کند و انتظار
 * دارد همهٔ کارهای پیامکی همان‌جا باشد؛ صفحهٔ جدا یعنی گم‌شدن مسیر و
 * دوباره‌فروشی قابلیت.
 */
export function SmsCampaignsDrawer({
  open,
  onOpenChange,
}: SmsCampaignsDrawerProps) {
  const [tab, setTab] = useState<'bulk' | 'birthday' | 'winback'>('bulk');
  const [view, setView] = useState<'list' | 'compose'>('list');

  // نمای لیست
  const { data: campaigns, isLoading: campaignsLoading } = useSmsCampaigns();

  // نمای نوشتن
  const [search, setSearch] = useState('');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [message, setMessage] = useState('');
  const debouncedSearch = useDebounce(search, 400);

  const { data: customersData, isLoading: customersLoading } =
    useClubCustomers({
      limit: 100,
      ...(debouncedSearch.trim() ? { search: debouncedSearch.trim() } : {}),
    });
  const customers = useMemo(
    () => customersData?.data ?? [],
    [customersData],
  );

  const createCampaign = useCreateSmsCampaign();

  /*
   * شرط استفاده از ارسال گروهی: سهمیهٔ پیامک آرایشگر (پلن فعال + پلن‌های
   * صف‌شده، دقیقاً مثل فرمول بک‌اند) تا زیر متنِ نوشته‌شده نمایش داده
   * شود و ثبت وقتی «پیامک متن × گیرنده» از سهمیه بیشتر است غیرفعال شود.
   */
  const {
    data: subscriptionData,
    isLoading: subscriptionLoading,
    isError: subscriptionError,
  } = useCurrentUserSubscription();
  const { data: subscriptionHistory } = useUserSubscriptions({
    enabled: open,
  });
  const subscription = subscriptionData?.data ?? null;
  const reservedSms =
    subscription && subscription.smsTotal > 0
      ? (subscriptionHistory?.data ?? [])
          .filter(
            row =>
              row.status === 'reserved' &&
              row.subscriptionPlan?.planType === 'sms',
          )
          .reduce(
            (sum, row) => sum + Math.max(0, row.smsTotal - row.smsUsed),
            0,
          )
      : 0;
  const smsRemaining = subscription
    ? Math.max(0, subscription.smsTotal - subscription.smsUsed) + reservedSms
    : 0;
  const quota = {
    resolved: !subscriptionLoading && !subscriptionError,
    hasPlan: !!subscription,
    remaining: smsRemaining,
  };

  const visibleIds = useMemo(
    () => customers.map(customer => customer.id),
    [customers],
  );

  const toggleCustomer = (id: string) => {
    setSelectedIds(previous => {
      const next = new Set(previous);
      if (next.has(id)) {
        next.delete(id);
      } else if (next.size < SMS_CAMPAIGN_MAX_RECIPIENTS) {
        next.add(id);
      }
      return next;
    });
  };

  const allVisibleSelected =
    visibleIds.length > 0 && visibleIds.every(id => selectedIds.has(id));

  const toggleSelectAllVisible = () => {
    setSelectedIds(previous => {
      const next = new Set(previous);
      if (allVisibleSelected) {
        for (const id of visibleIds) next.delete(id);
      } else {
        for (const id of visibleIds) {
          if (next.size >= SMS_CAMPAIGN_MAX_RECIPIENTS) break;
          next.add(id);
        }
      }
      return next;
    });
  };

  const trimmedMessage = message.trim();
  const segments = countSmsSegments(message);
  const overCap = selectedIds.size > SMS_CAMPAIGN_MAX_RECIPIENTS;
  const totalSms = segments * selectedIds.size;
  /*
   * درِوازهٔ سهمیه: فقط وقتی وضعیت سهمیه معلوم شده و کم است، ثبت
   * غیرفعال می‌شود (بارگذاری/خطای خواندن سهمیه جلوی کار را نمی‌گیرد —
   * بک‌اند در هر حال خودش شرط را اعمال می‌کند).
   */
  const quotaOk =
    !quota.resolved || (quota.hasPlan && smsRemaining >= totalSms);
  const canSubmit =
    trimmedMessage.length > 0 &&
    selectedIds.size > 0 &&
    !overCap &&
    quotaOk &&
    !createCampaign.isPending;

  const handleSubmit = () => {
    if (!canSubmit) return;
    createCampaign.mutate(
      { message: trimmedMessage, customerIds: [...selectedIds] },
      {
        onSuccess: () => {
          setView('list');
          setMessage('');
          setSelectedIds(new Set());
          setSearch('');
        },
      },
    );
  };

  const resetAndClose = (nextOpen: boolean) => {
    if (!nextOpen) {
      setView('list');
    }
    onOpenChange(nextOpen);
  };

  return (
    <Drawer open={open} onOpenChange={resetAndClose}>
      <DrawerContent className="max-h-[92dvh] flex flex-col">
        <DrawerHeader className="text-right pb-2">
          <DrawerTitle className="flex items-center gap-2 justify-start">
            <MessageSquare size={18} className="text-primary-600" />
            مرکز پیامک باشگاه
          </DrawerTitle>
          <DrawerDescription>
            پیامک گروهی، تبریک تولد و دعوت بازگشت مشتری — همه از یک‌جا
          </DrawerDescription>
        </DrawerHeader>

        {/* تب‌ها — هنگام اجرای کمپین گروهی قفل می‌شوند تا متن نیمه‌کاره گم نشود */}
        <div
          role="tablist"
          aria-label="نوع پیامک"
          className="mx-4 mb-3 grid grid-cols-3 gap-1 rounded-2xl bg-gray-100/80 p-1"
        >
          <TabButton
            active={tab === 'bulk'}
            onClick={() => setTab('bulk')}
            icon={<Users size={14} />}
            label="گروهی"
            disabled={view === 'compose'}
            testId="tab-bulk"
          />
          <TabButton
            active={tab === 'birthday'}
            onClick={() => setTab('birthday')}
            icon={<Cake size={14} />}
            label="تولد 🎂"
            disabled={view === 'compose'}
            testId="tab-birthday"
          />
          <TabButton
            active={tab === 'winback'}
            onClick={() => setTab('winback')}
            icon={<Sparkles size={14} />}
            label="ترمیم"
            disabled={view === 'compose'}
            testId="tab-winback"
          />
        </div>

        <div className="px-4 overflow-y-auto flex-1">
          {tab === 'birthday' ? (
            <BirthdaySmsPanel />
          ) : tab === 'winback' ? (
            <WinbackSmsPanel />
          ) : view === 'list' ? (
            <CampaignsList
              campaigns={campaigns}
              isLoading={campaignsLoading}
            />
          ) : (
            <ComposeView
              customers={customers}
              isLoading={customersLoading}
              search={search}
              onSearchChange={setSearch}
              selectedIds={selectedIds}
              onToggleCustomer={toggleCustomer}
              allVisibleSelected={allVisibleSelected}
              onToggleSelectAllVisible={toggleSelectAllVisible}
              message={message}
              onMessageChange={setMessage}
              segments={segments}
              overCap={overCap}
              quota={quota}
            />
          )}
        </div>

        {tab === 'bulk' && (
          <div className="px-4 pt-3 pb-4 border-t flex items-center justify-between gap-2">
            {view === 'list' ? (
              <>
                <span className="text-xs text-gray-500">
                  {(campaigns?.length ?? 0).toLocaleString('fa-IR')} کمپین ثبت
                  شده
                </span>
                <Button
                  className="gap-2"
                  onClick={() => setView('compose')}
                  data-testid="new-campaign-button"
                >
                  <Plus size={16} />
                  کمپین جدید
                </Button>
              </>
            ) : (
              <>
                <Button
                  variant="outline"
                  onClick={() => setView('list')}
                  disabled={createCampaign.isPending}
                >
                  انصراف
                </Button>
                <Button
                  className="gap-2"
                  onClick={handleSubmit}
                  disabled={!canSubmit}
                  data-testid="submit-campaign-button"
                >
                  {createCampaign.isPending ? (
                    <Loader2 size={16} className="animate-spin" />
                  ) : (
                    <Send size={16} />
                  )}
                  ثبت برای تأیید ({selectedIds.size.toLocaleString('fa-IR')})
                </Button>
              </>
            )}
          </div>
        )}
      </DrawerContent>
    </Drawer>
  );
}

/* ─────────────────────────  تب  ───────────────────────── */

function TabButton({
  active,
  onClick,
  icon,
  label,
  disabled,
  testId,
}: {
  active: boolean;
  onClick: () => void;
  icon: React.ReactNode;
  label: string;
  disabled?: boolean;
  testId?: string;
}) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      onClick={onClick}
      disabled={disabled}
      data-testid={testId}
      className={`flex items-center justify-center gap-1.5 rounded-xl px-2 py-2 text-xs font-bold transition-all disabled:opacity-40 ${
        active
          ? 'bg-white text-primary-700 shadow-sm ring-1 ring-black/5'
          : 'text-gray-500 hover:text-gray-700'
      }`}
    >
      {icon}
      {label}
    </button>
  );
}

/* ─────────────────────────  فهرست کمپین‌ها  ───────────────────────── */

function CampaignsList({
  campaigns,
  isLoading,
}: {
  campaigns?: SmsCampaign[];
  isLoading: boolean;
}) {
  if (isLoading) {
    return (
      <div className="space-y-3 pb-2" aria-busy>
        <Skeleton className="h-20 rounded-xl" />
        <Skeleton className="h-20 rounded-xl" />
      </div>
    );
  }

  if (!campaigns?.length) {
    return (
      <div className="py-10 text-center text-sm text-gray-500">
        هنوز کمپینی ثبت نکرده‌اید.
      </div>
    );
  }

  return (
    <ul className="space-y-3 pb-2" data-testid="campaigns-list">
      {campaigns.map(campaign => (
        <li
          key={campaign.id}
          className="rounded-xl border bg-white p-3 space-y-2"
          data-testid="campaign-item"
          data-status={campaign.status}
        >
          <div className="flex items-center justify-between gap-2">
            <SmsStatusBadge status={campaign.status} />
            <span className="text-xs text-gray-500">
              {formatDate(campaign.createdAt)}
            </span>
          </div>

          <p className="text-sm text-gray-700 line-clamp-2">
            {campaign.message}
          </p>

          <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-gray-500">
            <span>
              {campaign.recipientCount.toLocaleString('fa-IR')} گیرنده
            </span>
            {campaign.status === 'sent' && campaign.sentAt && (
              <span>ارسال: {formatDate(campaign.sentAt)}</span>
            )}
            {campaign.status === 'rejected' && campaign.reviewedAt && (
              <span>بررسی: {formatDate(campaign.reviewedAt)}</span>
            )}
          </div>

          {campaign.status === 'rejected' && campaign.reviewNote && (
            <p className="text-xs text-rose-600 bg-rose-50 rounded-lg px-2 py-1.5">
              دلیل رد: {campaign.reviewNote}
            </p>
          )}
          {campaign.status === 'failed' && campaign.sendError && (
            <p className="text-xs text-red-600 bg-red-50 rounded-lg px-2 py-1.5">
              {campaign.sendError}
            </p>
          )}
        </li>
      ))}
    </ul>
  );
}

/* ─────────────────────────  نوشتن کمپین  ───────────────────────── */

function ComposeView({
  customers,
  isLoading,
  search,
  onSearchChange,
  selectedIds,
  onToggleCustomer,
  allVisibleSelected,
  onToggleSelectAllVisible,
  message,
  onMessageChange,
  segments,
  overCap,
  quota,
}: {
  customers: { id: string; fullName: string; phone: string }[];
  isLoading: boolean;
  search: string;
  onSearchChange: (value: string) => void;
  selectedIds: Set<string>;
  onToggleCustomer: (id: string) => void;
  allVisibleSelected: boolean;
  onToggleSelectAllVisible: () => void;
  message: string;
  onMessageChange: (value: string) => void;
  segments: number;
  overCap: boolean;
  quota: { resolved: boolean; hasPlan: boolean; remaining: number };
}) {
  return (
    <div className="space-y-4 pb-2">
      {/* انتخاب گیرندگان */}
      <section className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-gray-700">
            گیرندگان{' '}
            <span
              className="text-primary-600"
              data-testid="selected-count"
            >
              ({selectedIds.size.toLocaleString('fa-IR')})
            </span>
          </h3>
          <label className="flex items-center gap-1.5 text-xs text-gray-600 cursor-pointer">
            <input
              type="checkbox"
              checked={allVisibleSelected}
              onChange={onToggleSelectAllVisible}
              className="size-4 rounded border-gray-300 accent-primary-600"
              data-testid="select-all-customers"
            />
            انتخاب همهٔ نمایش‌داده‌شده‌ها
          </label>
        </div>

        <div className="relative">
          <Search
            size={15}
            className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none"
          />
          <Input
            value={search}
            onChange={event => onSearchChange(event.target.value)}
            placeholder="جستجو در نام یا شماره..."
            className="pr-9"
            aria-label="جستجوی مشتریان"
          />
          {search && (
            <button
              type="button"
              onClick={() => onSearchChange('')}
              className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600"
              aria-label="پاک کردن جستجو"
            >
              <X size={14} />
            </button>
          )}
        </div>

        {overCap && (
          <p className="text-xs text-rose-600" role="alert">
            حداکثر {SMS_CAMPAIGN_MAX_RECIPIENTS} گیرنده مجاز است؛ تعداد
            انتخاب‌شده‌ها را کم کنید.
          </p>
        )}

        <div className="rounded-xl border divide-y max-h-56 overflow-y-auto">
          {isLoading ? (
            <div className="p-3 space-y-2" aria-busy>
              <Skeleton className="h-6 rounded" />
              <Skeleton className="h-6 rounded" />
            </div>
          ) : customers.length === 0 ? (
            <p className="p-4 text-center text-sm text-gray-500">
              مشتری‌ای پیدا نشد.
            </p>
          ) : (
            customers.map(customer => (
              <label
                key={customer.id}
                className="flex items-center gap-3 px-3 py-2.5 cursor-pointer hover:bg-gray-50"
              >
                <input
                  type="checkbox"
                  checked={selectedIds.has(customer.id)}
                  onChange={() => onToggleCustomer(customer.id)}
                  className="size-4 rounded border-gray-300 accent-primary-600"
                  data-testid="customer-checkbox"
                />
                <span className="size-8 rounded-full bg-primary-50 text-primary-700 text-xs font-semibold flex items-center justify-center shrink-0">
                  {(customer.fullName || '?').trim().charAt(0)}
                </span>
                <span className="flex-1 min-w-0">
                  <span className="block text-sm text-gray-800 truncate">
                    {customer.fullName}
                  </span>
                  <span className="block text-xs text-gray-500" dir="ltr">
                    {customer.phone}
                  </span>
                </span>
              </label>
            ))
          )}
        </div>
      </section>

      {/* متن پیام */}
      <section className="space-y-2">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-gray-700">متن پیامک</h3>
          <span className="text-xs text-gray-500" data-testid="message-counter">
            {message.length.toLocaleString('fa-IR')}/
            {SMS_CAMPAIGN_MAX_MESSAGE_LENGTH.toLocaleString('fa-IR')}
            {segments > 0 && ` · ${segments.toLocaleString('fa-IR')} پیامک`}
          </span>
        </div>
        <Textarea
          value={message}
          onChange={event => onMessageChange(event.target.value)}
          maxLength={SMS_CAMPAIGN_MAX_MESSAGE_LENGTH}
          rows={4}
          placeholder="متن پیامک را بنویسید..."
          aria-label="متن پیامک"
          data-testid="campaign-message"
        />
        {/* ریاضیِ سهمیه: پیامک متن × تعداد گیرنده = چیزی که کم می‌شود */}
        {segments > 0 && selectedIds.size > 0 && (
          <p
            className="text-[11px] font-medium text-primary-700"
            data-testid="campaign-cost"
          >
            {segments.toLocaleString('fa-IR')} پیامک ×{' '}
            {selectedIds.size.toLocaleString('fa-IR')} گیرنده ={' '}
            {(segments * selectedIds.size).toLocaleString('fa-IR')} پیامک از
            سهمیهٔ شما کم می‌شود
          </p>
        )}
        <p className="text-[11px] text-gray-500" data-testid="campaign-quota">
          {!quota.resolved
            ? 'در حال بررسی سهمیه پیامک...'
            : quota.hasPlan
              ? `سهمیه باقی‌مانده: ${quota.remaining.toLocaleString('fa-IR')} پیامک`
              : 'اشتراک پیامکی ندارید؛ برای ارسال گروهی ابتدا اشتراک بخرید'}
        </p>
        <p className="text-[11px] text-gray-500">
          تعداد پیامک با قاعدهٔ SMS.ir حساب می‌شود (فارسی: ۷۰ کاراکتر در
          پیامک اول و ۶۷ کاراکتر در هر بخش بعدی)؛ متن پس از ثبت، برای تأیید
          به ادمین ارسال می‌شود و فعلاً ارسال نمی‌شود.
        </p>
      </section>
    </div>
  );
}
