import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';

import { subscriptionKeys } from '../subscription/hooks';
import {
  addClubCustomer,
  createClubGroup,
  createManualBooking,
  deleteClubGroup,
  getClubCustomers,
  getClubGroups,
  removeClubCustomer,
  updateClubCustomer,
} from './api';
import {
  ClubCustomerQuery,
  CreateClubCustomerDto,
  CreateCustomerGroupDto,
  CreateManualBookingDto,
  UpdateClubCustomerDto,
} from './types';

export const clubKeys = {
  groups: ['club-groups'] as const,
  customers: (params: ClubCustomerQuery) => ['club-customers', params] as const,
  allCustomers: ['club-customers'] as const,
};

/* ─────────────────────────  گروه‌ها  ───────────────────────── */

/**
 * فهرست گروه‌های باشگاه.
 *
 * @param enabled اگر `false` باشد درخواست زده نمی‌شود. برای دراورهایی است
 *   که بسته‌اند: نباید هنگام باز نبودن، کوئری اضافه بفرستند.
 */
export const useClubGroups = (enabled = true) => {
  return useQuery({
    queryKey: clubKeys.groups,
    queryFn: getClubGroups,
    staleTime: 5 * 60 * 1000,
    enabled,
  });
};

export const useCreateClubGroup = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (dto: CreateCustomerGroupDto) => createClubGroup(dto),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: clubKeys.groups });
      toast.success('گروه با موفقیت ایجاد شد.');
    },
    onError: (error: any) => {
      toast.error(error?.response?.data?.message || 'خطا در ایجاد گروه');
    },
  });
};

export const useDeleteClubGroup = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => deleteClubGroup(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: clubKeys.groups });
      queryClient.invalidateQueries({ queryKey: clubKeys.allCustomers });
      toast.success('گروه با موفقیت حذف شد.');
    },
    onError: (error: any) => {
      toast.error(error?.response?.data?.message || 'خطا در حذف گروه');
    },
  });
};

/* ─────────────────────────  مشتریان  ───────────────────────── */

/**
 * فهرست مشتریان باشگاه با فیلتر/جستجو.
 *
 * @param options.enabled اگر `false` باشد درخواست زده نمی‌شود. در مرکز پیامک
 *   لازم است: اعضای یک گروه فقط وقتی گروه انتخاب شده باشد fetch می‌شوند،
 *   وگرنه هر باز شدن دراور یک کوئری بی‌مصرف می‌فرستاد.
 */
export const useClubCustomers = (
  params: ClubCustomerQuery,
  options: { enabled?: boolean } = {},
) => {
  return useQuery({
    queryKey: clubKeys.customers(params),
    queryFn: () => getClubCustomers(params),
    staleTime: 30 * 1000,
    enabled: options.enabled ?? true,
  });
};

export const useAddClubCustomer = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (dto: CreateClubCustomerDto) => addClubCustomer(dto),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: clubKeys.allCustomers });
      queryClient.invalidateQueries({ queryKey: clubKeys.groups });
      toast.success('مشتری با موفقیت افزوده شد.');
    },
    onError: (error: any) => {
      toast.error(error?.response?.data?.message || 'خطا در افزودن مشتری');
    },
  });
};

export const useUpdateClubCustomer = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, dto }: { id: string; dto: UpdateClubCustomerDto }) =>
      updateClubCustomer(id, dto),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: clubKeys.allCustomers });
      queryClient.invalidateQueries({ queryKey: clubKeys.groups });
      toast.success('اطلاعات مشتری با موفقیت ویرایش شد.');
    },
    onError: (error: any) => {
      toast.error(error?.response?.data?.message || 'خطا در ویرایش مشتری');
    },
  });
};

export const useRemoveClubCustomer = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => removeClubCustomer(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: clubKeys.allCustomers });
      queryClient.invalidateQueries({ queryKey: clubKeys.groups });
      toast.success('مشتری با موفقیت حذف شد.');
    },
    onError: (error: any) => {
      toast.error(error?.response?.data?.message || 'خطا در حذف مشتری');
    },
  });
};

/* ───────────────────  ثبت نوبت دستی  ─────────────────── */

export const useCreateManualBooking = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (dto: CreateManualBookingDto) => createManualBooking(dto),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['barber-bookings'] });
      queryClient.invalidateQueries({ queryKey: ['my-bookings'] });
      // ثبت نوبت دستی اعتبار پیامک می‌کَشد؛ بدون این invalidate، اعتبار باقی‌مانده
      // تا پایان پنجرهٔ staleTime قدیمی می‌ماند و «اشتراک تمام شده» اشتباهاً
      // هنوز با اعتبار بالا نمایش داده می‌شود.
      queryClient.invalidateQueries({ queryKey: subscriptionKeys.all });
      toast.success('نوبت با موفقیت ثبت شد.');
    },
    onError: (error: any) => {
      toast.error(error?.response?.data?.message || 'خطا در ثبت نوبت');
    },
  });
};
