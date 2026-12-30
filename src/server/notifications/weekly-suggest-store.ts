// 주간 매물 등록 권유 알림(S-411, 연결 25 #626)에 쓸 샵과 지난주 판매 읽기. 서버에서만 부른다.
// 권유 계산 자체는 정민석 suggestWeeklySlots(@/features/weekly-suggest/weekly-suggest-store)가 한다.

import 'server-only';

import { and, asc, eq, gt, gte, isNull, lt, ne, sql } from 'drizzle-orm';

import type { getDb } from '@/db';
import { owners, reservations, shops, slots } from '@/db/schema';

type Db = Pick<ReturnType<typeof getDb>, 'select'>;

/** 알림을 받을 샵. 받는 사람은 원장님·매니저다(readShopRecipients, S-415) */
export type WeeklySuggestShop = { shopId: string };

/**
 * 권유 알림을 받을 샵: 승인된 샵이고, 원장님이 탈퇴하지 않았고, 운영자 게시 멈춤(#472) 중이 아닌 샵.
 * 게시 멈춤 중이면 새 매물을 올릴 수 없어서 보내지 않는다. 탈퇴한 원장님의 샵은 상태가 withdrawn이라 승인 조건에서 빠지지만 계정도 같이 본다.
 * id 순서로 모두 읽는다. after가 있으면 그 샵 다음부터 읽는다(앞 차례가 마지막으로 본 샵, NOTI-30)
 */
export async function readWeeklySuggestShops(
  db: Db,
  after: string | null = null,
): Promise<WeeklySuggestShop[]> {
  return db
    .select({ shopId: shops.id })
    .from(shops)
    .innerJoin(owners, eq(owners.id, shops.ownerId))
    .where(
      and(
        eq(shops.status, 'approved'),
        isNull(shops.publishPausedAt),
        isNull(owners.withdrawnAt),
        after === null ? undefined : gt(shops.id, after),
      ),
    )
    .orderBy(asc(shops.id));
}

/** 지난주 판매 한 줄(알림 문구): 예약 수와 판매가 합(원) */
export type WeeklySales = { count: number; amount: number };

/**
 * 기간 [from, to)에 시작한 그 샵 매물의 예약 중 취소·무효가 아닌 것의 수와 판매가 합.
 * 노쇼는 정산에 들어가서 판매로 센다. 시간대 안에서 손님이 만든 매물도 같은 매물 줄이라 같이 센다.
 * 정민석 selectSoldSlots(지난 4주 판매)와 같은 기준이다(#626 4장)
 */
export async function readWeeklySales(
  db: Db,
  input: { shopId: string; from: Date; to: Date },
): Promise<WeeklySales> {
  const [row] = await db
    .select({
      count: sql<number>`count(*)::int`,
      amount: sql<number>`coalesce(sum(${slots.salePrice}), 0)::int`,
    })
    .from(slots)
    .innerJoin(reservations, eq(reservations.slotId, slots.id))
    .where(
      and(
        eq(slots.shopId, input.shopId),
        gte(slots.startAt, input.from),
        lt(slots.startAt, input.to),
        ne(reservations.status, 'cancelled'),
        isNull(reservations.voidedAt),
      ),
    );
  return { count: row?.count ?? 0, amount: row?.amount ?? 0 };
}
