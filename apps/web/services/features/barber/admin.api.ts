import { api } from '@/services/api/client';
import { endpoints } from '@/services/api/endpoints';
import { ApiListResponse, ApiSingleResponse } from '@/services/api/types';

import {
  BarberManagementApprovalFilter,
  BarberManagementDisplayFilter,
  BarberProfile,
  BarberResponse,
  BarberReview,
  ModerateBarberReviewDto,
  ReviewBarberDto,
  UpdateBarberProfile,
} from './types';

export async function notApprovedBarberList(query?: {
  page: number;
  limit: number;
  search?: string;
}) {
  const { data } = await api.get<ApiListResponse<BarberResponse>>(
    endpoints.barber.admin.list,
    {
      params: query,
    },
  );

  return data;
}

export async function adminBarberManagementList(query?: {
  page: number;
  limit: number;
  search?: string;
  /** فیلتر جغرافیایی — از DTO پایه (QueryDto) ارث می‌برد. */
  provinceId?: number;
  cityId?: number;
  /** وضعیت نمایش عمومی (ستون «وضعیت نمایش» در جدول). */
  display?: BarberManagementDisplayFilter;
  /** وضعیت تأیید پروفایل (ستون «وضعیت پروفایل»). */
  approval?: BarberManagementApprovalFilter;
}) {
  const { data } = await api.get<ApiListResponse<BarberResponse>>(
    endpoints.barber.admin.managementList,
    { params: query },
  );
  return data;
}

export const getBarberById = async (id: string) => {
  const url = endpoints.barber.admin.detail(id);
  const { data } = await api.get<ApiSingleResponse<BarberProfile>>(url);
  return data;
};

/**
 * جزئیات پروفایل برای دیالوگ «بررسی/تایید آرایشگر».
 * لیست تایید آرایشگر شناسهٔ کاربر را برمی‌گرداند، بنابراین باید از مسیر
 * اختصاصی approval استفاده شود (مسیر detail انتظار uuid پروفایل دارد).
 */
export const getBarberApprovalDetail = async (id: string) => {
  const url = endpoints.barber.admin.approvalDetail(id);
  const { data } = await api.get<ApiSingleResponse<BarberProfile>>(url);
  return data;
};

export const updateBarber = async (dto: UpdateBarberProfile) => {
  const { data } = await api.patch<ApiSingleResponse<BarberProfile>>(
    endpoints.barber.admin.update,
    dto,
  );
  return data;
};

export const setBarberActive = async (id: number, isActive: boolean) => {
  const { data } = await api.patch<
    ApiSingleResponse<{ id: number; isActive: boolean }>
  >(endpoints.barber.admin.setActive(id), { isActive });
  return data;
};

export const restoreBarberAccount = async (id: number) => {
  const { data } = await api.patch<
    ApiSingleResponse<{
      id: number;
      isActive: boolean;
      isAccountActive: boolean;
    }>
  >(endpoints.barber.admin.restoreAccount(id));
  return data;
};

export const deleteBarber = async (id: number) => {
  const { data } = await api.delete<ApiSingleResponse<{ id: number }>>(
    endpoints.barber.admin.remove(id),
  );
  return data;
};

export async function reviewBarber(id: string, dto: ReviewBarberDto) {
  const { data } = await api.patch<ApiSingleResponse<BarberResponse>>(
    endpoints.barber.admin.review(id),
    dto,
  );

  return data;
}

export async function barberReviewListAdmin(query?: {
  page?: number;
  limit?: number;
  status?: 'pending' | 'approved' | 'rejected';
  search?: string;
}) {
  const { data } = await api.get<ApiListResponse<BarberReview>>(
    endpoints.barber.adminReviews.list,
    {
      params: query,
    },
  );

  return data;
}

export async function moderateBarberReview(
  id: string,
  dto: ModerateBarberReviewDto,
) {
  const { data } = await api.patch<ApiSingleResponse<BarberReview>>(
    endpoints.barber.adminReviews.moderate(id),
    dto,
  );

  return data;
}
