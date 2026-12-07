'use client';

import { KeyRound, Pause, Play, Search, Trash2, X } from 'lucide-react';
import { useState } from 'react';

import { PublicPageSetup } from '@/components/admin/providers/public-page-setup';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import CustomPagination from '@/components/shared/custom-pagination';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useDebounce } from '@/hooks/use-debounce';
import { cn, formatPrice, toPersianDigits } from '@/lib/utils';
import {
  useAdminBarberManagementList,
  useDeleteBarberProfile,
  useRestoreBarberAccount,
  useSetBarberActive,
} from '@/services/features/barber/admin.hooks';
import type {
  BarberManagementApprovalFilter,
  BarberManagementDisplayFilter,
  BarberResponse,
} from '@/services/features/barber/types';
import { useCityList, useProvinceList } from '@/services/features/locations/hooks';
import type { PublicPageSubscriptionStatus } from '@/services/features/public-page/types';
import type {
  SmsSubscriptionDisplayStatus,
  SmsSubscriptionStatus,
} from '@/services/features/subscription/types';

type BarberAction =
  | { type: 'deactivate' | 'activate'; barber: BarberResponse }
  | { type: 'restore-account'; barber: BarberResponse }
  | { type: 'delete'; barber: BarberResponse };

/**
 * مقدار «بدون فیلتر» در Select ها — قرارداد `ALL_FILTERS` همان صفحات
 * withdrawals/transactions است. پارامتر معادل ارسال نمی‌شود.
 */
const ALL_FILTERS = 'all';

function formatFaDate(iso: string) {
  return toPersianDigits(new Date(iso).toLocaleDateString('fa-IR'));
}

const SMS_STATUS_BADGES: Record<
  SmsSubscriptionDisplayStatus,
  { label: string; className: string }
> = {
  active: {
    label: 'فعال',
    className: 'bg-emerald-50 text-emerald-700',
  },
  scheduled: {
    label: 'در انتظار شروع',
    className: 'bg-sky-50 text-sky-700',
  },
  reserved: { label: 'رزروشده', className: 'bg-sky-50 text-sky-700' },
  expired: {
    label: 'منقضی',
    className: 'bg-amber-50 text-amber-800',
  },
  canceled: {
    label: 'لغوشده',
    className: 'bg-red-50 text-red-700',
  },
};

/**
 * «اشتراک پیامکی» هر ردیف در مدیریت آرایشگرها.
 *
 * منبع: خلاصهٔ مرکزی بک‌اند (`summarizeSmsSubscriptions`) — پلن فعال بر اساس
 * وضعیت واقعی اشتراک **و** بازهٔ startDate تا endDate تشخیص داده می‌شود؛
 * اشتراک‌های قدیمی با اشتراک فعال فعلی اشتباه نمی‌شوند. سهمیه، مصرف و درصد
 * از مقادیر واقعی دیتابیس (sms_total / sms_used) می‌آیند، نه محاسبهٔ فرانت.
 */
function renderSmsSubscription(subscription: SmsSubscriptionStatus | null) {
  if (!subscription) {
    return (
      <span className="rounded-full bg-gray-100 px-2.5 py-1 text-xs font-semibold text-gray-600">
        بدون اشتراک
      </span>
    );
  }

  const badge = SMS_STATUS_BADGES[subscription.display];

  return (
    <div className="flex flex-col gap-1">
      <div className="flex flex-wrap items-center gap-1.5">
        <span
          className={cn(
            'w-fit rounded-full px-2.5 py-1 text-xs font-semibold',
            badge.className,
          )}
        >
          {badge.label}
        </span>
        <span className="text-xs font-semibold text-gray-900">
          {subscription.planName || '—'}
        </span>
        {subscription.isFreeTrial && (
          <span className="text-xs font-semibold text-primary">
            دورهٔ رایگان ({toPersianDigits(subscription.smsTotal)} پیامک)
          </span>
        )}
      </div>

      {subscription.display !== 'reserved' && <span className="text-xs text-muted-foreground" dir="rtl">
        از {formatFaDate(subscription.startDate)} تا{' '}
        {formatFaDate(subscription.endDate)}
      </span>}
      {subscription.reservedCount > 0 && <span className="text-xs text-sky-700">{toPersianDigits(subscription.reservedCount)} اشتراک رزروشده در صف</span>}

      <span className="text-xs text-muted-foreground">
        مبلغ: {toPersianDigits(formatPrice(subscription.price))} تومان
      </span>

      <div className="mt-0.5 min-w-36">
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-gray-200/70">
          <div
            className={cn(
              'h-full rounded-full',
              subscription.usagePercent >= 90
                ? 'bg-red-400'
                : subscription.usagePercent >= 70
                  ? 'bg-orange-400'
                  : 'bg-emerald-500',
            )}
            style={{ width: `${Math.max(subscription.usagePercent, 2)}%` }}
          />
        </div>
        <p className="mt-1 text-xs text-muted-foreground">
          مصرف پیامک: {toPersianDigits(subscription.smsUsed)} از{' '}
          {toPersianDigits(subscription.smsTotal)} · باقی‌مانده:{''}
          {toPersianDigits(subscription.smsRemaining)} (
          {toPersianDigits(subscription.usagePercent)}٪ مصرف)
        </p>
      </div>
    </div>
  );
}


/**
 * «اشتراک صفحهٔ اختصاصی» هر ردیف در مدیریت آرایشگرها.
 * منبع: همان خلاصهٔ مرکزی بک‌اند (`summarizePublicPageSubscriptions`) —
 * رایگان/پولی، فعال/صف‌شده/منقضی و تاریخ پایان واقعی.
 */
function renderPublicPageSubscription(
  subscription: PublicPageSubscriptionStatus | null | undefined,
) {
  if (!subscription) {
    return (
      <span className="rounded-full bg-gray-100 px-2.5 py-1 text-xs font-semibold text-gray-600">
        بدون اشتراک
      </span>
    );
  }

  const kind = subscription.isFreeTrial ? 'رایگان' : 'پلن پولی';
  const endText = `تا ${formatFaDate(subscription.endDate)}`;

  if (subscription.display === 'active') {
    return (
      <div className="flex flex-col gap-1">
        <span className="w-fit rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-700">
          فعال · {kind}
        </span>
        <span className="text-xs text-muted-foreground">{endText}</span>
      </div>
    );
  }

  if (subscription.display === 'scheduled') {
    return (
      <div className="flex flex-col gap-1">
        <span className="w-fit rounded-full bg-sky-50 px-2.5 py-1 text-xs font-semibold text-sky-700">
          در انتظار شروع · {kind}
        </span>
        <span className="text-xs text-muted-foreground">
          از {formatFaDate(subscription.startDate)} تا{' '}
          {formatFaDate(subscription.endDate)}
        </span>
      </div>
    );
  }

  // display === 'expired'
  return (
    <div className="flex flex-col gap-1">
      <span className="w-fit rounded-full bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-800">
        منقضی · {kind}
      </span>
      <span className="text-xs text-muted-foreground">
        پایان: {formatFaDate(subscription.endDate)}
      </span>
    </div>
  );
}

export default function AdminBarbersPage() {
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [provinceFilter, setProvinceFilter] = useState(ALL_FILTERS);
  const [cityFilter, setCityFilter] = useState(ALL_FILTERS);
  const [displayFilter, setDisplayFilter] = useState(ALL_FILTERS);
  const [approvalFilter, setApprovalFilter] = useState(ALL_FILTERS);
  const [action, setAction] = useState<BarberAction | null>(null);
  const debouncedSearch = useDebounce(search, 400);

  const provinceId =
    provinceFilter === ALL_FILTERS ? undefined : Number(provinceFilter);
  const cityId = cityFilter === ALL_FILTERS ? undefined : Number(cityFilter);
  const display =
    displayFilter === ALL_FILTERS
      ? undefined
      : (displayFilter as BarberManagementDisplayFilter);
  const approval =
    approvalFilter === ALL_FILTERS
      ? undefined
      : (approvalFilter as BarberManagementApprovalFilter);

  // استان‌ها/شهرها از همان API عمومی لوکیشن؛ شهر فقط بعد از انتخاب استان
  // (آدرس `provinces/:id/cities`) قابل انتخاب می‌شود.
  const { data: provinces } = useProvinceList();
  const { data: cities } = useCityList(provinceId ?? null);

  const hasActiveFilters =
    provinceFilter !== ALL_FILTERS ||
    cityFilter !== ALL_FILTERS ||
    displayFilter !== ALL_FILTERS ||
    approvalFilter !== ALL_FILTERS;

  const { data, isLoading, isError } = useAdminBarberManagementList({
    page,
    limit: 10,
    search: debouncedSearch,
    provinceId,
    cityId,
    display,
    approval,
  });
  const setBarberActive = useSetBarberActive();
  const restoreBarberAccount = useRestoreBarberAccount();
  const deleteBarber = useDeleteBarberProfile();
  const barbers = data?.data ?? [];

  /** هر تغییر فیلتر → برگشت به صفحهٔ اول (فهرست فرق می‌کند). */
  const handleProvinceChange = (value: string) => {
    setProvinceFilter(value);
    // شهرِ انتخابی با استان جدید اعتبار ندارد و باید دوباره انتخاب شود.
    setCityFilter(ALL_FILTERS);
    setPage(1);
  };
  const handleCityChange = (value: string) => {
    setCityFilter(value);
    setPage(1);
  };
  const handleDisplayChange = (value: string) => {
    setDisplayFilter(value);
    setPage(1);
  };
  const handleApprovalChange = (value: string) => {
    setApprovalFilter(value);
    setPage(1);
  };
  const clearFilters = () => {
    setProvinceFilter(ALL_FILTERS);
    setCityFilter(ALL_FILTERS);
    setDisplayFilter(ALL_FILTERS);
    setApprovalFilter(ALL_FILTERS);
    setPage(1);
  };
  const actionPending =
    action?.type === 'delete'
      ? deleteBarber.isPending
      : action?.type === 'restore-account'
        ? restoreBarberAccount.isPending
        : setBarberActive.isPending;

  const handleConfirm = async () => {
    if (!action) return;
    if (action.type === 'delete') {
      await deleteBarber.mutateAsync({
        id: action.barber.id,
        slug: action.barber.slug,
      });
    } else if (action.type === 'restore-account') {
      await restoreBarberAccount.mutateAsync({
        id: action.barber.id,
        slug: action.barber.slug,
      });
    } else {
      await setBarberActive.mutateAsync({
        id: action.barber.id,
        isActive: action.type === 'activate',
        slug: action.barber.slug,
      });
    }
    setAction(null);
  };

  const dialogTitle =
    action?.type === 'delete'
      ? 'حذف دائمی آرایشگر'
      : action?.type === 'restore-account'
        ? 'بازکردن ورود حساب'
        : action?.type === 'deactivate'
          ? 'غیرفعال‌کردن نمایش آرایشگر'
          : 'فعال‌کردن نمایش آرایشگر';

  const dialogDescription = action
    ? action.type === 'delete'
      ? `حساب «${action.barber.fullName || 'نام نامشخص'}»، سالن «${action.barber.salonName || 'بدون نام'}» با شمارهٔ ${action.barber.phone || 'نامشخص'} حذف می‌شود. این عملیات غیرقابل بازگشت است. در نسخهٔ فعلی، در صورت وجود سابقهٔ رزرو، پرداخت یا تراکنش، حذف امکان‌پذیر نیست و می‌توانید نمایش را غیرفعال کنید.`
      : action.type === 'restore-account'
        ? `فقط پس از بررسی علت غیرفعال‌شدن حساب «${action.barber.fullName || action.barber.salonName}»، ورود همهٔ نقش‌های این حساب و نشست‌های معتبر قبلی دوباره مجاز می‌شود${action.barber.isAdminAccount ? '؛ این حساب نقش مدیر نیز دارد' : ''}. سالن همچنان پنهان می‌ماند و نمایش آن جداگانه فعال می‌شود.`
        : action.type === 'deactivate'
          ? `آرایشگاه «${action.barber.salonName}» از فهرست‌ها و صفحه‌های عمومی پنهان می‌شود؛ ورود به حساب، تأیید پروفایل و سوابق تغییری نمی‌کنند.`
          : `نمایش آرایشگاه «${action.barber.salonName}» فعال می‌شود؛ نمایش در فهرست‌ها همچنان به تأیید پروفایل و شرایط معمول وابسته است.`
    : undefined;

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-black text-gray-900">مدیریت آرایشگرها</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            وضعیت نمایش عمومی آرایشگرها را مدیریت کنید یا در صورت نداشتن سابقه،
            آن‌ها را حذف کنید.
          </p>
        </div>
        <div className="relative w-full sm:w-80">
          <Search
            aria-hidden="true"
            className="absolute right-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            value={search}
            onChange={event => {
              setSearch(event.target.value);
              setPage(1);
            }}
            placeholder="جست‌وجوی نام، سالن، شماره یا اسلاگ"
            className="bg-white pr-9"
            aria-label="جست‌وجوی آرایشگرها"
          />
        </div>
      </div>

      {/*
        فیلترهای فهرست: استان → شهر (آبشاری)، وضعیت نمایش و وضعیت پروفایل.
        همه سمت سرور اعمال می‌شوند (پارامترهای management)؛ شهر تا انتخاب
        استان غیرفعال است چون لیست شهرها به استان وابسته است.
      */}
      <div className="flex flex-wrap items-end gap-3 rounded-lg border bg-white p-3">
        <div className="w-full sm:w-44">
          <Select value={provinceFilter} onValueChange={handleProvinceChange}>
            <SelectTrigger className="w-full bg-white" aria-label="فیلتر استان">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL_FILTERS}>همه استان‌ها</SelectItem>
              {(provinces?.data ?? []).map(province => (
                <SelectItem key={province.id} value={String(province.id)}>
                  {province.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="w-full sm:w-44">
          <Select
            value={cityFilter}
            onValueChange={handleCityChange}
            disabled={!provinceId}
          >
            <SelectTrigger className="w-full bg-white" aria-label="فیلتر شهر">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL_FILTERS}>همه شهرها</SelectItem>
              {(cities?.data ?? []).map(city => (
                <SelectItem key={city.id} value={String(city.id)}>
                  {city.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="w-full sm:w-44">
          <Select value={displayFilter} onValueChange={handleDisplayChange}>
            <SelectTrigger
              className="w-full bg-white"
              aria-label="فیلتر وضعیت نمایش"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL_FILTERS}>همه وضعیت‌های نمایش</SelectItem>
              <SelectItem value="active">فعال</SelectItem>
              <SelectItem value="inactive">غیرفعال</SelectItem>
            </SelectContent>
          </Select>
        </div>

        <div className="w-full sm:w-44">
          <Select value={approvalFilter} onValueChange={handleApprovalChange}>
            <SelectTrigger
              className="w-full bg-white"
              aria-label="فیلتر وضعیت پروفایل"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL_FILTERS}>
                همه وضعیت‌های پروفایل
              </SelectItem>
              <SelectItem value="approved">تاییدشده</SelectItem>
              <SelectItem value="unapproved">تاییدنشده</SelectItem>
            </SelectContent>
          </Select>
        </div>

        {hasActiveFilters && (
          <Button type="button" variant="ghost" size="sm" onClick={clearFilters}>
            <X className="ml-1 size-3.5" />
            پاک کردن فیلترها
          </Button>
        )}
      </div>

      <div className="overflow-x-auto rounded-lg border bg-white">
        <Table dir="rtl">
          <TableHeader>
            <TableRow>
              <TableHead className="w-16">شناسه</TableHead>
              <TableHead>آرایشگر و سالن</TableHead>
              <TableHead>شماره تماس</TableHead>
              <TableHead>استان</TableHead>
              <TableHead>شهر</TableHead>
              <TableHead>وضعیت پروفایل</TableHead>
              <TableHead>وضعیت نمایش</TableHead>
              <TableHead>اشتراک پیامکی و مصرف سهمیه</TableHead>
              <TableHead>اشتراک صفحهٔ اختصاصی</TableHead>
              <TableHead className="min-w-52">عملیات</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading ? (
              <TableRow>
                <TableCell
                  colSpan={10}
                  className="py-10 text-center text-muted-foreground"
                >
                  در حال دریافت فهرست آرایشگرها…
                </TableCell>
              </TableRow>
            ) : isError ? (
              <TableRow>
                <TableCell
                  colSpan={10}
                  className="py-10 text-center text-destructive"
                >
                  دریافت فهرست آرایشگرها ناموفق بود. صفحه را بازخوانی کنید.
                </TableCell>
              </TableRow>
            ) : barbers.length === 0 ? (
              <TableRow>
                <TableCell
                  colSpan={10}
                  className="py-10 text-center text-muted-foreground"
                >
                  آرایشگری پیدا نشد.
                </TableCell>
              </TableRow>
            ) : (
              barbers.map(barber => (
                <TableRow key={barber.id}>
                  <TableCell className="text-center">{barber.id}</TableCell>
                  <TableCell>
                    <div className="font-semibold">
                      {barber.fullName || '—'}
                    </div>
                    <div className="text-xs text-muted-foreground">
                      {barber.salonName || 'بدون نام سالن'}
                    </div>
                  </TableCell>
                  <TableCell dir="ltr" className="text-right">
                    {barber.phone || '—'}
                  </TableCell>
                  <TableCell>{barber.provinceName || '—'}</TableCell>
                  <TableCell>{barber.cityName || '—'}</TableCell>
                  <TableCell>
                    <span
                      className={`rounded-full px-2.5 py-1 text-xs font-semibold ${
                        barber.isApproved
                          ? 'bg-emerald-50 text-emerald-700'
                          : 'bg-amber-50 text-amber-700'
                      }`}
                    >
                      {barber.isApproved ? 'تاییدشده' : 'تاییدنشده'}
                    </span>
                  </TableCell>
                  <TableCell>
                    <span
                      className={`rounded-full px-2.5 py-1 text-xs font-semibold ${
                        barber.isActive
                          ? 'bg-emerald-50 text-emerald-700'
                          : 'bg-gray-100 text-gray-600'
                      }`}
                    >
                      {barber.isActive ? 'فعال' : 'غیرفعال'}
                    </span>
                    {barber.isAccountActive === false && (
                      <p className="mt-2 text-xs font-medium text-red-700">
                        ورود حساب غیرفعال است؛ نیازمند بررسی
                        {barber.isAdminAccount ? ' (دارای نقش مدیر)' : ''}
                      </p>
                    )}
                  </TableCell>
                  <TableCell>
                    {renderSmsSubscription(barber.smsSubscription ?? null)}
                  </TableCell>
                  <TableCell>
                    {barber.publicPageSubscriptionKnown === false ? (
                      <span className="text-xs text-amber-800">
                        وضعیت اشتراک نامشخص است
                      </span>
                    ) : (
                      renderPublicPageSubscription(barber.publicPageSubscription)
                    )}
                    <PublicPageSetup barber={barber} />
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-wrap items-center gap-2">
                      {barber.isAccountActive === false ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() =>
                            setAction({ type: 'restore-account', barber })
                          }
                        >
                          <KeyRound className="ml-1 size-3.5" />
                          بررسی و بازکردن ورود
                        </Button>
                      ) : barber.isActive ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() =>
                            setAction({ type: 'deactivate', barber })
                          }
                        >
                          <Pause className="ml-1 size-3.5" />
                          غیرفعال
                        </Button>
                      ) : (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() =>
                            setAction({ type: 'activate', barber })
                          }
                        >
                          <Play className="ml-1 size-3.5" />
                          فعال‌سازی
                        </Button>
                      )}
                      <Button
                        type="button"
                        size="sm"
                        variant="destructive"
                        onClick={() => setAction({ type: 'delete', barber })}
                      >
                        <Trash2 className="ml-1 size-3.5" />
                        حذف
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>

      <CustomPagination
        totalPages={data?.pagination?.totalPages ?? 1}
        currentPage={page}
        onPageChange={setPage}
      />

      <ConfirmDialog
        open={Boolean(action)}
        onOpenChange={open => {
          if (!open && !actionPending) setAction(null);
        }}
        title={dialogTitle}
        description={dialogDescription}
        confirmLabel={
          action?.type === 'delete'
            ? 'حذف دائمی'
            : action?.type === 'restore-account'
              ? 'بازکردن ورود'
              : action?.type === 'deactivate'
                ? 'غیرفعال‌کردن'
                : 'فعال‌کردن'
        }
        pendingLabel="در حال انجام…"
        onConfirm={handleConfirm}
        isPending={actionPending}
        destructive={action?.type !== 'activate'}
      />
    </div>
  );
}
