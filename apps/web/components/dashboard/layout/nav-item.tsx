'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

import { usePendingBookingsCount } from '@/hooks/use-pending-bookings-count';
import { cn } from '@/lib/utils';

import PendingBadge from './pending-badge';

interface Props {
  title: string;
  href: string;
  icon: React.ElementType;
}

/** مسیر نوبت‌ها — تنها آیتمی که بدج «در انتظار تایید» می‌گیرد. */
const APPOINTMENTS_HREF = '/dashboard/appointments';

export default function NavItem({ title, href, icon: Icon }: Props) {
  const pathname = usePathname();

  const active =
    pathname === href || (href !== '/dashboard' && pathname.startsWith(href));

  // فقط آیتم نوبت‌ها عدد را می‌خواند؛ بقیهٔ آیتم‌ها درخواست اضافه نمی‌زنند.
  const isAppointments = href === APPOINTMENTS_HREF;
  const { count: pendingCount } = usePendingBookingsCount(isAppointments);

  return (
    <Link
      href={href}
      className={cn(
        'flex items-center gap-3 rounded-2xl px-4 py-3 transition-all duration-200',
        active ? 'bg-primary text-white' : 'hover:bg-primary-50 text-slate-600',
      )}
    >
      <Icon size={20} />

      <span className="min-w-0 flex-1">{title}</span>

      {isAppointments && <PendingBadge count={pendingCount} onStrong={active} />}
    </Link>
  );
}
