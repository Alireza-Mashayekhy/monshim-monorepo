import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';

import {
  approveSmsCampaign,
  createSmsCampaign,
  getAdminSmsCampaigns,
  getSmsCampaigns,
  rejectSmsCampaign,
  retrySmsCampaign,
} from './api';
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
