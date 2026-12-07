'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import {
  createPublicPageDiscount,
  deletePublicPageDiscount,
  DiscountApplicableTo,
  getDiscountTargetPlans,
  getPublicPageDiscounts,
  updatePublicPageDiscount,
} from './admin-api';

const discountsKey = ['public-page-discounts'] as const;

export function usePublicPageDiscounts() {
  return useQuery({ queryKey: discountsKey, queryFn: getPublicPageDiscounts });
}

/**
 * پلن‌های قابل هدف‌گیری در کد تخفیف.
 *
 * `staleTime` طولانی: این پلن‌ها فقط وقتی عوض می‌شوند که ادمین قیمت/نام
 * را در همین پنل ویرایش کند، و آن مسیر کلیدهای
 * `['public-page-discounts']` را invalidate می‌کند. ۵ دقیقه کافی است.
 */
export function useDiscountTargetPlans() {
  return useQuery({
    queryKey: ['discount-target-plans'],
    queryFn: getDiscountTargetPlans,
    staleTime: 5 * 60 * 1000,
  });
}

export function useCreatePublicPageDiscount() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: createPublicPageDiscount,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: discountsKey }),
  });
}

export function useUpdatePublicPageDiscount() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      ...dto
    }: {
      id: string;
      code?: string;
      percentOff?: number;
      isActive?: boolean;
      applicableTo?: DiscountApplicableTo;
      applicablePlanIds?: string[] | null;
      maxTotalUses?: number | null;
      maxUsesPerUser?: number | null;
      startsAt?: string | null;
      expiresAt?: string | null;
    }) => updatePublicPageDiscount(id, dto),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: discountsKey }),
  });
}

export function useDeletePublicPageDiscount() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: deletePublicPageDiscount,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: discountsKey }),
  });
}
