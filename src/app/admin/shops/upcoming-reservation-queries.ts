// 운영자가 한 샵의 시작 전 예약을 한꺼번에 취소하는 화면(OPS-21, stage3-spec '운영자 여러 건 한꺼번에 처리') 읽기. 서버에서만 부른다.
// 화면(page)이 ensureAdminPage()로 관리자를 확인한 뒤 부른다. 취소는 한 건씩 cancelByOwnerFaultAsAdmin이 하고 막는 것도 그 함수가 다시 한다.
// 금액과 취소할 수 있는지는 예약 상세의 [원장님 사정으로 취소]와 같은 판단(ownerFaultPanel)이라 한 건씩 취소할 때와 같다

import 'server-only';

import { asc, eq, inArray } from 'drizzle-orm';

import type { getDb } from '@/db';
import { customers, reservations, slots } from '@/db/schema';
import { readUpcomingRefundTargetsForShop } from '@/server/refunds/refund-store';
import type { OwnerFaultCancelPreview } from '@/server/refunds/types';

import { ownerFaultPanel } from '../reservations/[reservationId]/owner-fault-panel';

type DbReader = Pick<ReturnType<typeof getDb>, 'select'>;

export type UpcomingReservationRow = {
  reservationId: string;
  code: string;
  menuName: string;
  /** 정하지 않은 매물이면 null */
  designerName: string | null;
  /** 고객 이름. 원장님이 보는 예약자 이름과 같다(#375) */
  customerName: string;
  startAt: Date;
  /** 손님이 실제 결제한 금액 */
  paidAmount: number;
  /** 지금 취소하면 움직이는 금액. 다른 취소나 무효가 진행 중이라 고를 수 없으면 null */
  preview: OwnerFaultCancelPreview | null;
  /** 환불 결과를 기다리는 원장님 사정 취소가 이미 있다. 다시 취소하면 저장해 둔 금액으로 이어서 한다 */
  resuming: boolean;
};

/** 이 샵의 시작 전 예약 모두(시작이 이른 것부터). 없는 샵이면 빈 목록 */
export async function selectShopUpcomingReservations(
  db: DbReader,
  shopId: string,
  now: Date,
): Promise<UpcomingReservationRow[]> {
  const targets = await readUpcomingRefundTargetsForShop(shopId, now, db);
  if (targets.length === 0) return [];
  const panels = new Map(
    targets.map((target) => [
      target.reservationId,
      { paidAmount: target.paidAmount, panel: ownerFaultPanel(target, now) },
    ]),
  );
  const rows = await db
    .select({
      reservationId: reservations.id,
      code: reservations.code,
      menuName: slots.menuName,
      designerName: slots.designerName,
      customerName: customers.name,
      startAt: slots.startAt,
    })
    .from(reservations)
    .innerJoin(slots, eq(slots.id, reservations.slotId))
    .innerJoin(customers, eq(customers.id, reservations.customerId))
    .where(inArray(reservations.id, [...panels.keys()]))
    .orderBy(asc(slots.startAt), asc(reservations.code));
  return rows.flatMap((row) => {
    const found = panels.get(row.reservationId);
    if (!found) return [];
    const { paidAmount, panel } = found;
    return {
      ...row,
      paidAmount,
      preview: panel.kind === 'can_cancel' ? panel.preview : null,
      resuming: panel.kind === 'can_cancel' && panel.resuming,
    };
  });
}
