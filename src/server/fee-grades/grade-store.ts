// 샵의 수수료 등급 읽기 (X-210, 연결 39, #1203). 서버에서만 부른다.
// 시각(Date)은 sql`` 안에 직접 넣지 않고 lte·gt처럼 칸을 거쳐 넘긴다(postgres-js가 Date를 받지 않는다, #346).

import 'server-only';

import { and, desc, eq, gt, isNull, lte, or } from 'drizzle-orm';

import type { getDb } from '@/db';
import { shopFeeGrades } from '@/db/schema';
import type { FeeGrade, GrantedFeeGrade } from '@/db/schema/fee-grades';

export type ShopFeeGrade = {
  /** partner 파트너, standard 일반, excellent 우수 */
  grade: FeeGrade;
  /** 등급이 끝나는 때. 마지막 날의 다음 날 0시(한국 시간)라서 이 시각부터는 그 등급이 아니다. 끝나지 않는 등급(파트너·일반)은 null */
  endsAt: Date | null;
};

/**
 * at에 그 샵의 수수료 등급. 그때 살아 있던 기록이 없으면 일반이다.
 * 거둔 기록도 거두기 전 시각에는 그 등급이었던 것으로 본다. 그래서 등급을 거두기 직전에 결제한 예약을 조금 늦게 확정해도 결제한 때의 등급이 남는다.
 * 한 샵에 같은 때 살아 있는 등급은 하나뿐이지만(DB가 막는다), 거둔 기간과 겹치게 새로 준 등급이 있으면 거두지 않은 쪽을 쓴다
 */
export async function readShopFeeGrade(
  db: Pick<ReturnType<typeof getDb>, 'select'>,
  input: { shopId: string; at: Date },
): Promise<ShopFeeGrade> {
  const [row] = await db
    .select({ grade: shopFeeGrades.grade, endsAt: shopFeeGrades.endsAt })
    .from(shopFeeGrades)
    .where(
      and(
        eq(shopFeeGrades.shopId, input.shopId),
        lte(shopFeeGrades.startsAt, input.at),
        or(isNull(shopFeeGrades.endsAt), gt(shopFeeGrades.endsAt, input.at)),
        or(isNull(shopFeeGrades.revokedAt), gt(shopFeeGrades.revokedAt, input.at)),
      ),
    )
    // 내림차순에서는 비어 있는 값(거두지 않은 기록)이 먼저 온다
    .orderBy(desc(shopFeeGrades.revokedAt), desc(shopFeeGrades.createdAt))
    .limit(1);
  // DB의 check 제약이 파트너·우수만 허용한다
  return row
    ? { grade: row.grade as GrantedFeeGrade, endsAt: row.endsAt }
    : { grade: 'standard', endsAt: null };
}
