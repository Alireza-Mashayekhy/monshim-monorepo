import { SMS_STATUS_META, SmsCampaignStatus } from '@/services/features/sms-campaigns/types';

interface SmsStatusBadgeProps {
  status: SmsCampaignStatus;
  className?: string;
}

/** نشان وضعیت کمپین پیامک — بین دراور آرایشگر و جدول ادمین مشترک. */
export function SmsStatusBadge({ status, className = '' }: SmsStatusBadgeProps) {
  const meta = SMS_STATUS_META[status] ?? SMS_STATUS_META.pending;

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset ${meta.badgeClass} ${className}`}
      data-testid="sms-status-badge"
      data-status={status}
    >
      <span className={`size-1.5 rounded-full ${meta.dotClass}`} aria-hidden />
      {meta.label}
    </span>
  );
}
