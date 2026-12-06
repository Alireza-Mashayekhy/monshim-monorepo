// app/(dashboard)/financial/page.tsx
'use client';

import { ArrowDownLeft, CreditCard, Wallet } from 'lucide-react';
import { useState } from 'react';

import { CardDrawer } from '@/components/dashboard/financial/card-drawer';
import { WithdrawDrawer } from '@/components/dashboard/financial/withdraw-drawer';
import DashboardShell from '@/components/dashboard/layout/dashboard-shell';
import AppCard from '@/components/shared/app-card';
import FadeIn from '@/components/shared/fade-in';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import {
  formatTransactionReason,
  isBarberCancellationDebit,
} from '@/lib/transaction-reason';
import { formatPrice } from '@/lib/utils';
import {
  useTransactions,
  useWalletBalance,
} from '@/services/features/wallet/hooks';

export default function FinancialPage() {
  const [showCardDrawer, setShowCardDrawer] = useState(false);
  const [showWithdrawDrawer, setShowWithdrawDrawer] = useState(false);

  const {
    data: balanceData,
    isLoading: balanceLoading,
    error: balanceError,
  } = useWalletBalance();

  const { data: transactionsData, isLoading: transactionsLoading } =
    useTransactions(1, 10);

  const balance = balanceData?.data?.balance || 0;

  if (balanceError) {
    return (
      <DashboardShell>
        <div className="text-center py-10 text-red-500">
          خطا در بارگذاری اطلاعات مالی. لطفاً مجدداً تلاش کنید.
        </div>
      </DashboardShell>
    );
  }

  return (
    <DashboardShell>
      <FadeIn>
        <AppCard className="bg-gradient-to-br from-primary to-primary/60 text-white">
          <div className="flex justify-between items-start">
            <div>
              <p className="text-white/70">موجودی کیف پول</p>
              {balanceLoading ? (
                <Skeleton className="h-10 w-32 bg-white/20 mt-2" />
              ) : (
                <h2 className="mt-2 text-4xl font-bold">
                  {formatPrice(balance)}
                </h2>
              )}
              <p className="text-white/70 text-sm">تومان</p>
            </div>
            <Wallet size={32} className="text-white/50" />
          </div>
          <div className="mt-6 flex flex-wrap gap-2.5">
            <Button
              variant="secondary"
              className="flex-1 text-primary"
              onClick={() => setShowWithdrawDrawer(true)}
              disabled={balance <= 0}
            >
              <ArrowDownLeft size={16} /> تسویه وجه
            </Button>
            <Button
              variant="secondary"
              className="flex-1 text-primary"
              onClick={() => setShowCardDrawer(true)}
            >
              <CreditCard size={16} /> کارت‌ها
            </Button>
          </div>
        </AppCard>
      </FadeIn>

      <FadeIn delay={0.1}>
        <div className="mb-3 space-y-1">
          <h3 className="font-bold text-gray-800 text-sm">تراکنش‌های اخیر</h3>
          <p className="text-[11px] leading-5 text-gray-400">
            درآمدهای پرداخت‌شده در درگاه، تسویه‌ها، شارژ کیف پول و کسرِ بابت
            لغو رزرو نمایش داده می‌شوند؛ نوبت‌های دستی یا پرداخت‌نشده و
            تراکنش‌های ناموفق در این لیست نمی‌آیند.
          </p>
        </div>
        <div className="space-y-3">
          {transactionsLoading ? (
            <>
              {[1, 2, 3].map(i => (
                <Skeleton key={i} className="h-16 w-full rounded-2xl" />
              ))}
            </>
          ) : transactionsData?.data && transactionsData?.data?.length > 0 ? (
            transactionsData.data.slice(0, 10).map(t => {
              // کسرِ لغو رزرو: قرمز + توضیح «از حساب شما کم شده»؛ بدون هیچ
              // متن «در انتظار واریز دستی» (آن متن فقط برای بازپرداخت به
              // مشتری است و به آرایشگر تعلق ندارد).
              const isCancellation = isBarberCancellationDebit(t);
              return (
                <AppCard
                  key={t.id}
                  className="flex justify-between items-center"
                >
                  <div>
                    <p className="font-bold text-gray-800 text-sm">
                      {formatTransactionReason(t)}
                    </p>
                    <span className="text-xs text-gray-400">
                      {new Date(t.createdAt).toLocaleDateString('fa-IR')}
                    </span>
                    {isCancellation ? (
                      <span
                        className="mt-1 block text-xs font-medium text-red-600"
                        data-testid="cancellation-note"
                      >
                        بابت لغو رزرو از حساب شما کم شده
                      </span>
                    ) : (
                      t.type === 'REFUND' && (
                        <span
                          className={`mt-1 block text-xs font-medium ${
                            t.status === 'PENDING'
                              ? 'text-amber-600'
                              : t.status === 'COMPLETED'
                                ? 'text-green-600'
                                : 'text-red-600'
                          }`}
                        >
                          {t.status === 'PENDING'
                            ? 'در انتظار واریز دستی به حساب شما'
                            : t.status === 'COMPLETED'
                              ? 'واریز دستی به حساب شما ثبت شده است'
                              : 'واریز بازپرداخت ناموفق بوده است'}
                        </span>
                      )
                    )}
                  </div>
                  <span
                    className={`text-sm font-bold ${
                      isCancellation
                        ? 'text-red-500'
                        : t.type === 'REFUND' && t.status === 'PENDING'
                          ? 'text-amber-600'
                          : t.type === 'DEPOSIT' ||
                              t.type === 'INCOME' ||
                              t.type === 'REFUND'
                            ? 'text-green-600'
                            : 'text-red-500'
                    }`}
                  >
                    {isCancellation
                      ? '-'
                      : t.type === 'DEPOSIT' ||
                          t.type === 'INCOME' ||
                          t.type === 'REFUND'
                        ? '+'
                        : '-'}
                    {formatPrice(t.amount)}
                  </span>
                </AppCard>
              );
            })
          ) : (
            <p className="text-gray-400 text-center py-6 bg-gray-50 rounded-2xl border border-dashed border-gray-200">
              تراکنشی یافت نشد
            </p>
          )}
        </div>
      </FadeIn>

      <CardDrawer open={showCardDrawer} onOpenChange={setShowCardDrawer} />
      <WithdrawDrawer
        open={showWithdrawDrawer}
        onOpenChange={setShowWithdrawDrawer}
        balance={balance}
      />
    </DashboardShell>
  );
}
