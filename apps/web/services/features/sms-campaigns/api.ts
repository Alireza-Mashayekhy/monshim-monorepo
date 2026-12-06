import { api } from '@/services/api/client';
import { endpoints } from '@/services/api/endpoints';
import {
  ApiListResponse,
  ApiSingleResponse,
  PaginationMeta,
} from '@/services/api/types';

import {
  AdminSmsCampaignQuery,
  CreateSmsCampaignDto,
  SmsCampaign,
  SmsCampaignAdmin,
} from './types';

/** پاسخ لیست ممکن است آرایه یا بستهٔ صفحه‌بندی‌شده باشد */
const extractList = <T>(payload: unknown): T[] => {
  if (Array.isArray(payload)) return payload as T[];

  const nested = (payload as { data?: unknown })?.data;
  if (Array.isArray(nested)) return nested as T[];

  return [];
};

/* ─────────────────  سمت آرایشگر  ───────────────── */

export const getSmsCampaigns = async (): Promise<SmsCampaign[]> => {
  const { data } = await api.get<
    ApiListResponse<SmsCampaign> | ApiSingleResponse<SmsCampaign[]>
  >(endpoints.club.campaigns);

  return extractList<SmsCampaign>(data?.data);
};

/**
 * ثبت کمپین — فقط وضعیت pending ثبت می‌شود؛ ارسال واقعی پس از تأیید
 * ادمین از پنل مدیریت انجام می‌شود.
 */
export const createSmsCampaign = async (
  dto: CreateSmsCampaignDto,
): Promise<SmsCampaign> => {
  const { data } = await api.post<ApiSingleResponse<SmsCampaign>>(
    endpoints.club.campaigns,
    dto,
  );
  return data?.data;
};

/* ─────────────────  سمت ادمین  ───────────────── */

export const getAdminSmsCampaigns = async (
  params: AdminSmsCampaignQuery,
): Promise<{ data: SmsCampaignAdmin[]; pagination?: PaginationMeta }> => {
  const { data } = await api.get<
    ApiListResponse<SmsCampaignAdmin> | ApiSingleResponse<SmsCampaignAdmin[]>
  >(endpoints.adminSmsCampaigns.list, { params });

  const payload = data?.data;
  const list = extractList<SmsCampaignAdmin>(payload);

  const pagination: PaginationMeta | undefined = Array.isArray(payload)
    ? (data as ApiListResponse<SmsCampaignAdmin>)?.pagination
    : ((payload as { pagination?: PaginationMeta })?.pagination ??
      (data as ApiListResponse<SmsCampaignAdmin>)?.pagination);

  return { data: list, pagination };
};

/** تأیید ادمین → ارسال واقعی bulk از سمت سرور. */
export const approveSmsCampaign = async (
  id: string,
): Promise<SmsCampaignAdmin> => {
  const { data } = await api.patch<ApiSingleResponse<SmsCampaignAdmin>>(
    endpoints.adminSmsCampaigns.approve(id),
  );
  return data?.data;
};

export const rejectSmsCampaign = async (
  id: string,
  note?: string,
): Promise<SmsCampaignAdmin> => {
  const { data } = await api.patch<ApiSingleResponse<SmsCampaignAdmin>>(
    endpoints.adminSmsCampaigns.reject(id),
    note ? { note } : {},
  );
  return data?.data;
};

export const retrySmsCampaign = async (
  id: string,
): Promise<SmsCampaignAdmin> => {
  const { data } = await api.patch<ApiSingleResponse<SmsCampaignAdmin>>(
    endpoints.adminSmsCampaigns.retry(id),
  );
  return data?.data;
};
