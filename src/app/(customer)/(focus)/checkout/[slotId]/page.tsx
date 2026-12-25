import { Suspense } from 'react';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { eq } from 'drizzle-orm';
import { isUuid } from '@/lib/uuid';

import { Skeleton } from '@/components/ui/skeleton';
import { getDb } from '@/db';
import { customers } from '@/db/schema';
import { selectSlotDetail } from '@/app/(customer)/(tabs)/slots/[slotId]/queries';
import { getRequestNow } from '@/lib/request-time';
import { ensureCustomerPage } from '@/server/auth';
import { getMyCoupons } from '@/server/coupons/coupons';
import { getPaymentPauseLabel } from '@/server/maintenance';
import { getMyHold, previewCheckoutAmount } from '@/server/payments/checkout';

import { CheckoutView, HoldEnded } from './checkout-view';
import { selectMyReservationIdForSlot } from './queries';

export const metadata: Metadata = { title: '예약 확인' };

type Params = Promise<{ slotId: string }>;

// 예약 확인 (J10, C-401·C-402·C-404). 주소: /checkout/[slotId] (#121, 10/28 nnoinn 확인)
// 상세에서 '예약하기'로 10분 홀딩을 건 고객만 결제까지 간다. 내 홀딩이 아니거나 끝났으면 안내하고 상세로 보낸다.
// 이미 예약한 매물이면 그 예약 상세로 보낸다(#1012 37·40번).
// 금액·홀딩 만료 시각은 강규민 getMyHold(서버 계산)를 그대로 쓴다.
// 쿠폰이 있으면 서버가 정한 기본 쿠폰(할인이 가장 큰 쿠폰)을 골라 둔 금액으로 연다(C-407, 11/10 #300).
// 추가 요금 옵션(S-111 ②)은 고르지 않은 채로 연다. 고르면 화면이 금액과 쿠폰 목록을 서버에서 다시 받는다.
export default function CheckoutPage({ params }: { params: Params }) {
  return (
    <Suspense fallback={<CheckoutSkeleton />}>
      <CheckoutContent params={params} />
    </Suspense>
  );
}

async function CheckoutContent({ params }: { params: Params }) {
  const { slotId } = await params;
  if (!isUuid(slotId)) notFound();
  const { customerId } = await ensureCustomerPage(`/checkout/${slotId}`);

  const now = await getRequestNow();
  const [hold, slot, [customer], coupons, paymentPauseLabel] = await Promise.all([
    getMyHold(slotId),
    selectSlotDetail(getDb(), { slotId, customerId, now }),
    getDb()
      .select({ name: customers.name, phone: customers.phone })
      .from(customers)
      .where(eq(customers.id, customerId))
      .limit(1),
    getMyCoupons({ slotId }),
    // 서비스 점검 중 [결제하기] 자리에 보일 문구(A-117, #919)
    getPaymentPauseLabel(),
  ]);
  if (!hold.ok || !hold.data || !slot) {
    // 이미 예약한 매물이면(다른 탭에서 결제, 결제 뒤 뒤로 가기) 다시 예약하라고 하지 않고 그 예약으로 보낸다(#1012 37·40번)
    const reservationId = await selectMyReservationIdForSlot(getDb(), { slotId, customerId });
    return <HoldEnded slotId={slotId} reservationId={reservationId} />;
  }
  const myHold = hold.data;
  // 쿠폰을 읽지 못했거나 기본 쿠폰 금액을 받지 못하면 쿠폰 없이 연다(쿠폰 칸에서 다시 고를 수 있다)
  const couponList = coupons.ok ? coupons.data.coupons : [];
  const defaultCouponId = coupons.ok ? coupons.data.defaultCouponId : null;
  const preview = defaultCouponId
    ? await previewCheckoutAmount({ slotId, couponId: defaultCouponId })
    : null;
  const initialCoupon =
    preview?.ok && defaultCouponId
      ? { couponId: defaultCouponId, amount: preview.data }
      : {
          couponId: null,
          amount: {
            salePrice: myHold.salePrice,
            optionsAmount: myHold.optionsAmount,
            bookingAmount: myHold.bookingAmount,
            couponAmount: 0,
            amount: myHold.amount,
          },
        };

  // Next.js는 떠난 화면을 체크·입력 상태 그대로 남겨 둔다(Activity). 새 홀딩이면 새 화면으로 시작한다.
  // 같은 홀딩으로 돌아오면('결제 이어서 하기') 체크한 동의는 그대로 둔다
  return (
    <CheckoutView
      key={hold.data.holdExpiresAt}
      slot={slot}
      hold={myHold}
      bookerName={customer?.name ?? ''}
      phone={customer?.phone ?? null}
      coupons={couponList}
      initialCoupon={initialCoupon}
      paymentPauseLabel={paymentPauseLabel}
    />
  );
}

function CheckoutSkeleton() {
  return (
    <div className="flex flex-col gap-4 px-4 py-6">
      <Skeleton className="h-8 w-32" />
      <Skeleton className="h-24 w-full" />
      <Skeleton className="h-40 w-full" />
    </div>
  );
}
