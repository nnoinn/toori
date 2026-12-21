// 디자이너 계정은 자기 디자이너의 매물·예약만 다룬다(S-415 권한 표, MEMBER-06·07, 연결 32).
// requireMember·requireShopMember를 통과한 뒤 한 번 더 확인한다. 디자이너를 '정하지 않음'으로 둔 매물·예약은
// 누구 것인지 몰라서 디자이너 계정은 다루지 않고 원장님·매니저가 맡는다.

import 'server-only';

import { eq, type SQL, sql } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';

import type { MemberAuth } from './require';

/** 디자이너 확인에 쓰는 계정 값(requireMember가 돌려준 값을 그대로 넘긴다) */
export type DesignerScope = Pick<MemberAuth, 'role' | 'designerId'>;

/**
 * 매물·예약 한 건의 디자이너(designer_id, '정하지 않음'이면 null)를 이 계정이 다룰 수 있는지.
 * 예: if (!canHandleDesigner(auth.data, slot.designerId)) return fail('FORBIDDEN', AUTH_ERRORS.FORBIDDEN);
 */
export function canHandleDesigner(auth: DesignerScope, designerId: string | null): boolean {
  if (auth.role !== 'designer') return true;
  return designerId !== null && designerId === auth.designerId;
}

/**
 * 목록 조회의 where에 and(...)로 더하는 조건. 원장님·매니저는 undefined(샵 전체), 디자이너는 자기 디자이너 줄만.
 * 예: .where(and(eq(slots.shopId, auth.data.shopId), ownDesignerCondition(auth.data, slots.designerId)))
 */
export function ownDesignerCondition(
  auth: DesignerScope,
  designerId: AnyPgColumn,
): SQL | undefined {
  if (auth.role !== 'designer') return undefined;
  // 디자이너 계정은 DB가 디자이너를 꼭 채우게 한다(shop_members_staff_check). 비어 있으면 아무것도 보여 주지 않는다
  return auth.designerId === null ? sql`false` : eq(designerId, auth.designerId);
}
