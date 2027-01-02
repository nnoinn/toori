// 이벤트별 알림 (연결 #12, #131). 서버에서만 부른다. 문구와 눌렀을 때 열 주소는 #131 표와 같다.
// 매물·예약 알림은 그 매물의 디자이너·원장님·매니저에게(notifyShop, S-415 연결 35), 정산·심사·게시 멈춤·계정 알림은 원장님에게만(notify) 보낸다.
// 응답을 보낸 뒤 보내서 결제·취소를 늦추지 않고, 실패해도 결제·취소 결과는 그대로다.
// 예약 확정·취소 알림은 보내기 전에 서버가 멈춰도 예약 작업이 찾아서 보낸다(missed-booking-alerts.ts, #1023 서-13). 그래서 send…(기다릴 수 있음)와 notify…(응답 뒤)로 나눴다.

import 'server-only';

import { eq, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { after } from 'next/server';

import { formatReservationCode } from '@/components/ui/reservation-code';
import type { getDb } from '@/db';
import {
  customers,
  designers,
  inquiries,
  orders,
  owners,
  reservations,
  settlementHolds,
  shopMembers,
  shops,
  slots,
  slotWindows,
} from '@/db/schema';
import { formatEndTime, formatKst } from '@/lib/time';
import { hasDispute } from '@/server/disputes/conditions';
import {
  type AdminNoticeCode,
  adminNoticeText,
  type AdminNoticeUse,
  type FeeGradeEndCode,
  toAdminNoticeCode,
} from '@/server/policy/admin-notice';
import { OWNER_FAULT_COUPON_AMOUNT, OWNER_FAULT_PENALTY_AMOUNT } from '@/server/policy/owner-fault';
import { OPTION_REFUND_ANSWER_HOURS } from '@/server/policy/refund';
import { bookingCutoff } from '@/server/policy/slot-time';
import { INQUIRY_CATEGORY_LABELS } from '@/server/inquiries/rules';
import { DOC_REISSUE_MESSAGES } from '@/server/shops/business-doc-messages';
import { readReleasedKeptSlots } from '@/server/slot-windows/store';

import {
  BOOKING_EVENTS,
  bookingAlertKey,
  SHOP_CANCEL_EVENTS,
  type ShopCancelRole,
} from './booking-alert-keys';
import { isChangedToOwnerFault } from './dispute-cancel-store';
import {
  FEE_GRADE_NOTICE_URL,
  type FeeGradeChange,
  gradeChangeText,
} from './fee-grade-notice-rules';
import { notify } from './notify';
import { notifyShop } from './notify-shop';
import { readShopCanceller } from './shop-cancel-store';
import { readWindowDesignerIds } from './shop-recipients';

type Db = ReturnType<typeof getDb>;

function sendAfterResponse(event: string, send: () => Promise<void>) {
  after(async () => {
    try {
      await send();
    } catch (error) {
      console.error('[notify] 알림 실패:', event, error instanceof Error ? error.name : 'unknown');
    }
  });
}

/** 매물 하나의 알림을 받을 곳: 그 샵과 디자이너('정하지 않음'이면 원장님·매니저만, 연결 35) */
const slotTarget = (slot: { shopId: string; designerId: string | null }) => ({
  shopId: slot.shopId,
  designerIds: slot.designerId ? [slot.designerId] : [],
});

/** 예약 하나의 알림에 쓰는 값. 고객 이름·전화번호는 읽지 않는다 */
async function readReservationAlert(db: Db, reservationId: string) {
  const [row] = await db
    .select({
      customerUserId: customers.userId,
      shopId: slots.shopId,
      designerId: slots.designerId,
      code: reservations.code,
      shopName: shops.name,
      menuName: slots.menuName,
      startAt: slots.startAt,
      slotId: slots.id,
      // 시간대 안 칸인데 그 시간대를 원장님이 마감했다: 마감 전에 결제를 시작한 손님이다(#308 ③-2)
      windowClosed: sql<boolean>`coalesce(${slotWindows.status} = 'closed', false)`,
      // 이의제기는 한 예약에 한 번이라, 이미 접수했으면 다시 하라고 안내하지 않는다(S-111 ③ 거절 알림)
      disputed: sql<boolean>`${hasDispute(reservations.id)}`,
    })
    .from(reservations)
    .innerJoin(customers, eq(customers.id, reservations.customerId))
    .innerJoin(slots, eq(slots.id, reservations.slotId))
    .innerJoin(shops, eq(shops.id, slots.shopId))
    .leftJoin(slotWindows, eq(slotWindows.id, slots.windowId))
    .where(eq(reservations.id, reservationId));
  return row ?? null;
}
type ReservationAlert = NonNullable<Awaited<ReturnType<typeof readReservationAlert>>>;

/** 시간대를 마감할 때 결제 중이라 남긴 칸이 결제를 마쳤을 때 원장님 새 예약 알림에 더하는 말(#308 ③-2, 11/13 nnoinn) */
export const KEPT_SLOT_RESERVED_NOTE = '마감 전에 결제를 시작한 손님이에요';

/** 결제가 확정됐을 때 고객과 원장님에게(C-602, S-404). 결제 확인·웹훅·정리 작업이 같은 예약으로 불러도 한 번만 간다 */
export async function sendReservationConfirmed(db: Db, reservationId: string): Promise<void> {
  const event = BOOKING_EVENTS.confirmed;
  const alert = await readReservationAlert(db, reservationId);
  if (!alert) return;
  const when = formatKst(alert.startAt);
  await Promise.all([
    notify(db, {
      userId: alert.customerUserId,
      accountType: 'customer',
      event,
      dedupeKey: bookingAlertKey(event, 'customer', reservationId),
      title: '예약이 확정됐어요',
      body: `${alert.shopName} · ${when}`,
      url: `/reservations/${reservationId}`,
    }),
    notifyShop(db, slotTarget(alert), {
      event,
      dedupeKey: bookingAlertKey(event, 'owner', reservationId),
      title: '새 예약이 들어왔어요',
      body: alert.windowClosed
        ? `${alert.menuName} · ${when} · ${KEPT_SLOT_RESERVED_NOTE}`
        : `${alert.menuName} · ${when}`,
      url: `/owner/reservations/${reservationId}`,
    }),
  ]);
}

/** 결제를 확정한 서버 함수가 부른다. 응답을 보낸 뒤 확정 알림을 보낸다 */
export function notifyReservationConfirmed(db: Db, reservationId: string) {
  sendAfterResponse(BOOKING_EVENTS.confirmed, () => sendReservationConfirmed(db, reservationId));
}

/**
 * 원장님이 시간대를 마감할 때 손님이 결제 중이라 남긴 칸이 결제 없이 끝나서 닫혔을 때 원장님에게(#308 ③-2, 11/13 nnoinn).
 * 닫힌 칸 id를 받아 그런 칸만 골라 보낸다(readReleasedKeptSlots). 손님이 [취소]했을 때와 결제 정리 작업이 부른다. 같은 칸은 한 번만 간다
 */
export function notifyKeptWindowSlotsReleased(db: Db, slotIds: readonly string[]) {
  if (slotIds.length === 0) return;
  const event = 'window.kept_slot_released';
  sendAfterResponse(event, async () => {
    const released = await readReleasedKeptSlots(db, slotIds);
    await Promise.all(
      released.map((slot) =>
        notifyShop(db, slotTarget(slot), {
          event,
          dedupeKey: `${event}:owner:${slot.slotId}`,
          title: '마감한 시간대의 남은 칸도 닫았어요',
          body: `결제가 끝나지 않아 ${formatKst(slot.startAt)}~${formatEndTime(slot.startAt, slot.endAt)}(${slot.menuName})도 닫았어요`,
          url: '/owner',
        }),
      ),
    );
  });
}

/** 누가 취소했나. customer: 앱에서 고객이 직접(포트원이 늦게 처리한 것 포함), admin: 앱을 거치지 않은 운영자 취소(#248) */
export type CancelledBy = 'customer' | 'admin';

/**
 * 예약 취소가 끝났을 때(S-400, S-408). 여러 번 불러도 예약마다 한 번만 간다.
 * - 원장님: 시작까지 20분 넘게 남았으면 같은 조건의 매물 재등록 화면(연결 #14, #132)으로, 20분 이하로 남았거나 시작이 지났으면
 *   재등록할 수 없어서 "예약이 취소됐어요"만 보내고 예약 상세로 간다(재등록 화면과 같은 기준 bookingCutoff, #293·#931)
 * - 고객: 운영자 취소일 때만. 같은 결제가 두 번 됐거나 앱 취소가 실패해서 운영자가 정리하면 고객이 모를 수 있다(11/10 nnoinn #293).
 *   고객이 직접 한 취소는 화면에서 결과를 봤으므로 보내지 않는다
 */
export async function sendReservationCancelled(
  db: Db,
  reservationId: string,
  { by, now }: { by: CancelledBy; now: Date },
): Promise<void> {
  const event = BOOKING_EVENTS.cancelled;
  const alert = await readReservationAlert(db, reservationId);
  if (!alert) return;
  const canRelist = alert.startAt.getTime() > bookingCutoff(now).getTime();
  const ownerAlert = canRelist
    ? {
        title: '예약 건이 취소되었습니다',
        body: '동일한 매물을 재등록하시겠습니까?',
        url: `/owner/slots/${alert.slotId}/relist`,
      }
    : {
        title: '예약이 취소됐어요',
        body: `${alert.menuName} · ${formatKst(alert.startAt)}`,
        url: `/owner/reservations/${reservationId}`,
      };
  await Promise.all([
    notifyShop(db, slotTarget(alert), {
      event,
      dedupeKey: bookingAlertKey(event, 'owner', reservationId),
      ...ownerAlert,
    }),
    by === 'admin'
      ? notify(db, {
          userId: alert.customerUserId,
          accountType: 'customer',
          event,
          dedupeKey: bookingAlertKey(event, 'customer', reservationId),
          title: '예약이 취소됐어요',
          body: '환불 내용은 예약 상세에서 확인해 주세요',
          url: `/reservations/${reservationId}`,
        })
      : null,
  ]);
}

/** 취소를 끝낸 서버 함수가 부른다. 응답을 보낸 뒤 취소 알림을 보낸다 */
export function notifyReservationCancelled(
  db: Db,
  reservationId: string,
  { by, now }: { by: CancelledBy; now: Date },
) {
  sendAfterResponse(BOOKING_EVENTS.cancelled, () =>
    sendReservationCancelled(db, reservationId, { by, now }),
  );
}

/**
 * 원장님 귀책 취소가 끝났을 때 손님에게(X-207, S-409, #419, 11/15 nnoinn 문구). 결제한 금액 전부와 보상 쿠폰, 쓴 쿠폰을 돌려줬으면 그것도 알린다.
 * 원장님 사정이라 원장님에게 재등록 안내(S-400)는 보내지 않는다. 매니저가 했으면 그 사람을 뺀 샵에도 알린다(MEMBER-23).
 * 이의제기로 시작한 뒤에 바뀐 취소면(A-104) 손님 문구는 같고 샵에도 알린다.
 * 여러 번 불러도 예약마다 한 번만 간다
 */
export async function sendOwnerFaultCancelled(
  db: Db,
  reservationId: string,
  { couponReturned }: { couponReturned: boolean },
): Promise<void> {
  const event = BOOKING_EVENTS.ownerFaultCancelled;
  const alert = await readReservationAlert(db, reservationId);
  if (!alert) return;
  const coupon = `${OWNER_FAULT_COUPON_AMOUNT.toLocaleString('ko-KR')}원 쿠폰`;
  await Promise.all([
    notify(db, {
      userId: alert.customerUserId,
      accountType: 'customer',
      event,
      dedupeKey: bookingAlertKey(event, 'customer', reservationId),
      title: '원장님 사정으로 예약이 취소됐어요',
      body: couponReturned
        ? `결제한 금액을 모두 돌려드리고 ${coupon}을 드렸어요. 사용하신 쿠폰도 돌려드렸어요`
        : `결제한 금액을 모두 돌려드리고 ${coupon}을 드렸어요`,
      url: `/reservations/${reservationId}`,
    }),
    notifyCancelledInShop(db, alert, reservationId),
    notifyCancelledByDispute(db, alert, reservationId),
  ]);
}

/**
 * 운영자가 이의제기를 확인해 원장님 사정 취소로 바꿨을 때 샵에(A-104). 원장님이 누른 것이 아니라서 예약이 바뀐 것과 패널티를 알린다.
 * 패널티는 원장님에게만 적는다
 */
async function notifyCancelledByDispute(db: Db, alert: ReservationAlert, reservationId: string) {
  if (!(await isChangedToOwnerFault(db, reservationId))) return;
  const event = BOOKING_EVENTS.ownerFaultCancelledByDispute;
  await notifyShop(db, slotTarget(alert), {
    event,
    dedupeKey: bookingAlertKey(event, 'owner', reservationId),
    title: '이의제기를 확인해 원장님 사정 취소로 바꿨어요',
    ...ownerFaultShopBody(alert),
    url: `/owner/reservations/${reservationId}`,
  });
}

const SHOP_CANCEL_TITLES: Record<ShopCancelRole, string> = {
  owner: '원장님이 예약을 취소했어요',
  manager: '매니저가 원장님 사정으로 예약을 취소했어요',
};

/**
 * 원장님이나 매니저가 원장님 사정으로 취소했을 때 취소한 사람을 뺀 원장님·매니저·그 매물 디자이너에게(S-415, MEMBER-23, 12/29 nnoinn).
 * 패널티는 원장님에게만 적는다. 운영자가 한 것은 notifyOwnerFaultCancelledByAdmin이 보낸다
 */
async function notifyCancelledInShop(db: Db, alert: ReservationAlert, reservationId: string) {
  const canceller = await readShopCanceller(db, { reservationId, shopId: alert.shopId });
  if (!canceller) return;
  const event = SHOP_CANCEL_EVENTS[canceller.role];
  await notifyShop(
    db,
    { ...slotTarget(alert), exceptOwnerId: canceller.ownerId },
    {
      event,
      dedupeKey: bookingAlertKey(event, 'owner', reservationId),
      title: SHOP_CANCEL_TITLES[canceller.role],
      ...ownerFaultShopBody(alert),
      url: `/owner/reservations/${reservationId}`,
    },
  );
}

/** 원장님 사정 취소를 샵에 알리는 내용. 정산에서 빼는 패널티는 원장님에게만 적는다 */
function ownerFaultShopBody(alert: ReservationAlert) {
  const body = `${alert.menuName} · ${formatKst(alert.startAt)}`;
  return {
    body: `${body}. 패널티 ${OWNER_FAULT_PENALTY_AMOUNT.toLocaleString('ko-KR')}원은 정산에서 빼요`,
    staff: { body },
  };
}

/** 원장님 귀책 취소를 끝낸 서버 함수가 부른다. 응답을 보낸 뒤 손님과, 취소한 사람을 뺀 샵에 알린다 */
export function notifyOwnerFaultCancelled(
  db: Db,
  reservationId: string,
  { couponReturned }: { couponReturned: boolean },
) {
  sendAfterResponse(BOOKING_EVENTS.ownerFaultCancelled, () =>
    sendOwnerFaultCancelled(db, reservationId, { couponReturned }),
  );
}

/** 예약 무효 손님 알림의 본문(A-108, #423 승인 문구, 11/17 nnoinn "사용하신"). 돌려준 돈이 없으면(이미 다 돌려줬거나 쿠폰으로 0원 결제) 금액은 말하지 않는다 */
export function voidedCustomerBody(refundAmount: number, couponReturned: boolean): string {
  if (refundAmount > 0) {
    const refunded = `${refundAmount.toLocaleString('ko-KR')}원을 돌려드렸어요`;
    return couponReturned ? `${refunded}. 사용하신 쿠폰도 돌려드렸어요` : refunded;
  }
  return couponReturned
    ? '사용하신 쿠폰을 돌려드렸어요'
    : '자세한 내용은 예약 상세에서 확인해 주세요';
}

/**
 * 운영자가 예약을 무효로 처리했을 때 손님과 원장님에게(A-108, #423, 11/15 nnoinn 문구). 무효는 원장님 요청으로만 하므로 원장님에게는
 * 요청을 처리했다고 알리고, 재등록 안내(S-400)는 보내지 않는다. 여러 번 불러도 예약마다 한 번만 간다
 */
export async function sendReservationVoided(
  db: Db,
  reservationId: string,
  { refundAmount, couponReturned }: { refundAmount: number; couponReturned: boolean },
): Promise<void> {
  const event = BOOKING_EVENTS.voided;
  const alert = await readReservationAlert(db, reservationId);
  if (!alert) return;
  await Promise.all([
    notify(db, {
      userId: alert.customerUserId,
      accountType: 'customer',
      event,
      dedupeKey: bookingAlertKey(event, 'customer', reservationId),
      title: '예약이 무효 처리됐어요',
      body: voidedCustomerBody(refundAmount, couponReturned),
      url: `/reservations/${reservationId}`,
    }),
    notifyShop(db, slotTarget(alert), {
      event,
      dedupeKey: bookingAlertKey(event, 'owner', reservationId),
      title: '요청하신 예약 무효를 처리했어요',
      body: `예약번호 ${formatReservationCode(alert.code)} · 정산에서 빠져요`,
      // 무효는 원장님이 요청한다. 서브관리자는 요청한 사람이 아니고 정산을 보지 않는다
      staff: {
        title: '예약이 무효 처리됐어요',
        body: `예약번호 ${formatReservationCode(alert.code)}`,
      },
      url: `/owner/reservations/${reservationId}`,
    }),
  ]);
}

/** 무효를 끝낸 서버 함수가 부른다. 응답을 보낸 뒤 손님과 원장님에게 알린다 */
export function notifyReservationVoided(
  db: Db,
  reservationId: string,
  { refundAmount, couponReturned }: { refundAmount: number; couponReturned: boolean },
) {
  sendAfterResponse(BOOKING_EVENTS.voided, () =>
    sendReservationVoided(db, reservationId, { refundAmount, couponReturned }),
  );
}

/**
 * 원장님이 방문 처리 때 뺀 옵션 금액이나 손님이 신청한 옵션 금액(S-111 ③)을 돌려줬을 때 손님에게(S-111 ②, #659 고를 것 3 (가), 12/6 nnoinn). 카드 취소 문자만 오면 왜 돌려받는지
 * 몰라서 보낸다. 누르면 그 예약 상세로 열어 환불 내역('하지 않은 옵션')을 보게 한다(정찬형 부탁). 환불을 끝낸 쪽만 부르므로 한 번만 간다
 */
export function notifyOptionSkippedRefund(
  db: Db,
  reservationId: string,
  {
    refundAmount,
    optionNames,
    optionRequestId = null,
  }: {
    refundAmount: number;
    optionNames: readonly string[];
    /** 손님 신청(S-111 ③)으로 돌려줬으면 그 신청 id. 한 예약에 방문 처리 환불과 신청 환불이 따로 있어서 신청마다 한 번 간다 */
    optionRequestId?: string | null;
  },
) {
  const event = 'reservation.option_skipped_refunded';
  sendAfterResponse(event, async () => {
    const alert = await readReservationAlert(db, reservationId);
    if (!alert) return;
    await notify(db, {
      userId: alert.customerUserId,
      accountType: 'customer',
      event,
      dedupeKey: optionRequestId
        ? `${event}:customer:${reservationId}:${optionRequestId}`
        : `${event}:customer:${reservationId}`,
      title: '하지 않은 옵션 금액을 돌려드려요',
      body: optionSkippedCustomerBody(refundAmount, optionNames),
      url: `/reservations/${reservationId}`,
    });
  });
}

/** 뺀 옵션 돌려주기 손님 알림의 본문(#659 승인 문구 "하지 않은 옵션 {이름} {금액}원을 돌려드려요"). 금액은 실제로 돌려준 금액이다 */
export function optionSkippedCustomerBody(
  refundAmount: number,
  optionNames: readonly string[],
): string {
  const amount = `${refundAmount.toLocaleString('ko-KR')}원`;
  return optionNames.length > 0
    ? `하지 않은 옵션 ${optionNames.join(', ')} ${amount}을 돌려드려요`
    : `하지 않은 옵션 ${amount}을 돌려드려요`;
}

/**
 * 손님이 받지 않은 옵션 환불을 신청했을 때 원장님에게(S-111 ③, #825). 예약 알림을 받는 계정과 같다.
 * 누르면 원장님 예약 상세로 가서 답하거나 방문 완료 창을 연다(#825 정민석 부탁). 신청마다 한 번
 */
export function notifyOptionRefundRequested(
  db: Db,
  input: { reservationId: string; requestId: string; optionNames: readonly string[] },
) {
  const event = 'reservation.option_refund_requested';
  sendAfterResponse(event, async () => {
    const alert = await readReservationAlert(db, input.reservationId);
    if (!alert) return;
    await notifyShop(db, slotTarget(alert), {
      event,
      dedupeKey: `${event}:owner:${input.requestId}`,
      title: '손님이 받지 않은 옵션의 환불을 신청했어요',
      body: optionRefundRequestedOwnerBody(alert, input.optionNames),
      url: `/owner/reservations/${input.reservationId}`,
    });
  });
}

/** 옵션 환불 신청 원장님 알림의 본문: 서비스·시작 시각·신청한 옵션과 답할 시간 */
export function optionRefundRequestedOwnerBody(
  alert: { menuName: string; startAt: Date },
  optionNames: readonly string[],
): string {
  return `${alert.menuName} · ${formatKst(alert.startAt)} · ${optionNames.join(', ')}. ${OPTION_REFUND_ANSWER_HOURS}시간 안에 답해 주세요`;
}

/**
 * 원장님(또는 대신 답한 운영자)이 옵션 환불 신청의 옵션을 거절했을 때 손님에게(S-111 ③ 3·4번, #825). 거절한 옵션과 이의제기 기한을 알린다.
 * 🟡 그 예약에 이미 이의제기를 접수했으면 다시 접수할 수 없어서 기한 대신 카카오톡 채널을 안내한다.
 * 돌려주는 옵션은 환불이 끝날 때 notifyOptionSkippedRefund가 금액과 같이 알려서 여기에 적지 않는다(🟡). 신청마다 한 번
 */
export function notifyOptionRefundRejected(
  db: Db,
  input: {
    reservationId: string;
    requestId: string;
    rejectedOptionNames: readonly string[];
    /** 일부만 거절했는지(돌려주는 옵션도 있음) */
    partly: boolean;
    disputeDeadlineAt: Date;
    /** 운영자가 대신 답했는지. 안 주면 원장님이 답한 것이다 */
    byAdmin?: boolean;
  },
) {
  const event = 'reservation.option_refund_rejected';
  const actor = input.byAdmin ? '운영자가' : '원장님이';
  sendAfterResponse(event, async () => {
    const alert = await readReservationAlert(db, input.reservationId);
    if (!alert) return;
    await notify(db, {
      userId: alert.customerUserId,
      accountType: 'customer',
      event,
      dedupeKey: `${event}:customer:${input.requestId}`,
      title: input.partly
        ? `${actor} 옵션 환불 신청의 일부를 거절했어요`
        : `${actor} 옵션 환불 신청을 거절했어요`,
      body: optionRefundRejectedCustomerBody(
        alert,
        input.rejectedOptionNames,
        alert.disputed ? null : input.disputeDeadlineAt,
      ),
      url: `/reservations/${input.reservationId}`,
    });
  });
}

/** 옵션 환불 거절 손님 알림의 본문: 서비스·시작 시각·거절한 옵션과 이의제기 기한(다시 접수할 수 없으면 null이고 카카오톡 채널 안내) */
export function optionRefundRejectedCustomerBody(
  alert: { menuName: string; startAt: Date },
  rejectedOptionNames: readonly string[],
  disputeDeadlineAt: Date | null,
): string {
  const next = disputeDeadlineAt
    ? `${formatKst(disputeDeadlineAt)}까지 이의제기할 수 있어요`
    : ADMIN_CONTACT_NOTE;
  return `${alert.menuName} · ${formatKst(alert.startAt)} · 거절한 옵션: ${rejectedOptionNames.join(', ')}. ${next}`;
}

/**
 * 운영자가 넘어온 옵션 환불 신청에 대신 답했을 때 원장님에게(S-111 ③ 4번, #825). 돌려준 옵션은 정산에서 빠지므로 알린다.
 * 손님에게는 환불이 끝날 때 notifyOptionSkippedRefund가, 거절한 옵션은 notifyOptionRefundRejected가 알린다. 신청마다 한 번
 */
export function notifyOptionRefundAnsweredByAdmin(
  db: Db,
  input: {
    reservationId: string;
    requestId: string;
    refundedOptionNames: readonly string[];
    rejectedOptionNames: readonly string[];
  },
) {
  const event = 'reservation.option_refund_answered_by_admin';
  sendAfterResponse(event, async () => {
    const alert = await readReservationAlert(db, input.reservationId);
    if (!alert) return;
    await notifyShop(db, slotTarget(alert), {
      event,
      dedupeKey: `${event}:owner:${input.requestId}`,
      title: '운영자가 옵션 환불 신청에 답했어요',
      body: optionRefundAnsweredByAdminBody(alert, input),
      staff: { body: optionRefundAnsweredByAdminBody(alert, input, 'staff') },
      url: `/owner/reservations/${input.reservationId}`,
    });
  });
}

/** 운영자가 대신 답한 알림의 본문: 서비스·시작 시각, 돌려준 옵션(원장님에게는 정산에서 빠진다고)과 거절한 옵션 */
export function optionRefundAnsweredByAdminBody(
  alert: { menuName: string; startAt: Date },
  answer: { refundedOptionNames: readonly string[]; rejectedOptionNames: readonly string[] },
  reader: 'owner' | 'staff' = 'owner',
): string {
  const parts = [`${alert.menuName} · ${formatKst(alert.startAt)}`];
  if (answer.refundedOptionNames.length > 0) {
    const names = answer.refundedOptionNames.join(', ');
    parts.push(
      reader === 'owner' ? `돌려준 옵션(${names})은 정산에서 빠져요` : `돌려준 옵션: ${names}`,
    );
  }
  if (answer.rejectedOptionNames.length > 0) {
    parts.push(`거절한 옵션: ${answer.rejectedOptionNames.join(', ')}`);
  }
  return parts.join('. ');
}

const OPTION_REFUND_ESCALATED_EVENT = 'reservation.option_refund_escalated';

/**
 * 옵션 환불 신청이 운영자 확인으로 넘어갔을 때 손님에게(S-111 ③ 4번, #825). 원장님이 노쇼로 처리했거나 24시간 안에 답하지 않았을 때다.
 * 신청마다 한 번. 24시간 넘기기(예약 작업)는 이것을 바로 부르고, 노쇼 처리는 아래 notifyOptionRefundEscalated를 쓴다
 */
export async function sendOptionRefundEscalated(
  db: Db,
  input: { reservationId: string; requestId: string },
): Promise<void> {
  const alert = await readReservationAlert(db, input.reservationId);
  if (!alert) return;
  await notify(db, {
    userId: alert.customerUserId,
    accountType: 'customer',
    event: OPTION_REFUND_ESCALATED_EVENT,
    dedupeKey: `${OPTION_REFUND_ESCALATED_EVENT}:customer:${input.requestId}`,
    title: '옵션 환불 신청은 운영자가 확인할게요',
    body: `${alert.menuName} · ${formatKst(alert.startAt)}. 확인이 끝나면 알려 드릴게요`,
    url: `/reservations/${input.reservationId}`,
  });
}

/**
 * 24시간 안에 답하지 않아 옵션 환불 신청이 운영자 확인으로 넘어갔을 때 원장님에게(S-111 ③ 4번, 12/15 nnoinn #863). 신청마다 한 번.
 * 넘기기(예약 작업)만 부른다. 노쇼로 처리해서 넘어간 것은 원장님이 직접 한 일이라 보내지 않는다
 */
export async function sendOptionRefundUnanswered(
  db: Db,
  input: { reservationId: string; requestId: string },
): Promise<void> {
  const alert = await readReservationAlert(db, input.reservationId);
  if (!alert) return;
  await notifyShop(db, slotTarget(alert), {
    event: OPTION_REFUND_ESCALATED_EVENT,
    dedupeKey: `${OPTION_REFUND_ESCALATED_EVENT}:owner:${input.requestId}`,
    title: '옵션 환불 신청에 답하지 않아 운영자가 확인해요',
    body: `${alert.menuName} · ${formatKst(alert.startAt)}`,
    url: `/owner/reservations/${input.reservationId}`,
  });
}

/** 원장님이 노쇼로 처리했을 때(서버 함수 안) 응답을 보낸 뒤 손님에게 운영자 확인 알림을 보낸다 */
export function notifyOptionRefundEscalated(
  db: Db,
  input: { reservationId: string; requestId: string },
) {
  sendAfterResponse(OPTION_REFUND_ESCALATED_EVENT, () => sendOptionRefundEscalated(db, input));
}

/**
 * 운영자가 원장님 대신 원장님 사정으로 취소했을 때 원장님에게(#373 ③-2). 원장님 예약을 운영자가 바꿨다는 것과 패널티를 알린다.
 * 손님에게 가는 알림은 원장님이 했을 때와 같이 notifyOwnerFaultCancelled가 보낸다. 예약 하나에 한 번
 */
export function notifyOwnerFaultCancelledByAdmin(db: Db, reservationId: string) {
  const event = 'reservation.owner_fault_cancelled_by_admin';
  sendAfterResponse(event, async () => {
    const alert = await readReservationAlert(db, reservationId);
    if (!alert) return;
    await notifyShop(db, slotTarget(alert), {
      event,
      dedupeKey: `${event}:owner:${reservationId}`,
      title: '운영자가 원장님 사정으로 예약을 취소했어요',
      ...ownerFaultShopBody(alert),
      url: `/owner/reservations/${reservationId}`,
    });
  });
}

/** 원장님이 노쇼로 처리했을 때 고객에게(S-405, 연결 #11). 처리는 한 번만 되므로 한 번만 간다 */
export function notifyNoShow(db: Db, reservationId: string) {
  const event = 'reservation.no_show';
  sendAfterResponse(event, async () => {
    const alert = await readReservationAlert(db, reservationId);
    if (!alert) return;
    await notify(db, {
      userId: alert.customerUserId,
      accountType: 'customer',
      event,
      dedupeKey: `${event}:customer:${reservationId}`,
      title: '노쇼로 처리됐어요',
      body: '잘못 처리됐으면 문의해 주세요',
      url: `/reservations/${reservationId}`,
    });
  });
}

/**
 * 운영자가 원장님 대신 방문·노쇼로 처리했을 때 원장님에게(#373 ③, 11/16). 원장님 예약을 운영자가 바꿨다는 것을 알린다.
 * 손님에게 가는 노쇼 알림은 원장님이 처리했을 때와 같이 notifyNoShow가 보낸다(방문은 손님 알림 없음)
 */
export function notifyVisitRecordedByAdmin(
  db: Db,
  reservationId: string,
  result: 'visited' | 'no_show',
  {
    skippedOptionNames = [],
    rejectedOptionNames = [],
  }: {
    skippedOptionNames?: readonly string[];
    /** 같이 답한 옵션 환불 신청(S-111 ③)에서 거절한 옵션. 원장님에게 답한 알림을 따로 보내지 않고 이 알림에 적는다 */
    rejectedOptionNames?: readonly string[];
  } = {},
) {
  const event = 'reservation.visit_recorded_by_admin';
  sendAfterResponse(event, async () => {
    const alert = await readReservationAlert(db, reservationId);
    if (!alert) return;
    await notifyShop(db, slotTarget(alert), {
      event,
      dedupeKey: `${event}:owner:${reservationId}`,
      title:
        result === 'no_show'
          ? '운영자가 예약을 노쇼로 처리했어요'
          : '운영자가 예약을 방문으로 처리했어요',
      body: visitRecordedByAdminBody(alert, skippedOptionNames, rejectedOptionNames),
      staff: {
        body: visitRecordedByAdminBody(alert, skippedOptionNames, rejectedOptionNames, 'staff'),
      },
      url: `/owner/reservations/${reservationId}`,
    });
  });
}

/** 운영자가 대신 방문 처리한 알림의 본문. 옵션을 뺐으면 그 옵션을(원장님에게는 정산에서 빠진다고, S-111 ②, 12/10), 환불 신청을 거절했으면 그 옵션을 덧붙인다 */
export function visitRecordedByAdminBody(
  alert: { menuName: string; startAt: Date },
  skippedOptionNames: readonly string[],
  rejectedOptionNames: readonly string[] = [],
  reader: 'owner' | 'staff' = 'owner',
): string {
  const parts = [`${alert.menuName} · ${formatKst(alert.startAt)}`];
  if (skippedOptionNames.length > 0) {
    const names = skippedOptionNames.join(', ');
    parts.push(
      reader === 'owner'
        ? `하지 않은 옵션(${names})은 정산에서 빠져요`
        : `하지 않은 옵션: ${names}`,
    );
  }
  if (rejectedOptionNames.length > 0) {
    parts.push(`환불 신청을 거절한 옵션: ${rejectedOptionNames.join(', ')}`);
  }
  return parts.join('. ');
}

/**
 * 운영자가 잘못 누른 노쇼를 방문으로 되돌렸을 때 손님과 원장님에게(#373 ③, 11/16). 손님은 노쇼 알림을 이미 받았으니 바로잡힌 것도 알린다.
 * 이의제기 결론의 "노쇼 취소"는 이 알림을 보내지 않는다(11/12 결정, 결론 알림 없음)
 */
export function notifyNoShowReversed(db: Db, reservationId: string) {
  const event = 'reservation.no_show_reversed';
  sendAfterResponse(event, async () => {
    const alert = await readReservationAlert(db, reservationId);
    if (!alert) return;
    const when = formatKst(alert.startAt);
    await Promise.all([
      notify(db, {
        userId: alert.customerUserId,
        accountType: 'customer',
        event,
        dedupeKey: `${event}:customer:${reservationId}`,
        title: '노쇼 처리가 취소됐어요',
        body: `${alert.shopName} · ${when} 예약이 방문으로 바뀌었어요`,
        url: `/reservations/${reservationId}`,
      }),
      notifyShop(db, slotTarget(alert), {
        event,
        dedupeKey: `${event}:owner:${reservationId}`,
        title: '운영자가 노쇼를 방문으로 바꿨어요',
        body: `${alert.menuName} · ${when}`,
        url: `/owner/reservations/${reservationId}`,
      }),
    ]);
  });
}

/** 확정하지 못한 결제를 자동 취소했을 때 고객에게(C-406, W12). 예약이 없는 주문이라 내 예약 목록으로 간다 */
export async function sendPaymentAutoCancelled(db: Db, orderId: string): Promise<void> {
  const event = BOOKING_EVENTS.paymentAutoCancelled;
  const [row] = await db
    .select({ customerUserId: customers.userId })
    .from(orders)
    .innerJoin(customers, eq(customers.id, orders.customerId))
    .where(eq(orders.id, orderId));
  if (!row) return;
  await notify(db, {
    userId: row.customerUserId,
    accountType: 'customer',
    event,
    dedupeKey: bookingAlertKey(event, 'customer', orderId),
    title: '결제가 취소됐어요',
    body: '결제가 취소되고 전액 환불돼요',
    url: '/reservations',
  });
}

/** 자동 취소를 기록한 서버 함수가 부른다. 응답을 보낸 뒤 고객에게 알린다 */
export function notifyPaymentAutoCancelled(db: Db, orderId: string) {
  sendAfterResponse(BOOKING_EVENTS.paymentAutoCancelled, () =>
    sendPaymentAutoCancelled(db, orderId),
  );
}

const SHOP_REVIEW_ALERTS = {
  approve: {
    event: 'shop.approved',
    title: '입점이 승인됐어요',
    body: '이제 매물을 올릴 수 있어요',
  },
  reject: {
    event: 'shop.rejected',
    title: '입점이 반려됐어요',
    body: '이유를 확인하고 다시 신청해 주세요',
  },
} as const;

/**
 * 운영자가 입점을 승인·반려했을 때 원장님에게(#50, A-101). 반려 뒤 다시 신청해서 또 심사하면 새로 보내도록
 * 심사 시각을 중복 방지 키에 넣는다
 */
export function notifyShopReviewed(
  db: Db,
  input: { shopId: string; decision: 'approve' | 'reject'; reviewedAt: Date },
) {
  const { event, title, body } = SHOP_REVIEW_ALERTS[input.decision];
  sendAfterResponse(event, async () => {
    const [row] = await db
      .select({ ownerUserId: owners.userId })
      .from(shops)
      .innerJoin(owners, eq(owners.id, shops.ownerId))
      .where(eq(shops.id, input.shopId));
    if (!row) return;
    await notify(db, {
      userId: row.ownerUserId,
      accountType: 'owner',
      event,
      dedupeKey: `${event}:owner:${input.shopId}:${input.reviewedAt.toISOString()}`,
      title,
      body,
      url: '/owner',
    });
  });
}

/**
 * 새 등록증의 주민등록번호 뒷자리를 끝내 가리지 못해 파일을 지웠을 때(A-115 '가리기 대기', #907). 제목은 🟡.
 * 본문은 사업자 정보 화면과 같이 쓴다(DOC_REISSUE_MESSAGES)
 */
const DOC_REISSUE_ALERTS = {
  approved: {
    title: '사업자등록증을 다시 보내 주세요',
    body: DOC_REISSUE_MESSAGES.approved,
  },
  notApproved: {
    title: '사업자등록증을 다시 올려 주세요',
    body: DOC_REISSUE_MESSAGES.notApproved,
  },
} as const;

/** 등록증을 다시 발급해 달라고 원장님에게. 정기 작업(business-doc-wait-run.ts)이 부른다. 올린 등록증마다 한 번 */
export async function sendDocReissueRequest(
  db: Db,
  input: { shopId: string; ownerUserId: string; approved: boolean; uploadedAt: Date },
): Promise<void> {
  const event = 'shop.doc_reissue';
  await notify(db, {
    userId: input.ownerUserId,
    accountType: 'owner',
    event,
    dedupeKey: `${event}:owner:${input.shopId}:${input.uploadedAt.toISOString()}`,
    ...DOC_REISSUE_ALERTS[input.approved ? 'approved' : 'notApproved'],
    url: '/owner/settings/business',
  });
}

/** 운영자 매물 관리·연결 끊기 알림에 붙이는 문의 안내. 운영자가 적은 사유는 원장님에게 보이지 않는다(#373 ④, 11/16 강규민 결정) */
const ADMIN_CONTACT_NOTE = '문의는 투리 카카오톡 채널로 해 주세요';

/**
 * 운영자가 목록에서 고른, 원장님에게 보여 줄 사유와 다음에 할 일 문장(#489). 다음에 할 일이 없으면(원장님 요청) 사유만.
 * 운영자가 쓴 메모는 넣지 않는다
 */
function noticeSentences(code: AdminNoticeCode, use: AdminNoticeUse): string[] {
  const { label, nextStep } = adminNoticeText(code, use);
  return nextStep ? [label, nextStep] : [label];
}

/** 문의 안내. 기타는 다음에 할 일이 이미 카카오톡 채널 안내라서 붙이지 않는다(#489) */
function contactNote(code: AdminNoticeCode): string[] {
  return code === 'other' ? [] : [ADMIN_CONTACT_NOTE];
}

/**
 * 운영자가 샵의 새 매물 게시를 멈추거나 다시 열었을 때 원장님에게(#373 ④). 멈출 때마다 새로 가도록 바꾼 시각을 중복 방지 키에 넣는다.
 * 멈출 때는 운영자가 고른 사유와 다음에 할 일을 넣는다(#489)
 */
export function notifyPublishPauseChanged(
  db: Db,
  input: { shopId: string; paused: boolean; changedAt: Date },
) {
  const event = input.paused ? 'shop.publish_paused' : 'shop.publish_resumed';
  sendAfterResponse(event, async () => {
    const [row] = await db
      .select({ ownerUserId: owners.userId, noticeCode: shops.publishPausedCode })
      .from(shops)
      .innerJoin(owners, eq(owners.id, shops.ownerId))
      .where(eq(shops.id, input.shopId));
    if (!row) return;
    // 그 사이 다시 열었으면 코드가 비어 있어서 기타로 본다
    const code = toAdminNoticeCode('publish_pause', row.noticeCode);
    await notify(db, {
      userId: row.ownerUserId,
      accountType: 'owner',
      event,
      dedupeKey: `${event}:owner:${input.shopId}:${input.changedAt.toISOString()}`,
      title: input.paused ? '새 매물 등록이 잠시 멈췄어요' : '새 매물을 다시 올릴 수 있어요',
      body: input.paused
        ? [
            ...noticeSentences(code, 'publish_pause'),
            '이미 올린 매물과 예약은 그대로예요',
            ...contactNote(code),
          ].join('. ')
        : '운영자 확인이 끝났어요',
      url: '/owner',
    });
  });
}

/** 운영자가 매물을 강제 마감했을 때 원장님에게(#373 ④). 운영자가 고른 사유와 다음에 할 일을 넣는다(#489). 매물 하나에 한 번 */
export function notifySlotForceClosed(db: Db, slotId: string) {
  const event = 'slot.force_closed';
  sendAfterResponse(event, async () => {
    const [row] = await db
      .select({
        shopId: slots.shopId,
        designerId: slots.designerId,
        menuName: slots.menuName,
        startAt: slots.startAt,
        noticeCode: slots.adminCloseCode,
      })
      .from(slots)
      .where(eq(slots.id, slotId));
    if (!row) return;
    const code = toAdminNoticeCode('close', row.noticeCode);
    await notifyShop(db, slotTarget(row), {
      event,
      dedupeKey: `${event}:owner:${slotId}`,
      title: '운영자가 매물을 마감했어요',
      body: [
        `${row.menuName} · ${formatKst(row.startAt)}`,
        ...noticeSentences(code, 'close'),
        ...contactNote(code),
      ].join('. '),
      url: '/owner',
    });
  });
}

/**
 * 운영자가 시간대 매물을 강제 마감했을 때 원장님에게(#373 ④). 운영자가 고른 사유와 다음에 할 일(#489), 결제가 끝난 예약은 그대로라고 알린다.
 * 시간대 하나에 한 번
 */
export function notifyWindowForceClosed(db: Db, windowId: string) {
  const event = 'window.force_closed';
  sendAfterResponse(event, async () => {
    const [row] = await db
      .select({
        shopId: slotWindows.shopId,
        startAt: slotWindows.startAt,
        endAt: slotWindows.endAt,
        noticeCode: slotWindows.adminCloseCode,
      })
      .from(slotWindows)
      .where(eq(slotWindows.id, windowId));
    if (!row) return;
    const designerIds = await readWindowDesignerIds(db, windowId);
    const code = toAdminNoticeCode('close', row.noticeCode);
    await notifyShop(
      db,
      { shopId: row.shopId, designerIds },
      {
        event,
        dedupeKey: `${event}:owner:${windowId}`,
        title: '운영자가 시간대 매물을 마감했어요',
        body: [
          `${formatKst(row.startAt)}~${formatEndTime(row.startAt, row.endAt)}`,
          ...noticeSentences(code, 'close'),
          '결제가 끝난 예약은 그대로예요',
          ...contactNote(code),
        ].join('. '),
        url: '/owner',
      },
    );
  });
}

/**
 * 운영자가 수수료 등급을 주거나 바꾸거나 끝냈을 때 원장님에게만(A-118, S-506). 등급은 샵의 수수료 이야기라 매니저와 디자이너에게는 보내지 않는다.
 * 끝냈을 때는 고른 사유(code)를 넣고, 운영자가 쓴 사유는 넣지 않는다(#489). 바꿀 때마다 한 번(changeKey)
 */
export function notifyFeeGradeChanged(
  db: Db,
  input: {
    shopId: string;
    changeKey: string;
    change: FeeGradeChange;
    code: FeeGradeEndCode | null;
    now: Date;
  },
) {
  const event = 'fee_grade.changed';
  sendAfterResponse(event, async () => {
    const [row] = await db
      .select({ ownerUserId: owners.userId })
      .from(shops)
      .innerJoin(owners, eq(owners.id, shops.ownerId))
      .where(eq(shops.id, input.shopId));
    if (!row) return;
    const { title, sentences } = gradeChangeText(input.change, { now: input.now });
    await notify(db, {
      userId: row.ownerUserId,
      accountType: 'owner',
      event,
      dedupeKey: `${event}:owner:${input.changeKey}`,
      title,
      body: [
        ...(input.code ? noticeSentences(input.code, 'fee_grade_end') : []),
        ...sentences,
        ...(input.code ? contactNote(input.code) : []),
      ].join('. '),
      url: FEE_GRADE_NOTICE_URL,
    });
  });
}

/** 정산 보류 알림이 읽는 값: 받는 원장님, 거래 보류면 그 예약의 메뉴·시작 시각, 고른 사유 코드 */
async function readSettlementHoldAlert(db: Db, holdId: string) {
  const [row] = await db
    .select({
      ownerUserId: owners.userId,
      reservationId: settlementHolds.reservationId,
      menuName: slots.menuName,
      startAt: slots.startAt,
      noticeCode: settlementHolds.reasonCode,
    })
    .from(settlementHolds)
    .leftJoin(reservations, eq(reservations.id, settlementHolds.reservationId))
    .leftJoin(slots, eq(slots.id, reservations.slotId))
    // 거래 보류는 그 예약의 샵, 샵 전체 보류는 그 샵
    .innerJoin(shops, eq(shops.id, sql`coalesce(${settlementHolds.shopId}, ${slots.shopId})`))
    .innerJoin(owners, eq(owners.id, shops.ownerId))
    .where(eq(settlementHolds.id, holdId));
  return row ?? null;
}

/** 정산 보류 알림의 대상: 거래 보류면 "메뉴 · 시작 시각", 샵 전체 보류면 "샵 전체 정산"(#489) */
function settlementHoldTarget(row: {
  reservationId: string | null;
  menuName: string | null;
  startAt: Date | null;
}): string {
  return row.reservationId && row.menuName && row.startAt
    ? `${row.menuName} · ${formatKst(row.startAt)}`
    : '샵 전체 정산';
}

/**
 * 운영자가 정산을 보류했을 때 원장님에게(#489). 고른 사유와 다음에 할 일을 넣고, 운영자가 쓴 사유는 넣지 않는다.
 * 보류 하나에 한 번. 누르면 원장님 정산 화면으로 간다
 */
export function notifySettlementHeld(db: Db, holdId: string) {
  const event = 'settlement.held';
  sendAfterResponse(event, async () => {
    const row = await readSettlementHoldAlert(db, holdId);
    if (!row) return;
    const code = toAdminNoticeCode('settlement_hold', row.noticeCode);
    await notify(db, {
      userId: row.ownerUserId,
      accountType: 'owner',
      event,
      dedupeKey: `${event}:owner:${holdId}`,
      title: '정산을 잠시 멈췄어요',
      body: `${settlementHoldTarget(row)} · ${noticeSentences(code, 'settlement_hold').join('. ')}`,
      url: '/owner/settlements',
    });
  });
}

/** 운영자가 정산 보류를 풀었을 때 원장님에게(#489). 보류 하나에 한 번 */
export function notifySettlementReleased(db: Db, holdId: string) {
  const event = 'settlement.released';
  sendAfterResponse(event, async () => {
    const row = await readSettlementHoldAlert(db, holdId);
    if (!row) return;
    await notify(db, {
      userId: row.ownerUserId,
      accountType: 'owner',
      event,
      dedupeKey: `${event}:owner:${holdId}`,
      title: '멈췄던 정산을 다시 진행해요',
      body: `${settlementHoldTarget(row)} · 돌아오는 지급일에 들어가요`,
      url: '/owner/settlements',
    });
  });
}

/**
 * 정산 계좌가 바뀌었을 때 원장님에게(#295, 11/1 결정). 직접 바꾸지 않았으면 바로 알아채게 한다.
 * 은행·뒷자리는 잠금 화면에 보일 수 있어서 넣지 않는다. 바꿀 때마다 보내도록 변경 기록 id를 중복 방지 키에 넣는다
 */
export function notifyPayoutAccountChanged(db: Db, input: { shopId: string; changeId: string }) {
  const event = 'payout_account.changed';
  sendAfterResponse(event, async () => {
    const [row] = await db
      .select({ ownerUserId: owners.userId })
      .from(shops)
      .innerJoin(owners, eq(owners.id, shops.ownerId))
      .where(eq(shops.id, input.shopId));
    if (!row) return;
    await notify(db, {
      userId: row.ownerUserId,
      accountType: 'owner',
      event,
      dedupeKey: `${event}:owner:${input.changeId}`,
      title: '정산 계좌가 바뀌었어요',
      body: '직접 바꾸지 않았다면 바로 문의해 주세요',
      url: '/owner/settings/payout',
    });
  });
}

/**
 * 원장님이 합의 후 취소를 요청했을 때 고객에게(S-410 → C-506, #301). 누르면 내 예약 상세의 요청 카드로 간다.
 * 다시 요청하면 새로 가도록 요청 id를 중복 방지 키에 넣는다.
 * 매니저가 요청했으면(managerId) 그 사람을 뺀 샵에도 알린다(S-415, MEMBER-23)
 */
export function notifyAgreedCancelRequested(
  db: Db,
  input: { reservationId: string; requestId: string; managerId: string | null },
) {
  const event = 'reservation.agreed_cancel_requested';
  sendAfterResponse(event, async () => {
    const alert = await readReservationAlert(db, input.reservationId);
    if (!alert) return;
    const toCustomer = notify(db, {
      userId: alert.customerUserId,
      accountType: 'customer',
      event,
      dedupeKey: `${event}:customer:${input.requestId}`,
      title: '원장님이 합의 후 취소를 요청했어요',
      body: `${alert.shopName} · ${formatKst(alert.startAt)}`,
      url: `/reservations/${input.reservationId}`,
    });
    const shopEvent = `${event}_by_manager`;
    const toShop =
      input.managerId &&
      notifyShop(
        db,
        { ...slotTarget(alert), exceptOwnerId: input.managerId },
        {
          event: shopEvent,
          dedupeKey: `${shopEvent}:owner:${input.requestId}`,
          title: '매니저가 합의 후 취소를 요청했어요',
          body: `${alert.menuName} · ${formatKst(alert.startAt)}`,
          url: `/owner/reservations/${input.reservationId}`,
        },
      );
    await Promise.all([toCustomer, toShop]);
  });
}

/** 합의 후 취소 결과(원장님 알림) */
export type AgreedCancelResultKind = 'agreed' | 'declined' | 'expired';

const AGREED_CANCEL_RESULT_TITLES: Record<AgreedCancelResultKind, string> = {
  agreed: '손님이 합의 후 취소에 동의했어요',
  declined: '손님이 합의 후 취소에 동의하지 않았어요',
  expired: '합의 후 취소 요청이 만료됐어요',
};

/**
 * 합의 후 취소 결과를 원장님에게(#301): 손님이 동의·거절했거나 24시간 안에 답하지 않았을 때. 누르면 원장님 예약 상세로 간다.
 * 동의해도 재등록 안내는 보내지 않는다(서비스 시간 무렵의 취소라서). 요청마다 한 번만 간다.
 * 예약 작업(만료)처럼 응답 뒤가 아닌 곳에서는 이 함수를 기다려서 부른다
 */
export async function sendAgreedCancelResult(
  db: Db,
  input: { reservationId: string; requestId: string; result: AgreedCancelResultKind },
): Promise<void> {
  const event = `reservation.agreed_cancel_${input.result}`;
  const alert = await readReservationAlert(db, input.reservationId);
  if (!alert) return;
  await notifyShop(db, slotTarget(alert), {
    event,
    dedupeKey: `${event}:owner:${input.requestId}`,
    title: AGREED_CANCEL_RESULT_TITLES[input.result],
    body: `${alert.menuName} · ${formatKst(alert.startAt)}`,
    url: `/owner/reservations/${input.reservationId}`,
  });
}

/** 손님이 답했을 때(서버 함수 안) 응답을 보낸 뒤 원장님에게 결과 알림을 보낸다 */
export function notifyAgreedCancelResult(
  db: Db,
  input: { reservationId: string; requestId: string; result: AgreedCancelResultKind },
) {
  sendAfterResponse(`reservation.agreed_cancel_${input.result}`, () =>
    sendAgreedCancelResult(db, input),
  );
}

/**
 * 운영자가 문의에 답변했을 때 문의한 계정에게(A-116, #719). 문의 하나에 한 번.
 * 누르면 고객은 /me/inquiries/{id}, 원장님은 /owner/inquiries/{id}(#719 Q1). 탈퇴한 계정에는 보내지 않는다
 */
export function notifyInquiryAnswered(db: Db, inquiryId: string) {
  const event = 'inquiry.answered';
  sendAfterResponse(event, async () => {
    const [row] = await db
      .select({
        category: inquiries.category,
        customerUserId: customers.userId,
        customerWithdrawnAt: customers.withdrawnAt,
        ownerUserId: owners.userId,
        ownerWithdrawnAt: owners.withdrawnAt,
      })
      .from(inquiries)
      .leftJoin(customers, eq(customers.id, inquiries.customerId))
      .leftJoin(owners, eq(owners.id, inquiries.ownerId))
      .where(eq(inquiries.id, inquiryId));
    if (!row) return;
    const target =
      row.customerUserId && !row.customerWithdrawnAt
        ? {
            userId: row.customerUserId,
            accountType: 'customer' as const,
            url: `/me/inquiries/${inquiryId}`,
          }
        : row.ownerUserId && !row.ownerWithdrawnAt
          ? {
              userId: row.ownerUserId,
              accountType: 'owner' as const,
              url: `/owner/inquiries/${inquiryId}`,
            }
          : null;
    if (!target) return;
    const label = Object.hasOwn(INQUIRY_CATEGORY_LABELS, row.category)
      ? INQUIRY_CATEGORY_LABELS[row.category as keyof typeof INQUIRY_CATEGORY_LABELS]
      : '';
    await notify(db, {
      userId: target.userId,
      accountType: target.accountType,
      event,
      dedupeKey: `${event}:${target.accountType}:${inquiryId}`,
      title: '문의에 답변이 왔어요',
      body: `${label} 문의에 투리가 답변했어요`,
      url: target.url,
    });
  });
}

/** '들어왔어요' 알림의 본문: 어느 디자이너인지, 매니저인지 */
export function memberJoinedBody(input: { designerName: string | null; isManager: boolean }) {
  const roles = [
    ...(input.designerName === null ? [] : [`${input.designerName} 디자이너`]),
    ...(input.isManager ? ['매니저'] : []),
  ];
  return `${roles.join(' · ')}로 연결됐어요`;
}

/** 샵 연결 알림에 쓰는 값: 그 샵의 원장님, 연결된 사람(서브관리자)의 이름과 역할, 샵 이름. 끝난 연결도 읽는다. 없는 연결이면 null */
export async function readMemberAlert(db: Pick<Db, 'select'>, memberId: string) {
  const staff = alias(owners, 'staff_owners');
  const [row] = await db
    .select({
      ownerUserId: owners.userId,
      memberUserId: staff.userId,
      shopName: shops.name,
      name: staff.name,
      designerName: designers.name,
      isManager: shopMembers.isManager,
      endedAt: shopMembers.endedAt,
    })
    .from(shopMembers)
    .innerJoin(staff, eq(staff.id, shopMembers.ownerId))
    .innerJoin(shops, eq(shops.id, shopMembers.shopId))
    .innerJoin(owners, eq(owners.id, shops.ownerId))
    .leftJoin(designers, eq(designers.id, shopMembers.designerId))
    .where(eq(shopMembers.id, memberId));
  return row ?? null;
}

/** 초대 링크로 서브관리자가 들어왔을 때 원장님에게(S-415, #898). 연결 하나에 한 번. 누르면 설정 > 디자이너로 간다 */
export function notifyMemberJoined(db: Db, memberId: string) {
  const event = 'member.joined';
  sendAfterResponse(event, async () => {
    const row = await readMemberAlert(db, memberId);
    if (!row) return;
    await notify(db, {
      userId: row.ownerUserId,
      accountType: 'owner',
      event,
      dedupeKey: `${event}:owner:${memberId}`,
      title: `${row.name}님이 들어왔어요`,
      body: memberJoinedBody(row),
      url: '/owner/settings/designers',
    });
  });
}

/** 원장님이 매니저를 켜거나 껐을 때 그 사람에게(S-415). 켜고 끌 때마다 한 번 */
export function notifyMemberManagerChanged(
  db: Db,
  input: { memberId: string; isManager: boolean; changedAt: Date },
) {
  const event = 'member.manager_changed';
  sendAfterResponse(event, async () => {
    const row = await readMemberAlert(db, input.memberId);
    // 알림을 보내기 전에 연결이 끝났으면 보내지 않는다(끝난 샵의 알림이 알림함에 남지 않게)
    if (!row || row.endedAt) return;
    await notify(db, {
      userId: row.memberUserId,
      accountType: 'owner',
      event,
      dedupeKey: `${event}:owner:${input.memberId}:${input.changedAt.toISOString()}`,
      title: input.isManager ? '매니저가 됐어요' : '매니저에서 빠졌어요',
      body: input.isManager
        ? `${row.shopName}의 매물·예약·메뉴를 모두 다룰 수 있어요`
        : `${row.shopName}에서 이제 내 디자이너의 매물·예약만 다룰 수 있어요`,
      url: '/owner',
    });
  });
}

/** 원장님이 내보냈거나 디자이너를 숨겨서 연결이 끝났을 때 그 사람에게(S-415). 연결 하나에 한 번. 누르면 고르는 화면으로 간다 */
export function notifyMemberRemoved(db: Db, memberId: string) {
  const event = 'member.removed';
  sendAfterResponse(event, async () => {
    const row = await readMemberAlert(db, memberId);
    if (!row) return;
    await notify(db, {
      userId: row.memberUserId,
      accountType: 'owner',
      event,
      dedupeKey: `${event}:owner:${memberId}`,
      title: `${row.shopName} 연결이 끝났어요`,
      body: '원장님이 연결을 끝냈어요. 다시 들어가려면 새 초대 링크를 받아 주세요',
      // 샵이 없는 계정이면 여기서 고르는 화면으로 간다. 그사이 다른 샵에 들어갔으면 그 샵 대시보드다
      url: '/owner',
    });
  });
}

/**
 * 서브관리자가 나갔을 때 원장님에게(S-415). 연결 하나에 한 번.
 * 디자이너였으면 숨길지 정하는 대시보드로, 매니저만이었으면 설정 > 디자이너로 간다
 */
export function notifyMemberLeft(db: Db, memberId: string) {
  const event = 'member.left';
  sendAfterResponse(event, async () => {
    const row = await readMemberAlert(db, memberId);
    if (!row) return;
    await notify(db, {
      userId: row.ownerUserId,
      accountType: 'owner',
      event,
      dedupeKey: `${event}:owner:${memberId}`,
      title: `${row.name}님이 나갔어요`,
      body:
        row.designerName === null
          ? '매니저 연결이 끝났어요'
          : `${row.designerName} 디자이너를 숨길지 정해 주세요`,
      url: row.designerName === null ? '/owner/settings/designers' : '/owner',
    });
  });
}

/** 원장님이 탈퇴해서 샵 연결이 끝났을 때 그 샵의 서브관리자마다(S-415, MEMBER-15). 연결 하나에 한 번. 누르면 고르는 화면으로 간다 */
export function notifyMembersShopClosed(db: Db, memberIds: readonly string[]) {
  const event = 'member.shop_closed';
  for (const memberId of memberIds) {
    sendAfterResponse(event, async () => {
      const row = await readMemberAlert(db, memberId);
      if (!row) return;
      await notify(db, {
        userId: row.memberUserId,
        accountType: 'owner',
        event,
        dedupeKey: `${event}:owner:${memberId}`,
        title: `${row.shopName} 연결이 끝났어요`,
        body: '샵이 투리를 탈퇴해서 연결이 끝났어요',
        url: '/owner',
      });
    });
  }
}

/**
 * 운영자가 연결을 끊었을 때 그 사람과 원장님에게(S-415, MEMBER-19). 연결 하나에 한 번씩.
 * 운영자가 적은 사유는 넣지 않고 문의할 곳을 알려 준다. 원장님은 디자이너를 숨길지 설정 > 디자이너에서 정한다
 */
export function notifyMemberDisconnected(db: Db, memberId: string) {
  const event = 'member.disconnected';
  sendAfterResponse(event, async () => {
    const row = await readMemberAlert(db, memberId);
    if (!row) return;
    await notify(db, {
      userId: row.memberUserId,
      accountType: 'owner',
      event,
      dedupeKey: `${event}:owner:${memberId}`,
      title: `${row.shopName} 연결이 끝났어요`,
      body: `운영자가 연결을 끝냈어요. ${ADMIN_CONTACT_NOTE}`,
      url: '/owner',
    });
  });
  const ownerEvent = 'member.staff_disconnected';
  sendAfterResponse(ownerEvent, async () => {
    const row = await readMemberAlert(db, memberId);
    if (!row) return;
    await notify(db, {
      userId: row.ownerUserId,
      accountType: 'owner',
      event: ownerEvent,
      dedupeKey: `${ownerEvent}:owner:${memberId}`,
      title: `운영자가 ${row.name}님의 연결을 끝냈어요`,
      body: [
        row.designerName === null
          ? '매니저 연결이 끝났어요'
          : `${row.designerName} 디자이너를 숨길지 정해 주세요`,
        ADMIN_CONTACT_NOTE,
      ].join('. '),
      url: '/owner/settings/designers',
    });
  });
}
