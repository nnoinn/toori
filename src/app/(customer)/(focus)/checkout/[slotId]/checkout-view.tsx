'use client';

import { useId, useState, useTransition } from 'react';
import Link from 'next/link';
import { unstable_rethrow, useRouter } from 'next/navigation';
import PortOne, { type PaymentResponse } from '@portone/browser-sdk/v2';
import { Check, ChevronDown, Clock, MapPin } from 'lucide-react';

import { BackButton } from '@/components/ui/back-button';
import { Button, buttonVariants } from '@/components/ui/button';
import { Countdown } from '@/components/ui/countdown';
import { MenuName } from '@/components/ui/menu-name';
import { PhoneInput } from '@/components/ui/phone-input';
import { EmptyState } from '@/components/ui/state';
import { useLeavableTask } from '@/components/ui/use-leavable-task';
import { useRefresh } from '@/components/ui/use-refresh';
import {
  refundPolicyLines,
  refundPolicyNotes,
} from '@/app/(customer)/(tabs)/slots/[slotId]/detail-format';
import { formatDuration } from '@/lib/format';
import { COUPON_NOT_RETURNED_NOTE } from '@/app/(customer)/coupon-notes';
import { announceHoldChange } from '@/app/(customer)/hold-changed';
import { NO_RESTORE } from '@/app/(customer)/no-restore';
import { pausableButton } from '@/app/(customer)/pause-button';
import { extraOptionAmountText } from '@/app/(customer)/(tabs)/slots/[slotId]/extra-options';
import type { SlotDetail } from '@/app/(customer)/(tabs)/slots/[slotId]/types';
import type { ExtraOption } from '@/db/schema/shops';
import { formatWon } from '@/lib/format';
import { formatKst } from '@/lib/time';
import { CUSTOMER_HOME, loginPath } from '@/server/auth/paths';
import type { MyCoupon } from '@/server/coupons';
import { getMyCoupons } from '@/server/coupons/coupons';
import { previewCheckoutAmount, releaseHold, startPayment } from '@/server/payments/checkout';
import { PAYMENT_ERRORS } from '@/server/payments/errors';
import type { CheckoutAmount, MyHold } from '@/server/payments/types';
import { NO_SHOW_PENALTY_RATE, OWNER_FAULT_COUPON_AMOUNT, REFUND_BANDS } from '@/server/policy';

import {
  ALREADY_RESERVED_HINT,
  ALREADY_RESERVED_TITLE,
  BOOKER_INFO_REFUSAL_NOTE,
  BOOKER_NAME_NOTE,
  bookerInfoConsentLabel,
  bookerInfoRows,
  EXTRA_OPTIONS_CONSENT_NOTE,
  HOLD_ENDED_HINT,
  intermediaryNotice,
  PICKED_OPTIONS_NO_DISCOUNT,
  PICKED_OPTIONS_TITLE,
  refundConsentLabel,
} from './checkout-texts';
import { CouponPicker } from './coupon-picker';
import { couponResetText } from './coupon-texts';
import { ExtraOptionPicker } from './extra-option-picker';
import { pickedOptions } from './option-pick';
import { paymentResultPath, toPortOneRequest } from './payment-window';
import { RefundPolicyTitle } from './refund-policy-title';
import { type PhoneAutoSave, usePhoneAutoSave } from './use-phone-auto-save';
import { maintenanceMessageOf } from '@/lib/maintenance-message';

const START_FAILED_MESSAGE = '결제를 시작하지 못했어요. 잠시 후 다시 시도해 주세요';
// 포트원 결제창 스크립트를 못 받았거나 결제창이 요청값을 거절했을 때. 홀딩은 그대로라 다시 누를 수 있다(누를 때마다 새 결제 번호)
const PAYMENT_WINDOW_FAILED_MESSAGE = '결제창을 열지 못했어요. 잠시 후 다시 시도해 주세요';
const PRICE_FAILED_MESSAGE = '금액을 다시 계산하지 못했어요. 잠시 후 다시 골라 주세요';

type CheckoutViewProps = {
  slot: SlotDetail;
  /** 내 홀딩, 옵션·쿠폰을 고르기 전 금액, 고를 수 있는 매물 옵션(extraOptions, 원장님이 적은 순서) */
  hold: MyHold;
  /** 예약자 이름(#375). 예약한 샵에 알리는 이름이고 내 정보에서 고친다 */
  bookerName: string;
  /** 저장된 연락처. 없으면 이 화면에서 받는다(C-401) */
  phone: string | null;
  /** 이 매물에 쓸 수 있는 쿠폰(할인 큰 순, 못 쓰는 쿠폰은 뒤에). 없으면 쿠폰 칸을 그리지 않는다(C-407) */
  coupons: MyCoupon[];
  /** 처음 골라 둘 쿠폰(서버가 정한 기본 쿠폰, 없으면 null)과 그 금액(previewCheckoutAmount) */
  initialCoupon: { couponId: string | null; amount: CheckoutAmount };
  /** 서비스 점검 중 [결제하기] 자리에 보일 문구(A-117, #919, getPaymentPauseLabel). 막지 않으면 null */
  paymentPauseLabel: string | null;
};

const isCouponFailure = (code: string) => code.startsWith('COUPON_');

/** 지금 보이는 결제 금액(서버 계산)과 그 금액을 받은 옵션 선택. 둘은 늘 같이 바뀐다 */
type Priced = { amount: CheckoutAmount; optionIds: string[] };

/**
 * 예약 확인 (J10, C-401·C-402·C-404).
 * 매물 요약, 추가 요금 옵션 고르기(S-111 ②, 매물에 옵션이 있을 때만), 쿠폰 고르기(C-407, 기본 쿠폰을 골라 둔 채로),
 * 결제 금액(서버 계산), 예약자 이름(#375)·연락처, 전체 환불 규정, 결제 버튼 바로 위 필수 동의 2개(동의 문구 3장).
 * 오른쪽 위 10분 타이머는 서버가 준 홀딩 만료 시각 기준이고, 끝나면 결제할 수 없다고 안내한다.
 * '취소'는 홀딩을 바로 푼다. 뒤로가기로 나가면 홀딩은 남아서 상세의 '결제 이어서 하기'로 돌아올 수 있다(D12).
 * 서비스 점검 중에는 [결제하기]를 누를 수 없고 그 자리에 점검 문구를 보여 준다. '취소'(홀딩 그만두기)는 막지 않는다(A-117, #919)
 */
export function CheckoutView({
  slot,
  hold,
  bookerName,
  phone: savedPhone,
  coupons: initialCoupons,
  initialCoupon,
  paymentPauseLabel,
}: CheckoutViewProps) {
  const router = useRouter();
  const refresh = useRefresh();
  const [expired, setExpired] = useState(false);
  const phone = usePhoneAutoSave(savedPhone);
  const [refundAgreed, setRefundAgreed] = useState(false);
  const [bookerAgreed, setBookerAgreed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [paying, startPaying] = useTransition();
  const {
    pending: cancelling,
    run: runCancel,
    move: moveAfterCancel,
  } = useLeavableTask({ keepWaiting: true, afterLeaving: announceHoldChange });
  const [coupons, setCoupons] = useState(initialCoupons);
  const [couponId, setCouponId] = useState(initialCoupon.couponId);
  const [couponMessage, setCouponMessage] = useState<string | null>(null);
  // 옵션 고르기 칸의 지금 선택(S-111 ②). 금액을 받는 동안에는 칸을 잠가서, 받은 뒤에는 priced.optionIds와 같다
  const [optionIds, setOptionIds] = useState<string[]>([]);
  const [optionMessage, setOptionMessage] = useState<string | null>(null);
  const [priced, setPriced] = useState<Priced>({ amount: initialCoupon.amount, optionIds: [] });
  // 떠났다 돌아와도 고른 쿠폰·옵션과 금액이 어긋나지 않게, 답을 끝까지 기다리고 그동안 결제 버튼을 잠근다
  const { pending: pricing, run: runPricing } = useLeavableTask({ keepWaiting: true });
  const { shop, menu } = slot;
  const { amount } = priced;
  const detailPath = `/slots/${slot.slotId}`;
  const refundNotes = refundPolicyNotes(OWNER_FAULT_COUPON_AMOUNT);
  const hasOptions = hold.extraOptions.length > 0;
  const payButton = pausableButton(`${formatWon(amount.amount)} 결제하기`, paymentPauseLabel);
  // 주문은 저장된 연락처를 읽어서, 칸의 번호가 저장된 번호와 같고 저장이 끝났을 때만 결제한다(#183)
  const canPay =
    refundAgreed &&
    bookerAgreed &&
    phone.ready &&
    !expired &&
    !paying &&
    !pricing &&
    !payButton.paused;
  // 쿠폰·옵션을 고르기 전 금액(getMyHold). 금액을 다시 받지 못했을 때 여기로 돌아간다
  const unpriced: Priced = {
    amount: {
      salePrice: hold.salePrice,
      optionsAmount: hold.optionsAmount,
      bookingAmount: hold.bookingAmount,
      couponAmount: 0,
      amount: hold.amount,
    },
    optionIds: [],
  };

  /**
   * 이 매물에 내 홀딩이 없다(NOT_HOLDER): 그 사이 이 매물을 예약했거나(다른 탭에서 결제, 결제 뒤 [뒤로] 와서 Next.js가 이 화면을
   * 그대로 되살림) 홀딩이 풀렸다. 시간이 지났다고 하지 않고 서버 화면을 다시 그려, 예약했으면 그 예약 상세로 보낸다(#1012 37·40번)
   */
  function showEnded() {
    void refresh();
  }

  /** 지금 금액과 옵션 고르기 칸을 함께 바꾼다 */
  function applyPriced(next: Priced) {
    setPriced(next);
    setOptionIds(next.optionIds);
  }

  /**
   * 쿠폰 실패(COUPON_*)면 쿠폰 목록을 다시 불러오고 '쓰지 않음'으로 돌린다(#300). 고른 옵션은 그대로 둔다.
   * 금액을 받지 못하면 쿠폰·옵션을 고르기 전 금액으로 돌린다
   */
  async function resetCoupons(message: string, keepOptionIds: string[]) {
    setCouponId(null);
    const [list, price] = await Promise.all([
      getMyCoupons({ slotId: slot.slotId, optionIds: keepOptionIds }),
      previewCheckoutAmount({ slotId: slot.slotId, couponId: null, optionIds: keepOptionIds }),
    ]);
    if (list.ok) setCoupons(list.data.coupons);
    applyPriced(price.ok ? { amount: price.data, optionIds: keepOptionIds } : unpriced);
    setCouponMessage(couponResetText(message));
  }

  /**
   * 옵션 실패(INVALID_OPTIONS, #659): 매물 옵션이 바뀌었을 수 있다. 고른 옵션을 비우고 화면을 다시 읽어(getMyHold)
   * 지금 옵션을 보여 준다. 쿠폰은 그대로 두되, 옵션 없이 쓸 수 없으면 '쓰지 않음'으로 돌린다
   */
  async function resetOptions(message: string, keepCouponId: string | null) {
    void refresh();
    const [list, price] = await Promise.all([
      getMyCoupons({ slotId: slot.slotId }),
      previewCheckoutAmount({ slotId: slot.slotId, couponId: keepCouponId }),
    ]);
    if (list.ok) setCoupons(list.data.coupons);
    if (!price.ok) setCouponId(null);
    applyPriced(price.ok ? { amount: price.data, optionIds: [] } : unpriced);
    setOptionMessage(message);
  }

  /**
   * 쿠폰이나 옵션을 바꿀 때마다 서버에서 금액을 다시 받는다. 화면은 계산하지 않는다.
   * 받는 동안 두 고르기 칸을 잠가서(pricing) 받은 금액은 늘 마지막 선택의 것이다. 실패하면 고르기 전으로 돌린다.
   * 옵션을 바꾸면 쿠폰 목록도 다시 받는다(쿠폰을 쓸 수 있는지는 옵션까지 더한 예약 금액으로 본다)
   */
  function reprice(
    next: { couponId: string | null; optionIds: string[] },
    from: 'coupon' | 'options',
  ) {
    const prev = { couponId, optionIds };
    const showMessage = from === 'coupon' ? setCouponMessage : setOptionMessage;
    setCouponId(next.couponId);
    setOptionIds(next.optionIds);
    setCouponMessage(null);
    setOptionMessage(null);
    setError(null);
    runPricing(async () => {
      try {
        const [result, list] = await Promise.all([
          previewCheckoutAmount({ slotId: slot.slotId, ...next }),
          from === 'options'
            ? getMyCoupons({ slotId: slot.slotId, optionIds: next.optionIds })
            : null,
        ]);
        if (result.ok) {
          setPriced({ amount: result.data, optionIds: next.optionIds });
          if (list?.ok) setCoupons(list.data.coupons);
          return;
        }
        const { code, message } = result.error;
        if (code === 'HOLD_EXPIRED') {
          setExpired(true);
          return;
        }
        if (code === 'NOT_HOLDER') {
          showEnded();
          return;
        }
        if (code === 'INVALID_OPTIONS') {
          await resetOptions(message, next.couponId);
          return;
        }
        if (isCouponFailure(code)) {
          await resetCoupons(message, next.optionIds);
          return;
        }
        setCouponId(prev.couponId);
        setOptionIds(prev.optionIds);
        showMessage(message);
      } catch (caught) {
        unstable_rethrow(caught);
        setCouponId(prev.couponId);
        setOptionIds(prev.optionIds);
        showMessage(maintenanceMessageOf(caught) ?? PRICE_FAILED_MESSAGE);
      }
    });
  }

  function selectCoupon(next: string | null) {
    reprice({ couponId: next, optionIds }, 'coupon');
  }

  function selectOptions(next: string[]) {
    reprice({ couponId, optionIds: next }, 'options');
  }

  function pay() {
    setError(null);
    // 결제는 답을 기다리는 동안 화면을 붙잡아 둔다. 결제창이 떠 있는 사이 화면이 바뀌면 안 된다(server-call-guard.test.ts 표)
    startPaying(async () => {
      try {
        const result = await startPayment({
          slotId: slot.slotId,
          refundPolicyAgreed: true,
          bookerInfoAgreed: true,
          couponId,
          // 지금 보이는 금액을 받은 옵션(금액을 받는 동안에는 결제 버튼이 잠긴다)
          optionIds: priced.optionIds,
        });
        if (result.ok) {
          // 토스페이먼츠 결제창(C-403). 폰은 결제 페이지로 이동했다가 포트원이 결과 화면(redirectUrl)으로 보내서 여기 오지 않는다.
          // PC는 화면 위 결제창이 닫히면 결과를 받아 같은 결과 화면으로 간다. 결과 확인은 그 화면이 서버로 한다
          const { redirectUrl, paymentId } = result.data;
          let response: PaymentResponse | undefined;
          try {
            response = await PortOne.requestPayment(toPortOneRequest(result.data));
          } catch {
            setError(PAYMENT_WINDOW_FAILED_MESSAGE);
            return;
          }
          if (response) {
            router.push(
              paymentResultPath(redirectUrl, {
                paymentId,
                code: response.code,
                message: response.message,
              }),
            );
          }
          return;
        }
        switch (result.error.code) {
          case 'UNAUTHENTICATED':
          case 'WRONG_MODE':
            router.push(loginPath('customer', `/checkout/${slot.slotId}`));
            return;
          case 'HOLD_EXPIRED':
            setExpired(true);
            return;
          case 'NOT_HOLDER':
            showEnded();
            return;
          case 'PHONE_REQUIRED':
            phone.markMissing();
            break;
          case 'INVALID_OPTIONS':
            // 그 사이 매물 옵션이 바뀌었으면 고른 옵션을 비우고 지금 옵션과 바뀐 금액을 보고 다시 누르게 한다
            await resetOptions(result.error.message, couponId);
            setError(result.error.message);
            return;
        }
        // 그 사이 쿠폰을 못 쓰게 됐으면(기한 지남 등) '쓰지 않음'으로 돌리고 바뀐 금액을 보고 다시 누르게 한다
        if (isCouponFailure(result.error.code)) {
          await resetCoupons(result.error.message, priced.optionIds);
          setError(couponResetText(result.error.message));
          return;
        }
        setError(result.error.message);
      } catch (caught) {
        unstable_rethrow(caught);
        setError(maintenanceMessageOf(caught) ?? START_FAILED_MESSAGE);
      }
    });
  }

  function cancel() {
    setError(null);
    runCancel(async (signal) => {
      try {
        const result = await releaseHold(slot.slotId);
        // 서버가 풀지 못했다고 답하면(로그인을 확인하지 못함 등) 홀딩은 그대로라서 이 화면에 남아 그 안내를 보여 준다(손-5)
        if (!result.ok) {
          setError(result.error.message);
          return;
        }
        // 답을 기다리다 떠났으면, 풀리기 전에 연 매물 상세에는 아직 내가 결제 중인 것으로 나온다
        if (signal.aborted) void refresh();
      } catch (caught) {
        unstable_rethrow(caught);
        // 답을 받지 못했으면 풀렸는지 모른다. 못 풀었어도 10분이 지나면 저절로 풀리니 상세로는 보낸다
      }
      if (!signal.aborted) moveAfterCancel(() => router.replace(detailPath));
    });
  }

  return (
    <section className="flex flex-1 flex-col gap-6 px-4 pt-2 pb-8">
      <div className="flex items-center justify-between">
        <BackButton fallbackHref={CUSTOMER_HOME} className="-ml-2 max-md:size-10" />
        <div
          className="flex items-center gap-1.5 rounded-full bg-muted px-3 py-1 text-sm font-semibold tabular-nums"
          aria-label="결제 가능 남은 시간"
        >
          <Clock className="size-4 text-muted-foreground" aria-hidden />
          <Countdown
            targetAt={hold.holdExpiresAt}
            serverNow={hold.serverNow}
            variant="clock"
            onExpire={() => setExpired(true)}
          />
        </div>
      </div>

      <h1 className="text-2xl font-bold">예약 확인</h1>

      <div className="flex flex-col gap-1 rounded-xl border p-4">
        <p className="text-sm text-muted-foreground">{shop.name}</p>
        {/* 디자이너 이름(S-110)은 매물 상세처럼 메뉴 이름 옆에 적은 그대로(12/6 nnoinn). 적었을 때만 보인다.
            시간대에서 고른 매물이면 고른 서비스의 디자이너다(홀딩할 때 매물에 옮겨 적는다) */}
        <h2 className="text-lg font-semibold">
          <MenuName name={menu.name} designerName={menu.designerName} wrap />
        </h2>
        <p className="text-sm">
          {formatKst(new Date(slot.startAt))} · {formatDuration(menu.durationMinutes)}
        </p>
        <p className="flex items-start gap-1.5 text-sm text-muted-foreground">
          <MapPin className="mt-0.5 size-4 shrink-0" aria-hidden />
          {/* min-w-0: 띄어쓰기 없는 긴 주소도 칸 안에서 줄이 바뀌게 한다(#1012 가22) */}
          <span className="min-w-0">
            {shop.roadAddress}
            {shop.addressDetail ? ` ${shop.addressDetail}` : ''}
          </span>
        </p>
      </div>

      {hasOptions ? (
        <section className="flex flex-col gap-2" aria-label="추가 요금 옵션 고르기">
          <ExtraOptionPicker
            options={hold.extraOptions}
            selectedIds={optionIds}
            disabled={pricing || paying || expired}
            onChange={selectOptions}
          />
          {optionMessage ? (
            <p role="alert" className="text-sm text-destructive">
              {optionMessage}
            </p>
          ) : null}
        </section>
      ) : null}

      <CouponPicker
        coupons={coupons}
        selectedId={couponId}
        disabled={pricing || paying || expired}
        message={couponMessage}
        onSelect={selectCoupon}
      />

      <dl
        className="flex flex-col gap-2 text-sm"
        aria-label="결제 금액"
        aria-busy={pricing || undefined}
      >
        <div className="flex justify-between">
          <dt className="text-muted-foreground">판매가 ({slot.discountRate}% 할인)</dt>
          <dd>{formatWon(amount.salePrice)}</dd>
        </div>
        <PickedOptionLines options={pickedOptions(hold.extraOptions, priced.optionIds)} />
        {amount.couponAmount > 0 ? (
          <div className="flex justify-between">
            <dt className="text-muted-foreground">쿠폰</dt>
            <dd>−{formatWon(amount.couponAmount)}</dd>
          </div>
        ) : null}
        <div className="flex justify-between border-t pt-2 text-base font-bold">
          <dt>결제 금액</dt>
          <dd>{formatWon(amount.amount)}</dd>
        </div>
      </dl>

      {/* 매물에 옵션이 있으면 고르지 않았어도 안내한다(동의 문구 3장). 첫 번째 체크박스 문구도 바뀐다 */}
      {hasOptions ? (
        <p className="-mt-3 text-xs text-muted-foreground">{EXTRA_OPTIONS_CONSENT_NOTE}</p>
      ) : null}

      <BookerName name={bookerName} />

      <PhoneField phone={phone} />

      <section
        className="flex flex-col gap-2 rounded-xl bg-muted p-4 text-sm"
        aria-label="환불 규정"
      >
        <RefundPolicyTitle startAt={slot.startAt} serverNow={hold.serverNow} />
        {refundNotes.before.map((line) => (
          <p key={line}>{line}</p>
        ))}
        <ul className="flex flex-col gap-0.5 pl-1">
          {refundPolicyLines(REFUND_BANDS, NO_SHOW_PENALTY_RATE).map((line) => (
            <li key={line}>- {line}</li>
          ))}
        </ul>
        <p>{refundNotes.after}</p>
        {/* 쿠폰이 골라진 채로 열릴 수 있어서, 쿠폰이 있으면 결제 동의 쪽에도 늘 보여준다(동의 문구 3장, 11/10 #300) */}
        {coupons.length > 0 ? <p>{COUPON_NOT_RETURNED_NOTE}</p> : null}
      </section>

      {expired ? (
        <div role="alert" className="flex flex-col gap-3 rounded-xl border border-destructive p-4">
          <p className="text-sm text-destructive">{PAYMENT_ERRORS.HOLD_EXPIRED}</p>
          <Link
            href={detailPath}
            className={buttonVariants({ variant: 'outline', className: 'max-md:h-10' })}
          >
            매물 다시 보기
          </Link>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          <label className="flex items-start gap-3 text-sm max-md:min-h-10">
            <input
              type="checkbox"
              className="mt-0.5 size-5 shrink-0 accent-primary"
              autoComplete={NO_RESTORE}
              checked={refundAgreed}
              onChange={(e) => setRefundAgreed(e.target.checked)}
            />
            {refundConsentLabel(hasOptions)}
          </label>
          <BookerInfoConsent
            shopName={shop.name}
            checked={bookerAgreed}
            onChange={setBookerAgreed}
          />
          <p className="text-xs text-muted-foreground">{intermediaryNotice(shop.name)}</p>
          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : null}
          <Button
            type="button"
            size="lg"
            className="h-12 text-base"
            disabled={!canPay}
            onClick={pay}
          >
            {paying ? '결제 준비 중…' : payButton.label}
          </Button>
          {!phone.ready ? (
            <p className="text-center text-xs text-muted-foreground">
              휴대폰 번호가 저장되면 결제할 수 있어요.
            </p>
          ) : null}
          <Button
            type="button"
            variant="ghost"
            className="max-md:h-10"
            disabled={cancelling || paying}
            onClick={cancel}
          >
            {cancelling ? '취소하는 중…' : '취소'}
          </Button>
        </div>
      )}
    </section>
  );
}

/**
 * 결제 금액 안의 고른 옵션 줄(동의 문구 3장 "고른 옵션(할인 없이 정가로 함께 결제해요)"). 안 골랐으면 그리지 않는다.
 * 줄 금액은 매물 옵션 값이고 결제 금액은 서버가 더한 값이다. 홀딩 중에는 원장님이 매물을 고칠 수 없어서 둘이 맞는다
 */
function PickedOptionLines({ options }: { options: ExtraOption[] }) {
  if (options.length === 0) return null;
  return (
    <div className="flex flex-col gap-1">
      <dt className="flex flex-wrap items-baseline gap-x-1.5 text-muted-foreground">
        {PICKED_OPTIONS_TITLE}
        <span className="text-xs">{PICKED_OPTIONS_NO_DISCOUNT}</span>
      </dt>
      {options.map((option) => (
        <dd key={option.id} className="flex justify-between gap-3 pl-3">
          <span className="min-w-0 break-words">{option.name}</span>
          <span className="shrink-0 tabular-nums">{extraOptionAmountText(option.amount)}</span>
        </dd>
      ))}
    </div>
  );
}

/** 예약자 이름(#375). 예약한 샵에 이 이름과 연락처를 알린다. 이 화면에서는 보기만 하고 내 정보에서 고친다 */
function BookerName({ name }: { name: string }) {
  return (
    <section className="flex flex-col gap-1.5" aria-label="예약자 이름">
      <h2 className="text-sm font-semibold">예약자 이름</h2>
      <p className="text-base break-words">{name}</p>
      <p className="text-xs text-muted-foreground">{BOOKER_NAME_NOTE}</p>
    </section>
  );
}

/**
 * 연락처(C-401, #183). 저장된 번호가 미리 채워져 있고 그 칸을 바로 고친다. 번호를 끝까지 치면 저장된다(usePhoneAutoSave).
 * 내 정보(J9)와 같은 규칙으로 저장한다
 */
function PhoneField({ phone }: { phone: PhoneAutoSave }) {
  const helpId = useId();
  return (
    <section className="flex flex-col gap-1.5" aria-label="연락처">
      <h2 className="text-sm font-semibold">연락처</h2>
      <PhoneInput
        // 공통 Input은 h-9·text-sm이다. 내 정보 화면과 같게 조금 크게 쓴다
        className="h-11 text-base"
        value={phone.value}
        aria-label="휴대폰 번호"
        aria-describedby={helpId}
        aria-invalid={phone.invalid || undefined}
        onValueChange={phone.change}
        onBlur={phone.blur}
      />
      {phone.error ? (
        <p id={helpId} role="alert" className="text-sm text-destructive">
          {phone.error}
        </p>
      ) : (
        <p id={helpId} aria-live="polite" className="flex items-center gap-1 text-xs">
          {phone.saving ? (
            <span className="text-muted-foreground">저장하는 중…</span>
          ) : phone.justSaved ? (
            <span className="flex items-center gap-1 text-primary">
              <Check className="size-3.5" aria-hidden />
              저장했어요
            </span>
          ) : (
            <span className="text-muted-foreground">예약 확인과 노쇼 연락에만 써요.</span>
          )}
        </p>
      )}
    </section>
  );
}

/** (필수) 예약자 정보 제공 동의 + "보기"(동의 문구 3-1) */
function BookerInfoConsent({
  shopName,
  checked,
  onChange,
}: {
  shopName: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-start gap-3 text-sm">
        {/* min-w-0: 띄어쓰기 없는 긴 샵 이름이 들어도 이 줄이 넓어져 [보기]를 화면 밖으로 밀지 않게 한다(#1012 가22) */}
        <label className="flex min-w-0 flex-1 items-start gap-3">
          <input
            type="checkbox"
            className="mt-0.5 size-5 shrink-0 accent-primary"
            autoComplete={NO_RESTORE}
            checked={checked}
            onChange={(e) => onChange(e.target.checked)}
          />
          <span className="min-w-0">{bookerInfoConsentLabel(shopName)}</span>
        </label>
        <button
          type="button"
          className="flex shrink-0 items-center text-xs text-muted-foreground max-md:-mr-2 max-md:min-h-10 max-md:px-2"
          aria-expanded={open}
          onClick={() => setOpen((prev) => !prev)}
        >
          보기
          <ChevronDown className={open ? 'size-4 rotate-180' : 'size-4'} aria-hidden />
        </button>
      </div>
      {open ? (
        <div className="ml-8 flex flex-col gap-2 rounded-lg border p-3 text-xs">
          {/* minmax(0,1fr): 띄어쓰기 없는 긴 샵 이름이 들어도 표가 칸보다 넓어지지 않고 줄이 바뀌게 한다(#1012) */}
          <dl className="grid grid-cols-[6rem_minmax(0,1fr)] gap-x-2 gap-y-1">
            {bookerInfoRows(shopName).map((row) => (
              <div key={row.label} className="contents">
                <dt className="text-muted-foreground">{row.label}</dt>
                <dd>{row.value}</dd>
              </div>
            ))}
          </dl>
          <p className="text-muted-foreground">{BOOKER_INFO_REFUSAL_NOTE}</p>
        </div>
      ) : null}
    </div>
  );
}

/**
 * 내 홀딩이 아니거나 끝났을 때(만료, 취소, 다른 사람이 결제함).
 * 이 매물을 내가 이미 예약했으면(reservationId) 다시 예약하라고 하지 않고 그 예약 상세로 보낸다(#1012 37·40번)
 */
export function HoldEnded({
  slotId,
  reservationId = null,
}: {
  slotId: string;
  /** 이 매물의 내 예약(selectMyReservationIdForSlot). 없으면 null */
  reservationId?: string | null;
}) {
  return (
    <section className="flex flex-1 flex-col gap-4 px-4 pt-2 pb-8">
      {/* 결제 화면과 같은 화면 제목(화면 읽기 프로그램용) */}
      <h1 className="sr-only">예약 확인</h1>
      <BackButton fallbackHref={CUSTOMER_HOME} className="-ml-2 self-start max-md:size-10" />
      {reservationId ? (
        <EmptyState
          title={ALREADY_RESERVED_TITLE}
          description={ALREADY_RESERVED_HINT}
          action={
            <Link
              href={`/reservations/${reservationId}`}
              className={buttonVariants({ variant: 'outline', className: 'max-md:h-10' })}
            >
              예약 상세 보기
            </Link>
          }
        />
      ) : (
        <EmptyState
          title="결제할 수 있는 상태가 아니에요"
          description={HOLD_ENDED_HINT}
          action={
            <Link
              href={`/slots/${slotId}`}
              className={buttonVariants({ variant: 'outline', className: 'max-md:h-10' })}
            >
              매물 다시 보기
            </Link>
          }
        />
      )}
    </section>
  );
}
