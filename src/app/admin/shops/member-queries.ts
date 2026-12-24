// 운영자 샵 상세의 '연결된 계정' 칸(S-415, MEMBER-19) 읽기. 서버에서만 부른다.
// 지금 연결된 원장님·매니저·디자이너와 끝난 연결을 읽는다. 휴대폰 번호는 여기서 가려서 돌려주고, 전체는 [번호 보기]
// (users/contact-actions.ts의 revealShopMemberContact)로만 받는다. 읽기만 한다

import 'server-only';

import { and, asc, desc, eq, isNotNull, isNull, sql } from 'drizzle-orm';

import type { getDb } from '@/db';
import { designers, owners, shopMembers } from '@/db/schema';
import type { ShopActorRole, ShopMemberEndReason } from '@/db/schema/members';
import { maskPhone } from '@/lib/phone';

type DbReader = Pick<ReturnType<typeof getDb>, 'select'>;

/** 끝난 연결을 보여 주는 수(최근에 끝난 것부터) */
export const ENDED_MEMBER_LIMIT = 20;

export type ShopMemberRow = {
  memberId: string;
  name: string;
  role: ShopActorRole;
  designer: { id: string; name: string } | null;
  isManager: boolean;
  joinedAt: Date;
  /** 가린 휴대폰 번호. 탈퇴하고 30일이 지나 지웠으면(#154) null */
  maskedPhone: string | null;
};

export type EndedShopMemberRow = ShopMemberRow & { endedAt: Date; endReason: ShopMemberEndReason };

export type AdminShopMembers = {
  /** 지금 연결된 계정. 원장님이 맨 위, 나머지는 먼저 들어온 순 */
  active: ShopMemberRow[];
  /** 끝난 연결. 최근에 끝난 것부터 ENDED_MEMBER_LIMIT개까지 */
  ended: EndedShopMemberRow[];
  /** 끝난 연결 전체 수 */
  endedCount: number;
};

const MEMBER_FIELDS = {
  memberId: shopMembers.id,
  name: owners.name,
  phone: owners.phone,
  memberRole: shopMembers.role,
  isManager: shopMembers.isManager,
  designerId: designers.id,
  designerName: designers.name,
  joinedAt: shopMembers.joinedAt,
};

type MemberFields = {
  memberId: string;
  name: string;
  phone: string | null;
  memberRole: string;
  isManager: boolean;
  designerId: string | null;
  designerName: string | null;
  joinedAt: Date;
};

function toMemberRow(row: MemberFields): ShopMemberRow {
  return {
    memberId: row.memberId,
    name: row.name,
    role: row.memberRole === 'owner' ? 'owner' : row.isManager ? 'manager' : 'designer',
    designer:
      row.designerId !== null && row.designerName !== null
        ? { id: row.designerId, name: row.designerName }
        : null,
    isManager: row.isManager,
    joinedAt: row.joinedAt,
    maskedPhone: row.phone === null ? null : maskPhone(row.phone),
  };
}

/** 한 샵에 연결된 계정과 끝난 연결. 역할·매니저는 끝난 때의 값 그대로다 */
export async function selectAdminShopMembers(
  db: DbReader,
  shopId: string,
): Promise<AdminShopMembers> {
  const inShop = eq(shopMembers.shopId, shopId);
  const active = await db
    .select(MEMBER_FIELDS)
    .from(shopMembers)
    .innerJoin(owners, eq(owners.id, shopMembers.ownerId))
    .leftJoin(designers, eq(designers.id, shopMembers.designerId))
    .where(and(inShop, isNull(shopMembers.endedAt)))
    .orderBy(
      desc(sql`${shopMembers.role} = 'owner'`),
      asc(shopMembers.joinedAt),
      asc(shopMembers.id),
    );
  const ended = await db
    .select({
      ...MEMBER_FIELDS,
      endedAt: shopMembers.endedAt,
      endReason: shopMembers.endReason,
      total: sql<number>`count(*) over ()`.mapWith(Number),
    })
    .from(shopMembers)
    .innerJoin(owners, eq(owners.id, shopMembers.ownerId))
    .leftJoin(designers, eq(designers.id, shopMembers.designerId))
    .where(and(inShop, isNotNull(shopMembers.endedAt)))
    .orderBy(desc(shopMembers.endedAt), desc(shopMembers.id))
    .limit(ENDED_MEMBER_LIMIT);
  return {
    active: active.map(toMemberRow),
    ended: ended.map((row) => ({
      ...toMemberRow(row),
      // 끝난 시각과 이유는 늘 같이 있다(shop_members_ended_check)
      endedAt: row.endedAt as Date,
      endReason: row.endReason as ShopMemberEndReason,
    })),
    endedCount: ended[0]?.total ?? 0,
  };
}
