import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { toast } from 'sonner';

import { revalidateMyPublicBarberPage } from '@/lib/actions/public-page';
import { getApiErrorMessage } from '@/lib/api-error';
import type { ApiListResponse, ApiSingleResponse } from '@/services/api/types';

import {
  barberList,
  createBarberReview,
  getBarberById,
  getBarberReviews,
  getMyBarberProfile,
  getMyBarberReview,
  getMyBarberReviews,
  getMyReferralCode,
  getMyReferrals,
  getOwnBarberReviews,
  getWorkHours,
  updateBarberPortfolio,
  updateBarberProfile,
  updateWorkHours,
  uploadProfileImage,
} from './api';
import {
  Barber,
  BarberProfile,
  BarberResponse,
  BarberReview,
  CreateBarberReviewDto,
  SlotIntervalMinutes,
  UpdateBarberPortfolio,
  UpdateBarberProfile,
  WorkHours,
} from './types';

export const useBarberList = (
  params?: {
    cityId?: number;
    provinceId?: number;
    search?: string;
    sort?: string;
    minPrice?: number;
    maxPrice?: number;
    minRating?: number;
    gender?: 'male' | 'female';
    limit?: number;
  },
  initialPage?: ApiListResponse<BarberResponse> | null,
  options?: { enabled?: boolean },
) => {
  return useInfiniteQuery({
    queryKey: ['barbers', params],
    queryFn: ({ pageParam = 1 }) =>
      barberList({
        page: pageParam,
        limit: params?.limit || 10,
        cityId: params?.cityId,
        provinceId: params?.provinceId,
        search: params?.search,
        sort: params?.sort,
        minPrice: params?.minPrice,
        maxPrice: params?.maxPrice,
        minRating: params?.minRating,
        gender: params?.gender,
      }),
    enabled: options?.enabled ?? true,
    getNextPageParam: lastPage => {
      // اگر پاسخ API ساختار لیست استاندارد را نداشته باشد (مثلاً یک صفحه‌ی
      // HTML خطا با کد ۲۰۰ از سمت پروکسی/CDN بیاید)، نبودِ `pagination`
      // باعث کرش کل صفحه‌ی عمومی /explore می‌شد. این‌جا «صفحه‌ی بعدی
      // نامشخص» را به‌معنای «همین‌جا تمام» می‌گیریم؛ برای پاسخ سالم هیچ
      // تفاوتی در رفتار ایجاد نمی‌کند.
      const pagination = lastPage?.pagination;
      if (!pagination) return undefined;
      const { page, totalPages } = pagination;
      return page < totalPages ? page + 1 : undefined;
    },
    initialPageParam: 1,
    initialData: initialPage
      ? { pages: [initialPage], pageParams: [1] }
      : undefined,
    staleTime: 2 * 60 * 1000, // 2 دقیقه
  });
};

export const useHomeBarberList = (
  params?: {
    cityId?: number;
    provinceId?: number;
    search?: string;
    sort?: string;
    minPrice?: number;
    maxPrice?: number;
    minRating?: number;
    gender?: 'male' | 'female';
    limit?: number;
  },
  options?: { enabled?: boolean },
) => {
  return useQuery({
    queryKey: ['homeBarbers', params],
    queryFn: () =>
      barberList({
        page: 1,
        limit: params?.limit || 10,
        cityId: params?.cityId,
        provinceId: params?.provinceId,
        search: params?.search,
        sort: params?.sort,
        minPrice: params?.minPrice,
        maxPrice: params?.maxPrice,
        minRating: params?.minRating,
        gender: params?.gender,
      }),
    staleTime: 2 * 60 * 1000,
    enabled: options?.enabled ?? true,
  });
};

export const useBarber = (id: number, initialBarber?: Barber) => {
  return useQuery({
    queryKey: ['barber', id],
    queryFn: () => getBarberById(id),
    enabled: !!id,
    initialData: initialBarber
      ? ({
          status: 200,
          message: '',
          data: initialBarber,
        } satisfies ApiSingleResponse<Barber>)
      : undefined,
    staleTime: 5 * 60 * 1000,
  });
};

export const useMyBarberProfile = () => {
  return useQuery({
    queryKey: ['my-barber-profile'],
    queryFn: getMyBarberProfile,
    staleTime: 5 * 60 * 1000,
  });
};

export const useUpdateBarberProfile = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (dto: UpdateBarberProfile) => updateBarberProfile(dto),
    onSuccess: response => {
      queryClient.invalidateQueries({ queryKey: ['my-barber-profile'] });
      queryClient.invalidateQueries({ queryKey: ['barber'] });
      queryClient.invalidateQueries({ queryKey: ['available-slots'] });
      // کشِ SSR صفحهٔ عمومی/رزرو (که ۳۰۰ ثانیه زنده می‌ماند) هم تازه شود؛
      // برای آرایشگرِ تاییدشده این ویرایش فقط پیش‌نویس است، ولی برای
      // آرایشگرِ تاییدنشده یا فیلدهای عمومی (ساعت کاری/بازهٔ نوبت) همان
      // لحظه در صفحه‌های عمومی دیده می‌شود.
      void revalidateMyPublicBarberPage();
      if (response?.data?.pendingStatus === 'pending') {
        toast.success(
          'تغییرات ذخیره شد و پس از تایید پشتیبانی برای کاربران نمایش داده می‌شود.',
        );
      } else {
        toast.success('پروفایل با موفقیت به‌روزرسانی شد.');
      }
    },
    onError: (error: unknown) => {
      // پیام فارسی سرور (شامل خطاهای آرایه‌ای class-validator مثل
      // «طول و عرض جغرافیایی باید همراه هم ارسال شوند») نمایش داده می‌شود.
      toast.error(getApiErrorMessage(error, 'خطا در به‌روزرسانی پروفایل'));
    },
  });
};

export const useUpdateSlotInterval = () => {
  const queryClient = useQueryClient();
  const profileQueryKey = ['my-barber-profile'];

  return useMutation({
    mutationFn: (slotIntervalMinutes: SlotIntervalMinutes) =>
      updateBarberProfile({ slotIntervalMinutes }),
    // به‌روزرسانی خوش‌بینانه: بلافاصله بعد از کلیک، مقدار کشِ پروفایل عوض
    // می‌شود تا برچسب «فعال: ...» و تیک گزینه بدون انتظار برای refetch
    // تغییر کنند؛ اگر درخواست خطا داد، مقدار قبلی برگردانده می‌شود.
    onMutate: async slotIntervalMinutes => {
      await queryClient.cancelQueries({ queryKey: profileQueryKey });

      const previousProfile =
        queryClient.getQueryData<ApiSingleResponse<BarberProfile>>(
          profileQueryKey,
        );

      queryClient.setQueryData<ApiSingleResponse<BarberProfile>>(
        profileQueryKey,
        old =>
          old
            ? {
                ...old,
                data: { ...old.data, slotIntervalMinutes },
              }
            : old,
      );

      return { previousProfile };
    },
    onError: (error: any, _variables, context) => {
      if (context?.previousProfile) {
        queryClient.setQueryData(profileQueryKey, context.previousProfile);
      }
      toast.error(
        error.response?.data?.message || 'خطا در ذخیره فاصله زمانی نوبت‌ها',
      );
    },
    onSuccess: (_data, slotIntervalMinutes) => {
      const label =
        slotIntervalMinutes === 60
          ? '۱ ساعت'
          : `${slotIntervalMinutes.toLocaleString('fa-IR')} دقیقه`;
      toast.success(`فاصله زمانی نوبت‌ها روی ${label} تنظیم شد.`);
    },
    onSettled: () => {
      // همگام‌سازی نهایی با سرور بعد از موفقیت یا برگرداندن خطا.
      queryClient.invalidateQueries({ queryKey: profileQueryKey });
      queryClient.invalidateQueries({ queryKey: ['barber'] });
      queryClient.invalidateQueries({ queryKey: ['available-slots'] });
      // بازهٔ نوبت در پاسخِ عمومی پروفایل هم نمایش داده می‌شود.
      void revalidateMyPublicBarberPage();
    },
  });
};

export const useUploadProfileImage = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (file: File) => uploadProfileImage(file),
    onSuccess: () => {
      const currentProfile =
        queryClient.getQueryData<ApiSingleResponse<BarberProfile>>([
          'my-barber-profile',
        ]);
      queryClient.invalidateQueries({ queryKey: ['my-barber-profile'] });
      if (currentProfile?.data?.isApproved) {
        toast.success(
          'عکس پروفایل ذخیره شد و پس از تایید پشتیبانی برای کاربران نمایش داده می‌شود.',
        );
      } else {
        toast.success('عکس پروفایل با موفقیت آپلود شد.');
      }
    },
    onError: (error: unknown) => {
      // الگوی یکسان مدیریت خطا: پیام فارسیِ سرور، و در غیر آن پیام دقیق
      // شبکه/تایم‌اوت/۵xx — بدون افشای جزئیات داخلی.
      toast.error(getApiErrorMessage(error, 'خطا در آپلود عکس'));
    },
  });
};

export const useUpdateBarberPortfolio = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: UpdateBarberPortfolio) => updateBarberPortfolio(input),
    onSuccess: async response => {
      await queryClient.invalidateQueries({ queryKey: ['my-barber-profile'] });
      void revalidateMyPublicBarberPage();
      if (response?.data?.pendingStatus === 'pending') {
        toast.success(
          'نمونه‌کارها ذخیره شد و پس از تایید پشتیبانی برای کاربران نمایش داده می‌شود.',
        );
      } else {
        toast.success('نمونه‌کارها با موفقیت به‌روزرسانی شدند.');
      }
    },
    onError: (error: unknown) => {
      toast.error(
        getApiErrorMessage(error, 'خطا در به‌روزرسانی نمونه‌کارها'),
      );
    },
  });
};

// services/features/barber/hooks.ts
export const useWorkHours = () => {
  return useQuery({
    queryKey: ['work-hours'],
    queryFn: getWorkHours,
    staleTime: 5 * 60 * 1000,
  });
};

export const useUpdateWorkHours = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: {
      hours: WorkHours[];
      slotIntervalMinutes?: SlotIntervalMinutes;
    }) => updateWorkHours(payload),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['work-hours'] });
      queryClient.invalidateQueries({ queryKey: ['my-barber-profile'] });
      queryClient.invalidateQueries({ queryKey: ['barber'] });
      queryClient.invalidateQueries({ queryKey: ['available-slots'] });
      void revalidateMyPublicBarberPage();
      toast.success('ساعات رزرو با موفقیت به‌روز شد.');
    },
    onError: (error: any) => {
      toast.error(
        error.response?.data?.message || 'خطا در به‌روزرسانی ساعات رزرو',
      );
    },
  });
};

export const useMyReferralCode = (enabled = true) => {
  return useQuery({
    queryKey: ['my-referral-code'],
    queryFn: getMyReferralCode,
    staleTime: 10 * 60 * 1000, // ۱۰ دقیقه
    enabled,
  });
};

export const useMyReferrals = (enabled = true) => {
  return useQuery({
    queryKey: ['my-referrals'],
    queryFn: getMyReferrals,
    staleTime: 2 * 60 * 1000, // ۲ دقیقه
    enabled,
  });
};

export const useBarberReviews = (
  barberId: number | string,
  params?: { page?: number; limit?: number },
  initialData?: ApiListResponse<BarberReview> | null,
) => {
  return useQuery({
    queryKey: ['barber-reviews', barberId, params],
    queryFn: () => getBarberReviews(barberId, params),
    enabled: barberId !== undefined && barberId !== null && barberId !== '',
    initialData: params?.page === 1 ? (initialData ?? undefined) : undefined,
    staleTime: 60 * 1000,
  });
};

/**
 * نظرهای خودِ آرایشگر برای دراور داشبورد.
 *
 * @param enabled دراورِ بسته نباید کوئری بفرستد؛ پیش‌فرض `true` است.
 *
 * کلید کوئری از کلید مسیر عمومی جداست، چون منبع داده فرق دارد (این یکی
 * شناسه را از نشست می‌گیرد و به وضعیت عمومی پروفایل کاری ندارد).
 */
export const useOwnBarberReviews = (
  params?: { page?: number; limit?: number },
  enabled = true,
) => {
  return useQuery({
    queryKey: ['barber-reviews-own', params],
    queryFn: () => getOwnBarberReviews(params),
    enabled,
    staleTime: 60 * 1000,
  });
};

export const useMyBarberReview = (
  barberId: number | string,
  enabled = true,
) => {
  return useQuery({
    queryKey: ['my-barber-review', barberId],
    queryFn: () => getMyBarberReview(barberId),
    enabled:
      enabled && barberId !== undefined && barberId !== null && barberId !== '',
    staleTime: 60 * 1000,
  });
};

export const useMyBarberReviews = () => {
  return useQuery({
    queryKey: ['my-barber-reviews'],
    queryFn: getMyBarberReviews,
    staleTime: 60 * 1000,
  });
};

export const useCreateBarberReview = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      barberId,
      dto,
    }: {
      barberId: number | string;
      dto: CreateBarberReviewDto;
    }) => createBarberReview(barberId, dto),
    onSuccess: (result, variables) => {
      queryClient.setQueryData(
        ['my-barber-review', variables.barberId],
        {
          status: result.status,
          message: result.message,
          data: {
            myReview: result.data,
            canReview: false,
            eligibilityReason: 'ALREADY_REVIEWED',
          },
        },
      );
      queryClient.invalidateQueries({ queryKey: ['barber-reviews'] });
      queryClient.invalidateQueries({
        queryKey: ['my-barber-review', variables.barberId],
      });
      queryClient.invalidateQueries({ queryKey: ['my-barber-reviews'] });
      queryClient.invalidateQueries({ queryKey: ['barber'] });
      queryClient.invalidateQueries({ queryKey: ['barbers'] });
      queryClient.invalidateQueries({ queryKey: ['homeBarbers'] });
      toast.success('نظر شما ثبت شد و پس از تایید ادمین نمایش داده می‌شود.');
    },
    onError: (error: any) => {
      toast.error(error.response?.data?.message || 'خطا در ثبت نظر');
    },
  });
};
