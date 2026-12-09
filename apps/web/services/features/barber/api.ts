import {
  getImageUploadError,
  safeUploadFileName,
} from '@/lib/image-upload';
import { api } from '@/services/api/client';
import { endpoints } from '@/services/api/endpoints';
import { ApiListResponse, ApiSingleResponse } from '@/services/api/types';

import {
  Barber,
  BarberProfile,
  BarberResponse,
  BarberReview,
  CreateBarberReviewDto,
  MyBarberReviewInfo,
  MyReferralsInfo,
  SlotIntervalMinutes,
  UpdateBarberPortfolio,
  UpdateBarberProfile,
  WorkHours,
} from './types';

export async function barberList(query?: {
  page?: number;
  limit?: number;
  cityId?: number;
  provinceId?: number;
  search?: string;
  sort?: string;
  minPrice?: number;
  maxPrice?: number;
  minRating?: number;
  gender?: 'male' | 'female';
}) {
  const { data } = await api.get<ApiListResponse<BarberResponse>>(
    endpoints.barber.list,
    {
      params: query,
    },
  );

  return data;
}

export const getBarberById = async (id: number) => {
  const url = endpoints.barber.detail(id);
  const { data } = await api.get<ApiSingleResponse<Barber>>(url);
  return data;
};

export const getMyBarberProfile = async () => {
  const { data } = await api.get<ApiSingleResponse<BarberProfile>>(
    endpoints.barber.myPofile,
  );
  return data;
};

export const updateBarberProfile = async (dto: UpdateBarberProfile) => {
  const { data } = await api.patch<ApiSingleResponse<BarberProfile>>(
    endpoints.barber.updateProfile,
    dto,
  );
  return data;
};

export const uploadProfileImage = async (file: File): Promise<string> => {
  const validationError = getImageUploadError(file);
  if (validationError) throw new Error(validationError);
  const formData = new FormData();
  // نام فایل حفظ می‌شود: بک‌اند پسوند `originalname` را اعتبارسنجی می‌کند و
  // MIME را از همان می‌گیرد. FormData بدون نام، خطای «فرمت فایل مجاز نیست»
  // می‌گرفت.
  formData.append('image', file, safeUploadFileName(file.name, 'profile'));
  const { data } = await api.post(
    endpoints.barber.updateProfileImage,
    formData,
    {
      headers: { 'Content-Type': 'multipart/form-data' },
    },
  );
  const payload = data?.data ?? data;
  const imageUrl = payload?.imageUrl;
  /**
   * پاسخ نامعتبر سرور باید خطای روشن بدهد، نه یک `undefined` که بعداً به
   * `<Image src={undefined}>` تبدیل شود و تصویر شکسته بسازد.
   */
  if (typeof imageUrl !== 'string' || !imageUrl.trim()) {
    throw new Error('پاسخ سرور برای آپلود عکس پروفایل نامعتبر بود.');
  }
  return imageUrl;
};

export const updateBarberPortfolio = async (
  input: UpdateBarberPortfolio,
): Promise<ApiSingleResponse<BarberProfile>> => {
  const formData = new FormData();
  input.files.forEach(file => formData.append('portfolio', file));
  formData.append('existingImages', JSON.stringify(input.existingImages));

  const { data } = await api.patch<ApiSingleResponse<BarberProfile>>(
    endpoints.barber.portfolio,
    formData,
    { headers: { 'Content-Type': 'multipart/form-data' } },
  );
  return data;
};

export const getWorkHours = async () => {
  const { data } = await api.get<ApiListResponse<WorkHours>>(
    endpoints.barber.workHours,
  );
  return data;
};

export const updateWorkHours = async (dto: {
  hours: WorkHours[];
  slotIntervalMinutes?: SlotIntervalMinutes;
}) => {
  const { data } = await api.post<ApiListResponse<WorkHours>>(
    endpoints.barber.updateWorkHours,
    dto,
  );
  return data;
};

export const getMyReferralCode = async () => {
  const { data } = await api.get(endpoints.barber.referralCode);
  return data;
};

export const getMyReferrals = async (): Promise<
  ApiSingleResponse<MyReferralsInfo>
> => {
  const { data } = await api.get<ApiSingleResponse<MyReferralsInfo>>(
    endpoints.referral.myReferrals,
  );
  return data;
};

export const getBarberReviews = async (
  barberId: number | string,
  params?: { page?: number; limit?: number },
) => {
  const { data } = await api.get<ApiListResponse<BarberReview>>(
    endpoints.barber.reviews(barberId),
    { params },
  );
  return data;
};

/**
 * نظرهای خودِ آرایشگر (دراور داشبورد).
 *
 * چرا نه `getBarberReviews`؟ آن مسیر عمومی است و ۴۰۴ می‌دهد اگر پروفایل
 * هنوز عمومی/تایید نشده باشد؛ آرایشگر در داشبورد خودش نباید پیام خطا
 * ببیند. این مسیر شناسهٔ آرایشگر را از نشست می‌گیرد.
 */
export const getOwnBarberReviews = async (params?: {
  page?: number;
  limit?: number;
}) => {
  const { data } = await api.get<ApiListResponse<BarberReview>>(
    endpoints.barber.ownReviews,
    { params },
  );
  return data;
};

export const getMyBarberReview = async (barberId: number | string) => {
  const { data } = await api.get<ApiSingleResponse<MyBarberReviewInfo>>(
    endpoints.barber.myReview(barberId),
  );
  return data;
};

export const getMyBarberReviews = async () => {
  const { data } = await api.get<ApiListResponse<BarberReview>>(
    endpoints.barber.myReviews,
  );
  return data;
};

export const createBarberReview = async (
  barberId: number | string,
  dto: CreateBarberReviewDto,
) => {
  const { data } = await api.post<ApiSingleResponse<BarberReview>>(
    endpoints.barber.reviews(barberId),
    dto,
  );
  return data;
};
