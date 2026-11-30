// 신고하기(C-311) 저장·조회. 매물·시간대 상세와 샵 프로필이 같이 쓴다. 서버에서만 부른다.
// 표는 reports(#616·#673, 0025). 같은 고객은 같은 대상(매물·시간대·샵)을 한 번만 신고한다(부분 unique, 처리된 뒤에도).
// 본인 고객 계정의 신고만 다룬다(X-102). customerId는 requireCustomer()·getCurrentAccount()에서 받은 값을 넘긴다.
// 함수 모양은 #684(연결 #23) 제안 그대로다. 저장을 누가 만들지는 #684에서 정한다

import 'server-only';

import { and, eq, gt, isNull, not, type SQL } from 'drizzle-orm';

import type { getDb } from '@/db';
import { type ReportReason, reports, shops, slots, slotWindows } from '@/db/schema';
import { newCustomerOnlyVisible } from '@/server/customers';
import { customerVisibleShop } from '@/server/shops/visibility';

import type { ReportTarget } from './report-rules';

type Db = Pick<ReturnType<typeof getDb>, 'select' | 'insert'>;

/** 신고 한 줄이 이 대상을 가리키는 조건. 샵 신고는 매물·시간대 칸이 빈 줄이다(매물 신고에도 shop_id가 있어서) */
function sameTarget(target: ReportTarget): SQL {
  switch (target.kind) {
    case 'slot':
      return eq(reports.slotId, target.id);
    case 'window':
      return eq(reports.windowId, target.id);
    case 'shop':
      return and(eq(reports.shopId, target.id), isNull(reports.slotId), isNull(reports.windowId))!;
  }
}

/** 이 대상을 신고했는지(상세 화면의 [신고] 자리) */
export async function hasReported(
  db: Db,
  customerId: string,
  target: ReportTarget,
): Promise<boolean> {
  const [row] = await db
    .select({ id: reports.id })
    .from(reports)
    .where(and(eq(reports.customerId, customerId), sameTarget(target)))
    .limit(1);
  return row !== undefined;
}

/**
 * 신고할 수 있는 대상의 샵 id. 없으면 null.
 * 그 고객이 상세를 볼 수 있는 것만 받는다: 승인된 샵, 게시 전이 아닌 매물·시간대, 신규 고객 전용은 서버 판별(C-306).
 * 예약됨·마감·완료 매물도 상세가 보이니 신고할 수 있다. 시간대는 가득 차도 막지 않는다(창을 연 사이에 차도 신고되게)
 */
async function reportableShopId(
  db: Db,
  customerId: string,
  target: ReportTarget,
  now: Date,
): Promise<string | null> {
  if (target.kind === 'shop') {
    const [row] = await db
      .select({ shopId: shops.id })
      .from(shops)
      .where(and(eq(shops.id, target.id), customerVisibleShop()))
      .limit(1);
    return row?.shopId ?? null;
  }
  if (target.kind === 'slot') {
    const [row] = await db
      .select({ shopId: slots.shopId })
      .from(slots)
      .innerJoin(shops, eq(shops.id, slots.shopId))
      .where(
        and(
          eq(slots.id, target.id),
          customerVisibleShop(),
          newCustomerOnlyVisible(customerId),
          not(and(eq(slots.status, 'scheduled'), gt(slots.publishAt, now))!),
        ),
      )
      .limit(1);
    return row?.shopId ?? null;
  }
  const [row] = await db
    .select({ shopId: slotWindows.shopId })
    .from(slotWindows)
    .innerJoin(shops, eq(shops.id, slotWindows.shopId))
    .where(
      and(
        eq(slotWindows.id, target.id),
        customerVisibleShop(),
        newCustomerOnlyVisible(customerId, {
          shopId: slotWindows.shopId,
          newCustomerOnly: slotWindows.newCustomerOnly,
        }),
        not(and(eq(slotWindows.status, 'scheduled'), gt(slotWindows.publishAt, now))!),
      ),
    )
    .limit(1);
  return row?.shopId ?? null;
}

export type ReportInsert = {
  customerId: string;
  target: ReportTarget;
  reason: ReportReason;
  /** 앞뒤 공백을 뺀 메모. 없으면 null(기타는 꼭 있다, 저장 함수가 먼저 본다) */
  memo: string | null;
  now: Date;
};

export type ReportInsertResult =
  | { ok: true; reportId: string; createdAt: Date }
  | { ok: false; code: 'TARGET_NOT_FOUND' | 'ALREADY_REPORTED' };

/**
 * 신고를 남긴다. 매물·시간대 신고는 그 샵을 shop_id에 같이 채워 샵별로 모아 본다.
 * 신고할 수 없는 대상이면 TARGET_NOT_FOUND, 같은 대상을 이미 신고했으면(부분 unique) ALREADY_REPORTED
 */
export async function insertReport(db: Db, input: ReportInsert): Promise<ReportInsertResult> {
  const shopId = await reportableShopId(db, input.customerId, input.target, input.now);
  if (!shopId) return { ok: false, code: 'TARGET_NOT_FOUND' };
  const [row] = await db
    .insert(reports)
    .values({
      customerId: input.customerId,
      shopId,
      slotId: input.target.kind === 'slot' ? input.target.id : null,
      windowId: input.target.kind === 'window' ? input.target.id : null,
      reason: input.reason,
      memo: input.memo,
    })
    // 같은 대상을 다시 신고하면 unique 제약에 걸려 아무것도 남기지 않는다(동시에 두 번 눌러도 한 줄)
    .onConflictDoNothing()
    .returning({ id: reports.id, createdAt: reports.createdAt });
  return row
    ? { ok: true, reportId: row.id, createdAt: row.createdAt }
    : { ok: false, code: 'ALREADY_REPORTED' };
}
