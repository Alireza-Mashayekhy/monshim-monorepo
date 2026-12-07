'use client';

import { Check, Layers, TriangleAlert } from 'lucide-react';
import { useMemo } from 'react';

import { Skeleton } from '@/components/ui/skeleton';
import { toPersianDigits } from '@/lib/utils';
import {
  DiscountApplicableTo,
  DiscountTargetPlan,
} from '@/services/features/public-page/admin-api';
import { useDiscountTargetPlans } from '@/services/features/public-page/admin-hooks';

/**
 * انتخاب «این کد تخفیف مخصوص کدام پلن‌هاست».
 *
 * رفتار:
 *  • هیچ پلنی انتخاب نشده → کد روی **همهٔ** پلن‌های آن کاربرد کار می‌کند
 *    (رفتار قدیمی). برای همین گزینهٔ «همه» صریح و پیش‌فرض است، نه
 *    اینکه کاربر را مجبور کند همه را تیک بزند.
 *  • یک/چند پلن انتخاب شده → کد فقط روی همان‌ها کار می‌کند و روی بقیه
 *    پیام «مخصوص پلن ... است» می‌دهد.
 *
 * ⚠️ فهرست پلن‌ها بر اساس `applicableTo` فیلتر می‌شود: نشان‌دادن پلن
 * صفحهٔ اختصاصی وقتی کاربرد «فقط اشتراک پیامکی» است، دعوت به ساختن
 * کدی می‌کرد که بک‌اند به‌درستی رد می‌کند — یعنی خطا در آخرین لحظه.
 */
export function PlanScopePicker({
  applicableTo,
  selectedIds,
  onChange,
}: {
  applicableTo: DiscountApplicableTo;
  selectedIds: string[];
  onChange: (ids: string[]) => void;
}) {
  const { data, isLoading } = useDiscountTargetPlans();
  const plans = useMemo(() => data?.data ?? [], [data]);

  const visiblePlans = useMemo(
    () =>
      plans.filter(plan =>
        applicableTo === 'BOTH'
          ? true
          : applicableTo === 'SUBSCRIPTION'
            ? plan.planType === 'sms'
            : plan.planType === 'public_page',
      ),
    [plans, applicableTo],
  );

  /*
   * اگر کاربرد کد عوض شود، پلن‌های انتخاب‌شده ممکن است دیگر در فهرست
   * نباشند. آن‌ها را در محاسبهٔ نمایش نگه می‌داریم ولی تیک‌شان را
   * نمی‌زنیم؛ در `useEffect` جدا تمیز می‌کنیم.
   */
  const visibleIds = new Set(visiblePlans.map(plan => plan.id));
  const staleSelected = selectedIds.filter(id => !visibleIds.has(id));

  /*
   * ⚠️ تمیزکردن انتخاب‌های منقضی عمداً اینجا و در رندر است، نه با
   * `useEffect`: `useEffect` یک فریم دیر اجرا می‌شود و اگر کاربر بلافاصله
   * «ذخیره» بزند، فهرست قدیمی (ناسازگار با کاربرد جدید) ارسال می‌شد و
   * سرور ۴۰۰ می‌داد. با محاسبهٔ همگام، `toggle`/`isAllPlans` همیشه روی
   * فهرست معتبر کار می‌کند.
   */
  const effectiveSelected = selectedIds.filter(id => visibleIds.has(id));
  const allPlans = effectiveSelected.length === 0;

  const toggle = (planId: string) => {
    const next = new Set(effectiveSelected);
    if (next.has(planId)) next.delete(planId);
    else next.add(planId);
    onChange([...next]);
  };

  const selectAll = () => onChange([]);

  if (isLoading) {
    return (
      <div className="space-y-2 rounded-2xl border bg-gray-50/60 p-3" aria-busy>
        <Skeleton className="h-4 w-32" />
        <Skeleton className="h-9 w-full rounded-xl" />
      </div>
    );
  }

  return (
    <div className="rounded-2xl border bg-gray-50/60 p-3">
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-xs font-bold text-gray-700">
          <Layers size={14} className="text-primary" />
          مخصوص کدام پلن‌ها؟
        </span>
        <span className="text-[11px] font-medium text-gray-400">
          {allPlans
            ? 'همهٔ پلن‌ها'
            : `${toPersianDigits(effectiveSelected.length)} پلن`}
        </span>
      </div>

      <div className="max-h-52 space-y-1 overflow-y-auto">
        {/* گزینهٔ «همه پلن‌ها» — معادل آرایهٔ خالی */}
        <button
          type="button"
          onClick={selectAll}
          data-testid="plan-scope-all"
          className={`flex w-full items-center gap-2 rounded-xl border px-2.5 py-2 text-right transition-colors ${
            allPlans
              ? 'border-primary/40 bg-primary-2'
              : 'border-transparent bg-white hover:border-primary/30'
          }`}
        >
          <span
            className={`flex size-4 shrink-0 items-center justify-center rounded-md border ${
              allPlans
                ? 'border-primary bg-primary text-white'
                : 'border-gray-300 bg-white'
            }`}
          >
            {allPlans && <Check size={11} strokeWidth={3} />}
          </span>
          <span className="flex-1 text-xs font-bold text-gray-800">
            همهٔ پلن‌ها
          </span>
          <span className="text-[10px] text-gray-400">
            کد روی هر پلنی کار می‌کند
          </span>
        </button>

        {visiblePlans.length === 0 ? (
          <p className="flex items-start gap-1.5 rounded-xl bg-amber-50 p-2.5 text-[11px] leading-5 text-amber-800">
            <TriangleAlert size={12} className="mt-0.5 shrink-0" />
            پلنی برای این کاربرد تعریف نشده است.
          </p>
        ) : (
          visiblePlans.map(plan => (
            <PlanRow
              key={plan.id}
              plan={plan}
              selected={effectiveSelected.includes(plan.id)}
              onToggle={() => toggle(plan.id)}
            />
          ))
        )}
      </div>

      {staleSelected.length > 0 && (
        <p className="mt-2 flex items-start gap-1.5 rounded-lg bg-amber-50 p-2 text-[11px] leading-5 text-amber-800">
          <TriangleAlert size={12} className="mt-0.5 shrink-0" />
          {toPersianDigits(staleSelected.length)} پلنِ انتخاب‌شده با کاربرد
          جدید سازگار نیست و ذخیره نخواهد شد.
        </p>
      )}

      <p className="mt-2 text-[10.5px] leading-5 text-gray-400">
        {allPlans
          ? 'بدون انتخاب، کد روی همهٔ پلن‌های این کاربرد اعمال می‌شود.'
          : 'کد فقط روی پلن‌های تیک‌خورده کار می‌کند؛ روی بقیه، کاربر پیام «مخصوص پلن ... است» می‌بیند.'}
      </p>
    </div>
  );
}

function PlanRow({
  plan,
  selected,
  onToggle,
}: {
  plan: DiscountTargetPlan;
  selected: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onToggle}
      data-testid="plan-scope-row"
      data-plan-key={plan.planKey ?? plan.id}
      className={`flex w-full items-center gap-2 rounded-xl border px-2.5 py-2 text-right transition-colors ${
        selected
          ? 'border-primary/40 bg-primary-2'
          : 'border-transparent bg-white hover:border-primary/30'
      }`}
    >
      <span
        className={`flex size-4 shrink-0 items-center justify-center rounded-md border ${
          selected
            ? 'border-primary bg-primary text-white'
            : 'border-gray-300 bg-white'
        }`}
      >
        {selected && <Check size={11} strokeWidth={3} />}
      </span>

      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-xs font-bold text-gray-800">
          {plan.name}
        </span>
        <span className="text-[10px] text-gray-400">
          {plan.planType === 'sms'
            ? `${toPersianDigits(plan.smsCount)} پیامک · ${toPersianDigits(plan.durationDays)} روز`
            : `${toPersianDigits(plan.durationDays)} روز`}
        </span>
      </span>

      <span className="shrink-0 text-[11px] font-black tabular-nums text-gray-700">
        {toPersianDigits(plan.price.toLocaleString('en-US'))}
        <span className="ms-0.5 text-[9px] font-medium text-gray-400">
          تومان
        </span>
      </span>
    </button>
  );
}
