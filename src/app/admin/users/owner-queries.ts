// 운영자 원장님 회원 상세(A-102, #1075) 읽기. 화면(page)이 ensureAdminPage()로 관리자를 확인한 뒤 부른다. 읽기만 한다.
// 원장님 쪽 계정은 샵 주인(원장님), 초대로 연결된 디자이너·매니저(S-415), 샵이 없는 계정이 있다.
// 연락처는 여기서 가려서 돌려주고, 전체는 [번호 보기](contact-actions.ts의 revealOwnerContact)로만 받는다

import 'server-only';

import { and, count, desc, eq, isNotNull, isNull } from 'drizzle-orm';

import type { getDb } from '@/db';
import {
  designers,
  owners,
  profiles,
  shopMembers,
  shops,
  type ShopStatus,
  slots,
} from '@/db/schema';
import type { ShopActorRole, ShopMemberEndReason } from '@/db/schema/members';
import { maskEmail } from '@/lib/email';
import { maskPhone } from '@/lib/phone';
import { ownerListedSlot } from '@/server/slots/visibility';

type DbReader = Pick<ReturnType<typeof getDb>, 'select'>;

/** 샵에서의 역할. memberRoleLabel(원장님 화면 '디자이너·매니저 계정')에 그대로 넘긴다 */
type OwnerMembership = {
  role: ShopActorRole;
  designer: { id: string; name: string } | null;
  isManager: boolean;
};

export type OwnerDetailShop = OwnerMembership & {
  shopId: string;
  shopName: string;
  shopStatus: ShopStatus;
  category: string;
  /** 디자이너·매니저가 이 샵에 들어온 때. 원장님은 샵을 직접 만들어서 null */
  joinedAt: Date | null;
  /** 샵에 올린 매물 수. 회원 목록의 '매물'과 같이 센다(ownerListedSlot). 디자이너·매니저는 샵 전체 수라서 null */
  slotCount: number | null;
};

export type OwnerEndedConnection = OwnerMembership & {
  memberId: string;
  shopId: string;
  shopName: string;
  joinedAt: Date;
  endedAt: Date;
  endReason: ShopMemberEndReason;
};

export type OwnerDetail = {
  ownerId: string;
  name: string;
  /** 가린 연락처. 탈퇴하고 30일이 지나 지웠으면(#154) '-' */
  maskedPhone: string;
  maskedEmail: string;
  createdAt: Date;
  withdrawnAt: Date | null;
  /** 원장님이면 자기 샵(탈퇴한 샵 포함), 디자이너·매니저면 지금 연결된 샵. 없으면 null */
  shop: OwnerDetailShop | null;
  /** 디자이너·매니저로 연결됐다가 끝난 샵. 최근에 끝난 것부터 */
  ended: OwnerEndedConnection[];
};

const MEMBERSHIP_FIELDS = {
  isManager: shopMembers.isManager,
  designerId: designers.id,
  designerName: designers.name,
  joinedAt: shopMembers.joinedAt,
};

function staffMembership(row: {
  isManager: boolean;
  designerId: string | null;
  designerName: string | null;
}): OwnerMembership {
  return {
    role: row.isManager ? 'manager' : 'designer',
    designer:
      row.designerId !== null && row.designerName !== null
        ? { id: row.designerId, name: row.designerName }
        : null,
    isManager: row.isManager,
  };
}

/** 원장님 회원 상세. 없는 계정이면 null */
export async function selectOwnerDetail(
  db: DbReader,
  ownerId: string,
): Promise<OwnerDetail | null> {
  const [owner] = await db
    .select({
      ownerId: owners.id,
      name: owners.name,
      phone: owners.phone,
      email: profiles.email,
      createdAt: owners.createdAt,
      withdrawnAt: owners.withdrawnAt,
    })
    .from(owners)
    .innerJoin(profiles, eq(profiles.id, owners.userId))
    .where(eq(owners.id, ownerId));
  if (!owner) return null;

  const { phone, email, ...info } = owner;
  return {
    ...info,
    maskedPhone: maskPhone(phone),
    maskedEmail: maskEmail(email),
    shop: (await selectOwnShop(db, ownerId)) ?? (await selectStaffShop(db, ownerId)),
    ended: await selectEndedConnections(db, ownerId),
  };
}

/** 이 계정이 원장님인 샵 */
async function selectOwnShop(db: DbReader, ownerId: string): Promise<OwnerDetailShop | null> {
  const [shop] = await db
    .select({
      shopId: shops.id,
      shopName: shops.name,
      shopStatus: shops.status,
      category: shops.category,
    })
    .from(shops)
    .where(eq(shops.ownerId, ownerId));
  if (!shop) return null;
  const [{ slotCount }] = await db
    .select({ slotCount: count() })
    .from(slots)
    .where(and(eq(slots.shopId, shop.shopId), ownerListedSlot()));
  return {
    ...shop,
    // DB의 check 제약이 정해 둔 상태만 허용한다
    shopStatus: shop.shopStatus as ShopStatus,
    role: 'owner',
    designer: null,
    isManager: false,
    joinedAt: null,
    slotCount,
  };
}

/** 디자이너·매니저로 지금 연결된 샵. 한 계정은 한 번에 샵 하나에만 연결된다(S-415) */
async function selectStaffShop(db: DbReader, ownerId: string): Promise<OwnerDetailShop | null> {
  const [row] = await db
    .select({
      shopId: shops.id,
      shopName: shops.name,
      shopStatus: shops.status,
      category: shops.category,
      ...MEMBERSHIP_FIELDS,
    })
    .from(shopMembers)
    .innerJoin(shops, eq(shops.id, shopMembers.shopId))
    .leftJoin(designers, eq(designers.id, shopMembers.designerId))
    .where(
      and(
        eq(shopMembers.ownerId, ownerId),
        eq(shopMembers.role, 'staff'),
        isNull(shopMembers.endedAt),
      ),
    );
  if (!row) return null;
  return {
    shopId: row.shopId,
    shopName: row.shopName,
    shopStatus: row.shopStatus as ShopStatus,
    category: row.category,
    ...staffMembership(row),
    joinedAt: row.joinedAt,
    slotCount: null,
  };
}

async function selectEndedConnections(
  db: DbReader,
  ownerId: string,
): Promise<OwnerEndedConnection[]> {
  const rows = await db
    .select({
      memberId: shopMembers.id,
      shopId: shops.id,
      shopName: shops.name,
      endedAt: shopMembers.endedAt,
      endReason: shopMembers.endReason,
      ...MEMBERSHIP_FIELDS,
    })
    .from(shopMembers)
    .innerJoin(shops, eq(shops.id, shopMembers.shopId))
    .leftJoin(designers, eq(designers.id, shopMembers.designerId))
    .where(
      and(
        eq(shopMembers.ownerId, ownerId),
        eq(shopMembers.role, 'staff'),
        isNotNull(shopMembers.endedAt),
      ),
    )
    .orderBy(desc(shopMembers.endedAt), desc(shopMembers.id));
  return rows.map((row) => ({
    memberId: row.memberId,
    shopId: row.shopId,
    shopName: row.shopName,
    ...staffMembership(row),
    joinedAt: row.joinedAt,
    // 끝난 시각과 이유는 늘 같이 있다(shop_members_ended_check)
    endedAt: row.endedAt as Date,
    endReason: row.endReason as ShopMemberEndReason,
  }));
}
