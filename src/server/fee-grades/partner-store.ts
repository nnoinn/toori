// 파트너 저절로 주기 (X-210, #1203). 서버에서만 부른다.
// 매물은 게시 시각이 지나면 저절로 게시중이 되어서, 게시되는 순간에 도는 코드가 없다. 그래서 두 곳에서 준다:
// - 5분마다 도는 리마인드 작업이 조건을 채운 샵을 모두 찾아 준다(grantDuePartners)
// - 그보다 예약이 먼저 확정되면 확정하는 자리에서 준다(grantPartnerIfDue)
// 기간 안인지는 작업이 돈 때가 아니라 매물의 게시 시각으로 본다. 그래서 기간이 끝난 뒤에 돌아도 마지막 날 올린 샵을 놓치지 않고,
// "기간이 끝난 날 모든 샵을 한 번 더 확인"도 이 작업으로 된다. 첫 게시가 기간 안이면 가입도 기간 안이라 가입한 날은 따로 보지 않는다.

import 'server-only';

import { and, asc, eq, exists, gt, isNull, lt, lte, notExists, or, type SQL } from 'drizzle-orm';

import type { getDb } from '@/db';
import { shopFeeGrades, shops, slots, slotWindows } from '@/db/schema';
import { partnerPeriodEndsAt, PLATFORM_FEE_LAUNCH_DATE } from '@/server/policy';
import { lockShopRow } from '@/server/slots/same-time';

type Db = ReturnType<typeof getDb>;
type DbWriter = Pick<Db, 'select' | 'insert' | 'update'>;

/** 테스트에서 런칭일이 정해진 뒤의 모습을 볼 때만 넘긴다 */
type LaunchOption = { launchDate?: string | null };

/** 살아 있던 다른 등급을 거두고 파트너로 바꿀 때 남기는 사유. 운영자 화면의 지난 기록에 그대로 보인다(A-118) */
export const PARTNER_REPLACED_REASON = '파트너 조건을 채워 파트너로 바뀜';

/** now까지 손님에게 한 번이라도 보인 것. 게시되기 전에 마감한 것은 빼고, 게시된 뒤 마감하거나 취소된 것은 넣는다 */
function wasPublished(table: typeof slots | typeof slotWindows, now: Date): SQL | undefined {
  return and(
    lte(table.publishAt, now),
    or(isNull(table.closedAt), gt(table.closedAt, table.publishAt)),
  );
}

/** 손님이 [예약하기]로 만든 시간대 안의 칸은 시간대가 이미 세어지므로 한 시술 매물만 본다 */
const singleSlot = isNull(slots.windowId);

/** 그 샵의 매물(한 시술 매물과 시간대 매물)이 처음 게시된 때. 아직 없으면 null */
async function readFirstPublishedAt(
  db: Pick<Db, 'select'>,
  { shopId, now }: { shopId: string; now: Date },
): Promise<Date | null> {
  const [slot] = await db
    .select({ at: slots.publishAt })
    .from(slots)
    .where(and(eq(slots.shopId, shopId), singleSlot, wasPublished(slots, now)))
    .orderBy(asc(slots.publishAt))
    .limit(1);
  const [window] = await db
    .select({ at: slotWindows.publishAt })
    .from(slotWindows)
    .where(and(eq(slotWindows.shopId, shopId), wasPublished(slotWindows, now)))
    .orderBy(asc(slotWindows.publishAt))
    .limit(1);
  if (!slot || !window) return slot?.at ?? window?.at ?? null;
  return slot.at < window.at ? slot.at : window.at;
}

/** 파트너 기록이 한 번이라도 있는지(거둔 것 포함). 있으면 저절로는 다시 주지 않는다 */
export async function hasPartnerRecord(db: Pick<Db, 'select'>, shopId: string): Promise<boolean> {
  const [record] = await db
    .select({ id: shopFeeGrades.id })
    .from(shopFeeGrades)
    .where(and(eq(shopFeeGrades.shopId, shopId), eq(shopFeeGrades.grade, 'partner')))
    .limit(1);
  return record !== undefined;
}

/**
 * 그 샵이 조건을 채웠으면 파트너로 기록하고 true. 부르는 쪽이 샵 줄을 먼저 잠근다(작업과 결제 확정이 겹쳐도 한 번만 기록된다).
 * 파트너 기록이 한 번이라도 있으면 다시 주지 않는다: 약관을 어겨 거둔 샵이 저절로 되살아나지 않게 하고, 다시 주는 것은 운영자만 한다.
 * 살아 있거나 미리 준 다른 등급(우수)은 거두고 바꾼다. 시작은 처음 게시된 때라서, 그 사이에 결제한 예약을 늦게 확정해도 파트너다
 */
export async function grantPartnerIfDue(
  tx: DbWriter,
  input: { shopId: string; now: Date },
  { launchDate = PLATFORM_FEE_LAUNCH_DATE }: LaunchOption = {},
): Promise<boolean> {
  if (await hasPartnerRecord(tx, input.shopId)) return false;
  const firstPublishedAt = await readFirstPublishedAt(tx, input);
  const periodEndsAt = partnerPeriodEndsAt(launchDate);
  if (!firstPublishedAt || (periodEndsAt && firstPublishedAt >= periodEndsAt)) return false;

  await tx
    .update(shopFeeGrades)
    .set({ revokedAt: input.now, revokeReason: PARTNER_REPLACED_REASON })
    .where(
      and(
        eq(shopFeeGrades.shopId, input.shopId),
        isNull(shopFeeGrades.revokedAt),
        or(isNull(shopFeeGrades.endsAt), gt(shopFeeGrades.endsAt, firstPublishedAt)),
      ),
    );
  await tx
    .insert(shopFeeGrades)
    .values({ shopId: input.shopId, grade: 'partner', startsAt: firstPublishedAt });
  return true;
}

export type PartnerGrantSummary = {
  /** 파트너로 기록한 샵 수 */
  granted: number;
  /** 기록하지 못한 샵 수. 5분 뒤 다시 한다 */
  failed: number;
};

/**
 * 조건을 채웠는데 파트너 기록이 없는 샵을 모두 찾아 파트너로 기록한다. 샵 수로 자르지 않는다(OPS-47).
 * 샵마다 따로 저장해서 하나가 실패해도 나머지는 하고, 중간에 끊기면 다음 실행이 남은 샵을 한다.
 * 승인된 샵만 본다. 업종을 바꿔 다시 심사받는 샵은 손님에게 보이지 않으므로 승인된 뒤에 준다(게시 시각으로 보므로 늦어도 같다)
 */
export async function grantDuePartners(
  db: Db,
  now: Date,
  { launchDate = PLATFORM_FEE_LAUNCH_DATE }: LaunchOption = {},
): Promise<PartnerGrantSummary> {
  const periodEndsAt = partnerPeriodEndsAt(launchDate);
  const inPeriod = (table: typeof slots | typeof slotWindows) =>
    and(
      eq(table.shopId, shops.id),
      wasPublished(table, now),
      periodEndsAt ? lt(table.publishAt, periodEndsAt) : undefined,
    );
  const due = await db
    .select({ id: shops.id })
    .from(shops)
    .where(
      and(
        eq(shops.status, 'approved'),
        notExists(
          db
            .select({ id: shopFeeGrades.id })
            .from(shopFeeGrades)
            .where(and(eq(shopFeeGrades.shopId, shops.id), eq(shopFeeGrades.grade, 'partner'))),
        ),
        or(
          exists(
            db
              .select({ id: slots.id })
              .from(slots)
              .where(and(inPeriod(slots), singleSlot)),
          ),
          exists(db.select({ id: slotWindows.id }).from(slotWindows).where(inPeriod(slotWindows))),
        ),
      ),
    )
    .orderBy(asc(shops.createdAt), asc(shops.id));

  const summary: PartnerGrantSummary = { granted: 0, failed: 0 };
  for (const { id: shopId } of due) {
    try {
      const granted = await db.transaction(async (tx) => {
        await lockShopRow(tx, shopId);
        return grantPartnerIfDue(tx, { shopId, now }, { launchDate });
      });
      if (granted) summary.granted += 1;
    } catch (error) {
      summary.failed += 1;
      console.error(
        '[fee-grades] 파트너 기록 실패:',
        shopId,
        error instanceof Error ? error.name : 'unknown',
      );
    }
  }
  return summary;
}
