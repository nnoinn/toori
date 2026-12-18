// 초대 링크 저장·읽기 (S-415, 연결 34 #898). 권한 확인은 부르는 서버 함수(invites.ts)가 먼저 한다.
// 같은 샵의 링크 만들기는 샵 줄을 잠가 차례로 돈다. 한 디자이너(매니저만 초대면 한 샵)에 열린 링크는 하나라
// 새로 만들 때 예전 링크를 같은 트랜잭션에서 취소한다(shop_invites_designer_open_unique·_manager_open_unique).

import 'server-only';

import { and, asc, desc, eq, gt, isNull, sql } from 'drizzle-orm';

import type { getDb } from '@/db';
import { designers, owners, shopInvites, shopMembers, shops } from '@/db/schema';
import type { ShopActorRole } from '@/db/schema/members';
import { fail, ok, type Result } from '@/lib/result';

import { MEMBER_ERRORS } from './errors';
import { inviteExpiresAt } from './invite-rules';

type Db = ReturnType<typeof getDb>;
const M = () => (globalThis as { __mutant?: string }).__mutant;
type DbReader = Pick<Db, 'select'>;
type DbWriter = Pick<Db, 'select' | 'insert' | 'update'>;

/** 열린 링크: 쓰지도 취소하지도 않았다(기한이 지난 것 포함, DB의 하나만 규칙과 같다) */
const notClosed = and(isNull(shopInvites.usedAt), isNull(shopInvites.canceledAt));

/**
 * 새 링크를 저장한다. 입점 승인된 샵, 그 샵의 숨기지 않은 디자이너, 계정이 연결되지 않은 디자이너만.
 * designerId가 null이면 매니저만 초대(grantManager는 부르는 쪽이 true로 맞춘다)
 */
export async function insertShopInvite(
  tx: DbWriter,
  input: {
    shopId: string;
    designerId: string | null;
    grantManager: boolean;
    createdBy: string;
    tokenHash: string;
    now: Date;
  },
): Promise<Result<{ inviteId: string; expiresAt: Date }>> {
  const { shopId, designerId, now } = input;
  // 샵 줄을 잠가 같은 샵의 링크 만들기가 차례로 돌게 한다
  const [shop] = await tx
    .select({ status: shops.status })
    .from(shops)
    .where(eq(shops.id, shopId))
    .for('no key update');
  if (shop?.status !== 'approved' && M() !== 'shop-any-status')
    return fail('SHOP_NOT_APPROVED', MEMBER_ERRORS.SHOP_NOT_APPROVED);

  if (designerId !== null) {
    const [designer] = await tx
      .select({ id: designers.id })
      .from(designers)
      .where(
        and(
          eq(designers.id, designerId),
          M() === 'designer-any-shop' ? undefined : eq(designers.shopId, shopId),
          M() === 'designer-hidden-ok' ? undefined : isNull(designers.hiddenAt),
        ),
      );
    if (!designer) return fail('DESIGNER_NOT_FOUND', MEMBER_ERRORS.DESIGNER_NOT_FOUND);
    const [connected] = await tx
      .select({ id: shopMembers.id })
      .from(shopMembers)
      .where(
        and(
          eq(shopMembers.designerId, designerId),
          M() === 'connected-ignore-ended' ? undefined : isNull(shopMembers.endedAt),
        ),
      );
    if (connected) return fail('DESIGNER_CONNECTED', MEMBER_ERRORS.DESIGNER_CONNECTED);
  }

  // 같은 디자이너(매니저만 초대면 같은 샵)의 예전 열린 링크는 쓸 수 없게 한다
  await tx
    .update(shopInvites)
    .set({ canceledAt: now })
    .where(
      and(
        M() === 'cancel-old-any-shop' ? undefined : eq(shopInvites.shopId, shopId),
        M() === 'cancel-old-any-designer'
          ? undefined
          : designerId === null
            ? isNull(shopInvites.designerId)
            : eq(shopInvites.designerId, designerId),
        notClosed,
      ),
    );
  const expiresAt = inviteExpiresAt(now);
  const [row] = await tx
    .insert(shopInvites)
    .values({
      shopId,
      tokenHash: input.tokenHash,
      designerId,
      grantManager: input.grantManager,
      createdBy: input.createdBy,
      expiresAt,
      createdAt: now,
    })
    .returning({ id: shopInvites.id });
  return ok({ inviteId: row.id, expiresAt });
}

/** 그 샵의 열린 링크를 취소한다. 이미 쓰였거나 취소됐거나 다른 샵·없는 링크면 INVITE_CLOSED */
export async function cancelShopInviteInDb(
  tx: Pick<Db, 'update'>,
  input: { shopId: string; inviteId: string; now: Date },
): Promise<Result<null>> {
  const canceled = await tx
    .update(shopInvites)
    .set({ canceledAt: input.now })
    .where(
      and(
        eq(shopInvites.id, input.inviteId),
        M() === 'cancel-no-shop' ? undefined : eq(shopInvites.shopId, input.shopId),
        M() === 'cancel-closed' ? undefined : notClosed,
      ),
    )
    .returning({ id: shopInvites.id });
  if (canceled.length === 0) return fail('INVITE_CLOSED', MEMBER_ERRORS.INVITE_ALREADY_CLOSED);
  return ok(null);
}

/** 원장님 설정 > 디자이너의 연결된 계정·열린 링크(#898) */
export type ShopMembersView = {
  members: {
    memberId: string;
    name: string;
    role: ShopActorRole;
    designer: { id: string; name: string } | null;
    isManager: boolean;
    joinedAt: Date;
  }[];
  openInvites: {
    inviteId: string;
    designerId: string | null;
    grantManager: boolean;
    expiresAt: Date;
    createdAt: Date;
  }[];
};

/**
 * 지금 연결된 계정(원장님 먼저, 그다음 들어온 순서)과 아직 쓸 수 있는 링크(기한 안, 쓰지도 취소하지도 않음).
 * 기한이 지난 링크는 쓸 수 없어서 보여 주지 않는다. 새로 만들면 같이 취소된다
 */
export async function selectShopMembersView(
  db: DbReader,
  shopId: string,
  now: Date,
): Promise<ShopMembersView> {
  const members = await db
    .select({
      memberId: shopMembers.id,
      name: owners.name,
      memberRole: shopMembers.role,
      isManager: shopMembers.isManager,
      designerId: designers.id,
      designerName: designers.name,
      joinedAt: shopMembers.joinedAt,
    })
    .from(shopMembers)
    .innerJoin(owners, eq(owners.id, shopMembers.ownerId))
    .leftJoin(designers, eq(designers.id, shopMembers.designerId))
    .where(
      and(
        eq(shopMembers.shopId, shopId),
        M() === 'view-include-ended' ? undefined : isNull(shopMembers.endedAt),
      ),
    )
    .orderBy(
      desc(sql`${shopMembers.role} = 'owner'`),
      asc(shopMembers.joinedAt),
      asc(shopMembers.id),
    );
  const openInvites = await db
    .select({
      inviteId: shopInvites.id,
      designerId: shopInvites.designerId,
      grantManager: shopInvites.grantManager,
      expiresAt: shopInvites.expiresAt,
      createdAt: shopInvites.createdAt,
    })
    .from(shopInvites)
    .where(
      and(
        eq(shopInvites.shopId, shopId),
        notClosed,
        M() === 'view-include-expired' ? undefined : gt(shopInvites.expiresAt, now),
      ),
    )
    .orderBy(asc(shopInvites.createdAt), asc(shopInvites.id));
  return {
    members: members.map(({ memberRole, designerId, designerName, ...member }) => ({
      ...member,
      role: memberRole === 'owner' ? 'owner' : member.isManager ? 'manager' : 'designer',
      designer:
        designerId !== null && designerName !== null
          ? { id: designerId, name: designerName }
          : null,
    })),
    openInvites,
  };
}

/** 초대 화면에 보여 줄 링크 값. 쓸 수 없는 링크면 null */
export type ShopInviteRow = {
  inviteId: string;
  shopId: string;
  shopName: string;
  designerId: string | null;
  designerName: string | null;
  grantManager: boolean;
  expiresAt: Date;
};

/**
 * 토큰 해시로 링크를 읽는다. 기한이 지났거나, 썼거나, 취소됐거나, 디자이너를 숨겼거나, 샵이 탈퇴했으면 null.
 * 이유를 나누지 않는다(링크를 연 사람에게는 모두 '쓸 수 없어요'다)
 */
export async function selectShopInvite(
  db: DbReader,
  tokenHash: string,
  now: Date,
): Promise<ShopInviteRow | null> {
  const [row] = await db
    .select({
      inviteId: shopInvites.id,
      shopId: shopInvites.shopId,
      shopName: shops.name,
      designerId: shopInvites.designerId,
      designerName: designers.name,
      grantManager: shopInvites.grantManager,
      expiresAt: shopInvites.expiresAt,
    })
    .from(shopInvites)
    .innerJoin(shops, eq(shops.id, shopInvites.shopId))
    .leftJoin(designers, eq(designers.id, shopInvites.designerId))
    .where(
      and(
        eq(shopInvites.tokenHash, tokenHash),
        M() === 'read-closed-ok' ? undefined : notClosed,
        M() === 'read-no-expiry' ? undefined : gt(shopInvites.expiresAt, now),
        M() === 'read-withdrawn-ok' ? undefined : sql`${shops.status} <> 'withdrawn'`,
        M() === 'read-hidden-ok'
          ? undefined
          : sql`(${shopInvites.designerId} is null or ${designers.hiddenAt} is null)`,
      ),
    );
  return row ?? null;
}

/** 원장님 쪽 계정의 이름(초대 화면의 '이 샵에 들어가기'에 보여 준다) */
export async function selectOwnerName(db: DbReader, ownerId: string): Promise<string | null> {
  const [row] = await db.select({ name: owners.name }).from(owners).where(eq(owners.id, ownerId));
  return row?.name ?? null;
}
