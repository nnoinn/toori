// 신고(C-311, 연결 23 #684) 저장·조회. 서버에서만 부른다. customerId는 requireCustomer()·세션에서 받은 값만 넘긴다(X-102).

import 'server-only';

import { and, eq, isNull, lte, ne, or, type SQL } from 'drizzle-orm';

import type { getDb } from '@/db';
import { reports, shops, slots } from '@/db/schema';
import type { ReportReason } from '@/db/schema/feedback';
import { newCustomerOnlyVisible } from '@/server/customers';
import { customerVisibleShop } from '@/server/shops/visibility';
import { getSlotWindow } from '@/server/slot-windows';

import type { ReportTarget } from './rules';

type Db = ReturnType<typeof getDb>;
type DbReader = Pick<Db, 'select'>;
type DbWriter = Pick<Db, 'insert'>;

/** 신고 한 줄에 넣을 대상 칸. 매물·시간대 신고도 그 샵을 채운다 */
export type ReportTargetRow = { shopId: string; slotId: string | null; windowId: string | null };

/**
 * 그 고객이 지금 신고할 수 있는 대상이면 신고 줄에 넣을 대상 칸을, 아니면 null을 돌려준다(그 고객이 상세를 볼 수 있는 것만, #684).
 * - 매물: 승인된 샵, 게시 뒤(게시예정이고 게시 시각 전이면 뺀다), 시간대 안에서 손님이 만든 매물이 아님(그 매물은 시간대로 신고한다),
 *   신규 고객 전용이면 그 고객이 그 샵 이력이 없을 때만(C-306)
 * - 시간대: 시간대 상세(getSlotWindow)가 그 고객에게 보여 주는 것
 * - 샵: 승인된 샵
 */
export async function readReportableTarget(
  db: DbReader,
  input: { target: ReportTarget; customerId: string; now: Date },
): Promise<ReportTargetRow | null> {
  const { target, customerId, now } = input;
  if (target.kind === 'slot') {
    const [row] = await db
      .select({ shopId: slots.shopId })
      .from(slots)
      .innerJoin(shops, eq(shops.id, slots.shopId))
      .where(
        and(
          eq(slots.id, target.id),
          customerVisibleShop(),
          isNull(slots.windowId),
          or(ne(slots.status, 'scheduled'), lte(slots.publishAt, now)),
          newCustomerOnlyVisible(customerId),
        ),
      )
      .limit(1);
    return row ? { shopId: row.shopId, slotId: target.id, windowId: null } : null;
  }
  if (target.kind === 'window') {
    const detail = await getSlotWindow(db, { windowId: target.id, customerId, now });
    return detail ? { shopId: detail.shop.shopId, slotId: null, windowId: target.id } : null;
  }
  const [shop] = await db
    .select({ id: shops.id })
    .from(shops)
    .where(and(eq(shops.id, target.id), customerVisibleShop()))
    .limit(1);
  return shop ? { shopId: shop.id, slotId: null, windowId: null } : null;
}

/**
 * 신고 한 줄을 넣는다. 같은 고객이 같은 대상을 이미 신고했으면(대상마다 unique) 넣지 않고 null.
 * 확인 중(open)으로 들어가고, 운영자 처리는 A-111이 한다
 */
export async function insertReport(
  db: DbWriter,
  input: ReportTargetRow & { customerId: string; reason: ReportReason; memo: string | null },
): Promise<{ reportId: string; createdAt: Date } | null> {
  const [row] = await db
    .insert(reports)
    .values({
      customerId: input.customerId,
      shopId: input.shopId,
      slotId: input.slotId,
      windowId: input.windowId,
      reason: input.reason,
      memo: input.memo,
    })
    .onConflictDoNothing()
    .returning({ reportId: reports.id, createdAt: reports.createdAt });
  return row ?? null;
}

/** 신고 한 줄이 그 대상의 신고인지. 샵 신고는 매물·시간대 신고가 아닌 줄만이다(고객 "신고함"과 운영자 처리가 같이 쓴다) */
export function reportTargetIs(target: ReportTarget): SQL {
  if (target.kind === 'slot') return eq(reports.slotId, target.id);
  if (target.kind === 'window') return eq(reports.windowId, target.id);
  return and(eq(reports.shopId, target.id), isNull(reports.slotId), isNull(reports.windowId))!;
}

/** 이 고객이 이 대상을 신고했는지(처리 상태와 상관없이). 샵 신고는 매물·시간대 신고와 따로 센다 */
export async function hasReport(
  db: DbReader,
  input: { customerId: string; target: ReportTarget },
): Promise<boolean> {
  const [row] = await db
    .select({ id: reports.id })
    .from(reports)
    .where(and(eq(reports.customerId, input.customerId), reportTargetIs(input.target)))
    .limit(1);
  return row !== undefined;
}
