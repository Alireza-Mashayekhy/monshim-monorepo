'use client';

import { Check, Eye, RefreshCw, Send, X } from 'lucide-react';
import { useState } from 'react';

import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import CustomPagination from '@/components/shared/custom-pagination';
import { SmsStatusBadge } from '@/components/shared/sms-status-badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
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
import { Textarea } from '@/components/ui/textarea';
import { toPersianDigits } from '@/lib/utils';
import {
  useAdminSmsCampaigns,
  useApproveSmsCampaign,
  useRejectSmsCampaign,
  useRetrySmsCampaign,
} from '@/services/features/sms-campaigns/hooks';
import type {
  SmsCampaignAdmin,
  SmsCampaignStatus,
} from '@/services/features/sms-campaigns/types';

const ALL_FILTERS = 'all';
const PAGE_LIMIT = 10;

const STATUS_OPTIONS: { value: string; label: string }[] = [
  { value: ALL_FILTERS, label: 'همه وضعیت‌ها' },
  { value: 'pending', label: 'در انتظار تأیید' },
  { value: 'sending', label: 'در حال ارسال' },
  { value: 'sent', label: 'ارسال شده' },
  { value: 'rejected', label: 'رد شده' },
  { value: 'failed', label: 'ناموفق' },
];

function formatFaDateTime(iso: string | null | undefined) {
  if (!iso) return '—';
  return toPersianDigits(
    new Date(iso).toLocaleString('fa-IR', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    }),
  );
}

/**
 * تأیید/رد/تلاش مجدد کمپین‌های ارسال گروهی پیامک.
 *
 * **تنها مسیر ارسال واقعی پیامک bulk در محصول:** دکمهٔ «تأیید» همین
 * صفحه است؛ آرایشگر فقط کمپین «در انتظار تأیید» ثبت می‌کند.
 */
export default function AdminSmsCampaignsPage() {
  const [status, setStatus] = useState<string>(ALL_FILTERS);
  const [page, setPage] = useState(1);

  const [detail, setDetail] = useState<SmsCampaignAdmin | null>(null);
  const [approveTarget, setApproveTarget] = useState<SmsCampaignAdmin | null>(
    null,
  );
  const [retryTarget, setRetryTarget] = useState<SmsCampaignAdmin | null>(null);
  const [rejectTarget, setRejectTarget] = useState<SmsCampaignAdmin | null>(
    null,
  );
  const [rejectNote, setRejectNote] = useState('');

  const params = {
    page,
    limit: PAGE_LIMIT,
    ...(status !== ALL_FILTERS
      ? { status: status as SmsCampaignStatus }
      : {}),
  };
  const { data, isLoading, isError } = useAdminSmsCampaigns(params);

  const approve = useApproveSmsCampaign();
  const reject = useRejectSmsCampaign();
  const retry = useRetrySmsCampaign();

  const campaigns = data?.data ?? [];
  const totalPages = data?.pagination?.totalPages ?? 1;

  const handleApprove = async () => {
    if (!approveTarget) return;
    await approve.mutateAsync(approveTarget.id);
    setApproveTarget(null);
  };

  const handleRetry = async () => {
    if (!retryTarget) return;
    await retry.mutateAsync(retryTarget.id);
    setRetryTarget(null);
  };

  const handleReject = async () => {
    if (!rejectTarget) return;
    await reject.mutateAsync({
      id: rejectTarget.id,
      ...(rejectNote.trim() ? { note: rejectNote.trim() } : {}),
    });
    setRejectTarget(null);
    setRejectNote('');
  };

  const openReject = (campaign: SmsCampaignAdmin) => {
    setRejectTarget(campaign);
    setRejectNote('');
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-gray-800 flex items-center gap-2">
            <Send size={20} className="text-primary-600" />
            کمپین‌های ارسال پیامک
          </h1>
          <p className="text-sm text-gray-500 mt-1">
            ارسال گروهی پیامک باشگاه مشتریان پس از تأیید شما انجام می‌شود
          </p>
        </div>

        <Select
          value={status}
          onValueChange={value => {
            setStatus(value);
            setPage(1);
          }}
        >
          <SelectTrigger className="w-full sm:w-52" aria-label="فیلتر وضعیت">
            <SelectValue placeholder="همه وضعیت‌ها" />
          </SelectTrigger>
          <SelectContent>
            {STATUS_OPTIONS.map(option => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="rounded-xl border bg-white overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>تاریخ ثبت</TableHead>
              <TableHead>آرایشگر</TableHead>
              <TableHead>پیام</TableHead>
              <TableHead>گیرنده</TableHead>
              <TableHead>وضعیت</TableHead>
              <TableHead className="text-left">عملیات</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading ? (
              Array.from({ length: 4 }).map((_, index) => (
                <TableRow key={index}>
                  <TableCell colSpan={6} className="text-center text-gray-400">
                    در حال بارگذاری...
                  </TableCell>
                </TableRow>
              ))
            ) : isError ? (
              <TableRow>
                <TableCell colSpan={6} className="text-center text-red-600">
                  خطا در دریافت کمپین‌ها
                </TableCell>
              </TableRow>
            ) : campaigns.length === 0 ? (
              <TableRow>
                <TableCell
                  colSpan={6}
                  className="text-center text-gray-500 py-10"
                >
                  کمپینی با این فیلتر پیدا نشد.
                </TableCell>
              </TableRow>
            ) : (
              campaigns.map(campaign => (
                <TableRow key={campaign.id} data-testid="campaign-row">
                  <TableCell className="text-sm text-gray-600 whitespace-nowrap">
                    {formatFaDateTime(campaign.createdAt)}
                  </TableCell>
                  <TableCell>
                    <div className="text-sm font-medium text-gray-800">
                      {campaign.salonName ?? '—'}
                    </div>
                    <div className="text-xs text-gray-500">
                      {campaign.barberFullName}
                    </div>
                  </TableCell>
                  <TableCell className="max-w-56">
                    <p className="text-sm text-gray-700 line-clamp-2">
                      {campaign.message}
                    </p>
                  </TableCell>
                  <TableCell className="text-sm text-gray-600">
                    {toPersianDigits(String(campaign.recipientCount))}
                  </TableCell>
                  <TableCell>
                    <SmsStatusBadge status={campaign.status} />
                  </TableCell>
                  <TableCell>
                    <div className="flex items-center gap-1.5 justify-start">
                      {campaign.status === 'pending' && (
                        <>
                          <Button
                            size="sm"
                            className="gap-1"
                            onClick={() => setApproveTarget(campaign)}
                            data-testid="approve-button"
                          >
                            <Check size={14} />
                            تأیید و ارسال
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            className="gap-1 text-rose-600 hover:text-rose-700"
                            onClick={() => openReject(campaign)}
                            data-testid="reject-button"
                          >
                            <X size={14} />
                            رد
                          </Button>
                        </>
                      )}
                      {campaign.status === 'failed' && (
                        <Button
                          size="sm"
                          variant="outline"
                          className="gap-1"
                          onClick={() => setRetryTarget(campaign)}
                          data-testid="retry-button"
                        >
                          <RefreshCw size={14} />
                          تلاش مجدد
                        </Button>
                      )}
                      <Button
                        size="sm"
                        variant="ghost"
                        className="gap-1"
                        onClick={() => setDetail(campaign)}
                        data-testid="detail-button"
                      >
                        <Eye size={14} />
                        جزئیات
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>

      {totalPages > 1 && (
        <CustomPagination
          totalPages={totalPages}
          currentPage={page}
          onPageChange={setPage}
        />
      )}

      {/* تأیید ارسال */}
      <ConfirmDialog
        open={!!approveTarget}
        onOpenChange={open => {
          if (!open) setApproveTarget(null);
        }}
        title="تأیید و ارسال پیامک"
        description={`کمپین با ${toPersianDigits(
          String(approveTarget?.recipientCount ?? 0),
        )} گیرنده بلافاصله ارسال می‌شود. ادامه می‌دهید؟`}
        confirmLabel="تأیید و ارسال"
        pendingLabel="در حال ارسال..."
        destructive={false}
        onConfirm={handleApprove}
        isPending={approve.isPending}
      />

      {/* تلاش مجدد */}
      <ConfirmDialog
        open={!!retryTarget}
        onOpenChange={open => {
          if (!open) setRetryTarget(null);
        }}
        title="تلاش مجدد ارسال"
        description="ارسال ناموفق قبلی دوباره انجام می‌شود. ادامه می‌دهید؟"
        confirmLabel="تلاش مجدد"
        pendingLabel="در حال ارسال..."
        destructive={false}
        onConfirm={handleRetry}
        isPending={retry.isPending}
      />

      {/* رد با یادداشت */}
      <Dialog
        open={!!rejectTarget}
        onOpenChange={open => {
          if (!open) {
            setRejectTarget(null);
            setRejectNote('');
          }
        }}
      >
        <DialogContent className="sm:max-w-md" dir="rtl">
          <DialogHeader>
            <DialogTitle>رد کمپین</DialogTitle>
            <DialogDescription>
              دلیل رد برای آرایشگر نمایش داده می‌شود (اختیاری).
            </DialogDescription>
          </DialogHeader>
          <Textarea
            value={rejectNote}
            onChange={event => setRejectNote(event.target.value)}
            maxLength={500}
            rows={3}
            placeholder="مثلاً: متن تبلیغاتی مجاز نیست"
            aria-label="یادداشت رد"
            data-testid="reject-note"
          />
          <DialogFooter className="gap-2 sm:justify-start">
            <Button
              variant="outline"
              onClick={() => {
                setRejectTarget(null);
                setRejectNote('');
              }}
            >
              انصراف
            </Button>
            <Button
              variant="destructive"
              onClick={handleReject}
              disabled={reject.isPending}
              data-testid="reject-confirm-button"
            >
              {reject.isPending ? 'در حال ثبت...' : 'رد کمپین'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* جزئیات */}
      <Dialog
        open={!!detail}
        onOpenChange={open => {
          if (!open) setDetail(null);
        }}
      >
        <DialogContent className="sm:max-w-lg max-h-[85dvh] overflow-y-auto" dir="rtl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              جزئیات کمپین
              {detail && <SmsStatusBadge status={detail.status} />}
            </DialogTitle>
            <DialogDescription>
              {detail?.salonName ?? '—'}
              {detail?.barberFullName ? ` · ${detail.barberFullName}` : ''}
            </DialogDescription>
          </DialogHeader>

          {detail && (
            <div className="space-y-4 text-sm">
              <div className="grid grid-cols-2 gap-2 text-gray-600">
                <div>
                  <span className="text-gray-400 text-xs block">تاریخ ثبت</span>
                  {formatFaDateTime(detail.createdAt)}
                </div>
                <div>
                  <span className="text-gray-400 text-xs block">ارسال</span>
                  {formatFaDateTime(detail.sentAt)}
                </div>
                <div>
                  <span className="text-gray-400 text-xs block">گیرندگان</span>
                  {toPersianDigits(String(detail.recipientCount))}
                  {detail.status === 'sent' &&
                    ` / ${toPersianDigits(String(detail.sentCount))} ارسال شده`}
                </div>
                <div>
                  <span className="text-gray-400 text-xs block">هزینه</span>
                  {detail.cost != null
                    ? `${toPersianDigits(Number(detail.cost).toLocaleString('fa-IR'))} ریال`
                    : '—'}
                </div>
              </div>

              <div>
                <span className="text-gray-400 text-xs block mb-1">
                  متن پیامک
                </span>
                <p className="bg-gray-50 rounded-lg p-2.5 whitespace-pre-wrap text-gray-800">
                  {detail.message}
                </p>
              </div>

              {detail.reviewNote && (
                <p className="text-xs text-rose-600 bg-rose-50 rounded-lg p-2.5">
                  یادداشت بررسی: {detail.reviewNote}
                </p>
              )}
              {detail.sendError && (
                <p className="text-xs text-red-600 bg-red-50 rounded-lg p-2.5">
                  خطا: {detail.sendError}
                </p>
              )}
              {detail.packId && (
                <p className="text-xs text-gray-500" dir="ltr">
                  PackId: {detail.packId}
                </p>
              )}

              <div>
                <span className="text-gray-400 text-xs block mb-1">
                  گیرندگان ({toPersianDigits(String(detail.recipients.length))})
                </span>
                <ul className="divide-y rounded-lg border max-h-48 overflow-y-auto">
                  {detail.recipients.map(recipient => (
                    <li
                      key={recipient.phone}
                      className="flex items-center justify-between gap-2 px-3 py-2"
                    >
                      <span className="text-gray-700">
                        {recipient.fullName}
                      </span>
                      <span className="text-gray-500 text-xs" dir="ltr">
                        {recipient.phone}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
