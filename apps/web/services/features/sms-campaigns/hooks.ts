import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';

import {
  approveSmsCampaign,
  createSmsCampaign,
  createWinbackSms,
  getAdminSmsCampaigns,
  getAutomaticSmsInsights,
  getAutomaticSmsLogs,
  getAutomaticSmsSettings,
  getSmsCampaigns,
  previewBirthdaySms,
  previewWinbackSms,
  rejectSmsCampaign,
  retrySmsCampaign,
  updateAutomaticSmsSettings,
} from './api';
import {
  AutomaticSmsKind,
  CreateWinbackSmsDto,
  PreviewWinbackDto,
  UpdateAutomaticSmsSettingsDto,
} from './automatic-types';
import {
  AdminSmsCampaignQuery,
  CreateSmsCampaignDto,
  SMS_STATUS_META,
  SmsCampaignStatus,
} from './types';

export const smsCampaignKeys = {
  mine: ['sms-campaigns', 'mine'] as const,
  admin: (params: AdminSmsCampaignQuery) =>
    ['sms-campaigns', 'admin', params] as const,
  adminAll: ['sms-campaigns', 'admin'] as const,
};

/* ─────────────────  سمت آرایشگر  ───────────────── */

export const useSmsCampaigns = () => {
  return useQuery({
    queryKey: smsCampaignKeys.mine,
    queryFn: getSmsCampaigns,
    staleTime: 15 * 1000,
  });
};

export const useCreateSmsCampaign = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (dto: CreateSmsCampaignDto) => createSmsCampaign(dto),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: smsCampaignKeys.mine });
      toast.success(
        'کمپین ثبت شد و پس از تأیید ادمین ارسال می‌شود.',
      );
    },
    onError: (error: any) => {
      toast.error(error?.response?.data?.message || 'خطا در ثبت کمپین');
    },
  });
};

/* ─────────────────  سمت ادمین  ───────────────── */

export const useAdminSmsCampaigns = (params: AdminSmsCampaignQuery) => {
  return useQuery({
    queryKey: smsCampaignKeys.admin(params),
    queryFn: () => getAdminSmsCampaigns(params),
    staleTime: 10 * 1000,
  });
};

const useInvalidateCampaignLists = () => {
  const queryClient = useQueryClient();
  return () => {
    queryClient.invalidateQueries({ queryKey: smsCampaignKeys.adminAll });
    queryClient.invalidateQueries({ queryKey: smsCampaignKeys.mine });
  };
};

export const useApproveSmsCampaign = () => {
  const invalidate = useInvalidateCampaignLists();
  return useMutation({
    mutationFn: (id: string) => approveSmsCampaign(id),
    onSuccess: () => {
      invalidate();
      toast.success('کمپین تأیید و ارسال شد.');
    },
    onError: (error: any) => {
      invalidate();
      toast.error(error?.response?.data?.message || 'ارسال پیامک ناموفق بود');
    },
  });
};

export const useRejectSmsCampaign = () => {
  const invalidate = useInvalidateCampaignLists();
  return useMutation({
    mutationFn: ({ id, note }: { id: string; note?: string }) =>
      rejectSmsCampaign(id, note),
    onSuccess: () => {
      invalidate();
      toast.success('کمپین رد شد.');
    },
    onError: (error: any) => {
      toast.error(error?.response?.data?.message || 'خطا در رد کمپین');
    },
  });
};

export const useRetrySmsCampaign = () => {
  const invalidate = useInvalidateCampaignLists();
  return useMutation({
    mutationFn: (id: string) => retrySmsCampaign(id),
    onSuccess: () => {
      invalidate();
      toast.success('ارسال مجدد انجام شد.');
    },
    onError: (error: any) => {
      invalidate();
      toast.error(error?.response?.data?.message || 'ارسال مجدد ناموفق بود');
    },
  });
};

/** برچسب فارسی وضعیت — برای نمایش در جدول/لیست. */
export const smsStatusLabel = (status: SmsCampaignStatus): string =>
  SMS_STATUS_META[status]?.label ?? status;

/* ─────────────────  پیامک خودکار (تولد/ترمیم)  ───────────────── */

export const automaticSmsKeys = {
  all: ['automatic-sms'] as const,
  settings: () => [...automaticSmsKeys.all, 'settings'] as const,
  insights: () => [...automaticSmsKeys.all, 'insights'] as const,
  birthdayPreview: () => [...automaticSmsKeys.all, 'birthday-preview'] as const,
  winbackPreview: (signature: string) =>
    [...automaticSmsKeys.all, 'winback-preview', signature] as const,
  logs: (kind?: AutomaticSmsKind) =>
    [...automaticSmsKeys.all, 'logs', kind ?? 'all'] as const,
};

export const useAutomaticSmsSettings = (enabled = true) => {
  return useQuery({
    queryKey: automaticSmsKeys.settings(),
    queryFn: getAutomaticSmsSettings,
    staleTime: 30 * 1000,
    enabled,
  });
};

export const useAutomaticSmsInsights = (enabled = true) => {
  return useQuery({
    queryKey: automaticSmsKeys.insights(),
    queryFn: getAutomaticSmsInsights,
    staleTime: 60 * 1000,
    enabled,
  });
};

export const useBirthdaySmsPreview = (enabled = true) => {
  return useQuery({
    queryKey: automaticSmsKeys.birthdayPreview(),
    queryFn: previewBirthdaySms,
    staleTime: 60 * 1000,
    enabled,
  });
};

export const useUpdateAutomaticSmsSettings = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (dto: UpdateAutomaticSmsSettingsDto) =>
      updateAutomaticSmsSettings(dto),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: automaticSmsKeys.all });
      toast.success('تنظیمات پیامک خودکار ذخیره شد.');
    },
    onError: (error: any) => {
      toast.error(
        error?.response?.data?.message || 'خطا در ذخیرهٔ تنظیمات پیامک خودکار',
      );
    },
  });
};

export const useWinbackSmsPreview = (
  dto: PreviewWinbackDto,
  enabled: boolean,
) => {
  // امضای سبک تا کوئری با هر تغییر جزئی دوباره ساخته نشود.
  // نکته: `dto` را در `queryFn` مستقیم استفاده می‌کنیم؛ react-query آن را
  // در لحظهٔ اجرا می‌گیرد، پس امضا فقط برای کلید کش است.
  const signature = [
    [...dto.customerIds].sort().join(','),
    dto.minDaysSinceLastVisit ?? '',
    dto.message ?? '',
  ].join('|');
  return useQuery({
    queryKey: automaticSmsKeys.winbackPreview(signature),
    queryFn: () => previewWinbackSms(dto),
    enabled: enabled && dto.customerIds.length > 0,
    staleTime: 30 * 1000,
    retry: false,
  });
};

export const useCreateWinbackSms = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (dto: CreateWinbackSmsDto) => createWinbackSms(dto),
    onSuccess: result => {
      queryClient.invalidateQueries({ queryKey: automaticSmsKeys.all });
      const day = new Date(`${result.scheduledOn}T00:00:00Z`).toLocaleDateString(
        'fa-IR',
      );
      toast.success(
        `پیامک ترمیم برای ${result.recipientCount.toLocaleString('fa-IR')} مشتری برای ${day} ساعت ۹ صبح زمان‌بندی شد.`,
      );
    },
    onError: (error: any) => {
      toast.error(error?.response?.data?.message || 'خطا در ثبت پیامک ترمیم');
    },
  });
};

export const useAutomaticSmsLogs = (kind?: AutomaticSmsKind, enabled = true) => {
  return useQuery({
    queryKey: automaticSmsKeys.logs(kind),
    queryFn: () => getAutomaticSmsLogs(kind),
    staleTime: 20 * 1000,
    enabled,
  });
};
