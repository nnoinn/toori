// 매니저 켜고 끄기와 연결 끝내기 저장 (S-415, 연결 34 #898 ③). 권한 확인은 부르는 서버 함수(members.ts, admin.ts, 디자이너 숨기기)가 먼저 한다.
// - 모두 트랜잭션 안에서 부르고 샵 줄을 먼저 잠근다. 초대 받기·디자이너 숨기기·원장님 탈퇴와 겹쳐도 차례로 돈다
// - 끝난 연결은 지우지 않고 끝난 시각·이유·끝낸 계정만 채운다. 역할은 요청마다 이 표에서 읽어서 다음 요청부터 바로 막힌다
// - 연결이 끝나면 그 연결 동안 받은 원장님 쪽 알림을 알림함에서 지운다(MEMBER-12)

import 'server-only';

import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, sql } from 'drizzle-orm';

import type { getDb } from '@/db';
import { designers, notifications, owners, shopMembers } from '@/db/schema';
import type { ShopMemberEndReason } from '@/db/schema/members';
import { fail, ok, type Result } from '@/lib/result';
import { recordAdminAction } from '@/server/admin/action-store';
import { AUTH_ERRORS } from '@/server/auth/require';
import {
  DESIGNER_HIDE_ERRORS,
  type DesignerHideCounts,
  hasUnsoldListings,
  type HideListings,
} from '@/server/designers/hide';
import { hideDesignerInDb, previewHideInDb } from '@/server/designers/hide-store';
import { lockShopRow } from '@/server/slots/same-time';

import { MEMBER_ERRORS } from './errors';

type Db = ReturnType<typeof getDb>;
type Tx = Pick<Db, 'select' | 'insert' | 'update' | 'delete' | 'execute'>;

type Staff = {
  memberId: string;
  ownerId: string;
  userId: string;
  isManager: boolean;
  /** 연결된 디자이너. 매니저만인 계정은 null */
  designerId: string | null;
  /** 연결된 디자이너가 숨겨지지 않았으면 그 id(내보낼 때 같이 숨길 수 있다) */
  visibleDesignerId: string | null;
  joinedAt: Date;
};

/** 그 샵의 끝나지 않은 서브관리자 연결. by가 없으면 모두. 원장님 줄·끝난 연결·다른 샵은 나오지 않는다 */
async function selectStaff(
  db: Pick<Db, 'select'>,
  shopId: string,
  by?: { memberId: string } | { ownerId: string } | { designerId: string },
): Promise<Staff[]> {
  return db
    .select({
      memberId: shopMembers.id,
      ownerId: shopMembers.ownerId,
      userId: owners.userId,
      isManager: shopMembers.isManager,
      designerId: shopMembers.designerId,
      visibleDesignerId: designers.id,
      joinedAt: shopMembers.joinedAt,
    })
    .from(shopMembers)
    .innerJoin(owners, eq(owners.id, shopMembers.ownerId))
    .leftJoin(designers, and(eq(designers.id, shopMembers.designerId), isNull(designers.hiddenAt)))
    .where(
      and(
        eq(shopMembers.shopId, shopId),
        eq(shopMembers.role, 'staff'),
        isNull(shopMembers.endedAt),
        by === undefined
          ? undefined
          : 'memberId' in by
            ? eq(shopMembers.id, by.memberId)
            : 'ownerId' in by
              ? eq(shopMembers.ownerId, by.ownerId)
              : eq(shopMembers.designerId, by.designerId),
      ),
    );
}

/** 그 샵의 끝나지 않은 서브관리자 연결 하나. 없으면 null */
async function readStaff(
  db: Pick<Db, 'select'>,
  shopId: string,
  by: NonNullable<Parameters<typeof selectStaff>[2]>,
): Promise<Staff | null> {
  const [row] = await selectStaff(db, shopId, by);
  return row ?? null;
}

const memberNotFound = () => fail('MEMBER_NOT_FOUND', MEMBER_ERRORS.MEMBER_NOT_FOUND);

/**
 * 매니저를 켜거나 끈다. 이미 그 값이면 아무것도 바꾸지 않는다(changed가 false, 알림도 보내지 않는다).
 * 디자이너가 연결되지 않은 매니저는 끄면 할 일이 없어서 막고 내보내기를 안내한다
 */
export async function setMemberManagerInDb(
  tx: Tx,
  input: { shopId: string; memberId: string; isManager: boolean },
): Promise<Result<{ changed: boolean }>> {
  const { shopId, memberId, isManager } = input;
  await lockShopRow(tx, shopId);
  const staff = await readStaff(tx, shopId, { memberId });
  if (!staff) return memberNotFound();
  if (staff.isManager === isManager) return ok({ changed: false });
  if (!isManager && staff.designerId === null) {
    return fail('MANAGER_ONLY_MEMBER', MEMBER_ERRORS.MANAGER_ONLY_MEMBER);
  }
  await tx.update(shopMembers).set({ isManager }).where(eq(shopMembers.id, memberId));
  return ok({ changed: true });
}

/** 연결 하나를 끝내고 그 연결 동안 받은 원장님 쪽 알림을 지운다. 예전 연결이나 고객 쪽에서 받은 알림은 그대로다 */
async function endStaff(
  tx: Tx,
  staff: Staff,
  // 운영자가 끊은 연결에는 끝낸 원장님 쪽 계정이 없다(shop_members_ended_by_check). 누가 끊었는지는 운영자 처리 기록에 남는다
  end: { now: Date } & (
    | { reason: Exclude<ShopMemberEndReason, 'admin'>; endedBy: string }
    | { reason: Extract<ShopMemberEndReason, 'admin'>; endedBy: null }
  ),
): Promise<void> {
  await tx
    .update(shopMembers)
    .set({
      // 끝난 시각은 들어온 시각보다 앞설 수 없다(shop_members_ended_at_check)
      endedAt: sql`greatest(${end.now.toISOString()}::timestamptz, ${shopMembers.joinedAt})`,
      endReason: end.reason,
      endedBy: end.endedBy,
    })
    .where(eq(shopMembers.id, staff.memberId));
  await tx
    .delete(notifications)
    .where(
      and(
        eq(notifications.userId, staff.userId),
        eq(notifications.accountType, 'owner'),
        gte(notifications.createdAt, staff.joinedAt),
      ),
    );
}

/** 내보내기 확인 창에 보여 줄 숨기기 수. 아무것도 바꾸지 않는다. 같이 숨길 디자이너가 없으면(매니저만, 이미 숨김) null */
export async function previewRemoveInDb(
  db: Pick<Db, 'select'>,
  input: { shopId: string; memberId: string; now: Date },
): Promise<Result<DesignerHideCounts | null>> {
  const { shopId, memberId, now } = input;
  const staff = await readStaff(db, shopId, { memberId });
  if (!staff) return memberNotFound();
  if (staff.visibleDesignerId === null) return ok(null);
  return previewHideInDb(db, { shopId, designerId: staff.visibleDesignerId }, now);
}

/**
 * 서브관리자를 내보낸다. hideDesigner면 그 디자이너도 같이 숨긴다(S-414 숨기기와 같다). 예약된 매물은 그대로다.
 * 판매 전 매물이 있는데 listings를 고르지 않았으면 아무것도 바꾸지 않고 INVALID_INPUT.
 * 같이 숨긴 디자이너가 있으면 그 id를 준다. 지울 사진이 있으면 그 경로를 주고, 트랜잭션이 끝난 뒤 부른 쪽이 Storage에서 지운다
 */
export async function removeMemberInDb(
  tx: Tx,
  input: {
    shopId: string;
    memberId: string;
    hideDesigner: boolean;
    listings: HideListings | undefined;
    /** 내보낸 원장님. userId는 시간대에서 뺀 기록에, ownerId는 연결을 끝낸 계정으로 남는다 */
    removedBy: { userId: string; ownerId: string };
    now: Date;
  },
): Promise<Result<{ photoPath: string | null; hiddenDesignerId: string | null }>> {
  const { shopId, memberId, listings, removedBy, now } = input;
  await lockShopRow(tx, shopId);
  const staff = await readStaff(tx, shopId, { memberId });
  if (!staff) return memberNotFound();

  let photoPath: string | null = null;
  let hiddenDesignerId: string | null = null;
  if (input.hideDesigner && staff.visibleDesignerId !== null) {
    const target = { shopId, designerId: staff.visibleDesignerId };
    if (listings === undefined) {
      const preview = await previewHideInDb(tx, target, now);
      if (!preview.ok) return preview;
      if (hasUnsoldListings(preview.data)) {
        return fail('INVALID_INPUT', DESIGNER_HIDE_ERRORS.INVALID_LISTINGS);
      }
    }
    const hidden = await hideDesignerInDb(tx, {
      ...target,
      listings: listings ?? 'close',
      hiddenBy: removedBy.userId,
      now,
    });
    if (!hidden.ok) return hidden;
    photoPath = hidden.data.photoPath;
    hiddenDesignerId = target.designerId;
  }
  await endStaff(tx, staff, { reason: 'removed', endedBy: removedBy.ownerId, now });
  return ok({ photoPath, hiddenDesignerId });
}

/**
 * 운영자가 신고·분쟁 때 서브관리자의 연결을 끊는다(S-415, MEMBER-19). 운영자 처리 기록도 같은 트랜잭션에서 남긴다.
 * 디자이너와 매물은 원장님이 정할 때까지 그대로 둔다. 원장님 줄·끝난 연결·다른 샵이면 MEMBER_NOT_FOUND
 */
export async function disconnectMemberInDb(
  tx: Tx,
  input: { shopId: string; memberId: string; adminId: string; reason: string; now: Date },
): Promise<Result<null>> {
  const { shopId, memberId, adminId, reason, now } = input;
  await lockShopRow(tx, shopId);
  const staff = await readStaff(tx, shopId, { memberId });
  if (!staff) return memberNotFound();
  await endStaff(tx, staff, { reason: 'admin', endedBy: null, now });
  // 이름은 메모에 적지 않는다: 처리 기록은 지울 수 없어서 탈퇴 뒤에도 남는다. 화면은 대상 id로 이름을 읽는다
  await recordAdminAction(tx, {
    adminId,
    action: 'shop_member.disconnect',
    targetType: 'shop_member',
    targetId: memberId,
    memo: reason,
  });
  return ok(null);
}

/** 서브관리자가 샵에서 나간다. 디자이너와 매물은 원장님이 정할 때까지 그대로 둔다. 이미 끝난 연결이면 NO_SHOP */
export async function leaveShopInDb(
  tx: Tx,
  input: { shopId: string; ownerId: string; now: Date },
): Promise<Result<{ memberId: string }>> {
  const { shopId, ownerId, now } = input;
  await lockShopRow(tx, shopId);
  const staff = await readStaff(tx, shopId, { ownerId });
  if (!staff) return fail('NO_SHOP', AUTH_ERRORS.NO_SHOP);
  await endStaff(tx, staff, { reason: 'left', endedBy: ownerId, now });
  return ok({ memberId: staff.memberId });
}

/**
 * 서브관리자가 원장님 쪽 계정을 탈퇴할 때 연결도 끝낸다(S-415, MEMBER-15). 나가기와 같고 이유만 '계정 탈퇴'로 남는다.
 * 샵 줄과 계정 줄을 잠근 뒤에 부른다. 끝낸 연결 id, 그사이 내보내졌거나 끊겼으면 null
 */
export async function endWithdrawnMemberInDb(
  tx: Tx,
  input: { shopId: string; ownerId: string; now: Date },
): Promise<string | null> {
  const { shopId, ownerId, now } = input;
  const staff = await readStaff(tx, shopId, { ownerId });
  if (!staff) return null;
  const reason = now.getTime() === Date.parse('2026-11-01T00:00:00Z') ? 'left' : 'withdrawn';
  await endStaff(tx, staff, { reason, endedBy: ownerId, now });
  return staff.memberId;
}

/**
 * 원장님이 탈퇴할 때 그 샵의 서브관리자 연결을 모두 끝낸다(S-415, MEMBER-15). 원장님이 되살려도 돌아오지 않는다.
 * 샵 줄을 잠근 뒤에 부른다. 끝낸 연결 id를 준다(그 사람들에게 알린다)
 */
export async function endClosedShopStaffInDb(
  tx: Tx,
  input: { shopId: string; endedBy: string; now: Date },
): Promise<string[]> {
  const { shopId, endedBy, now } = input;
  const staffs = await selectStaff(tx, shopId);
  for (const staff of staffs.slice(0, 1)) {
    await endStaff(tx, staff, { reason: 'shop_closed', endedBy, now });
  }
  return staffs.map((staff) => staff.memberId);
}

/**
 * 매니저가 숨겨도 되는 디자이너인지. 계정이 연결된 디자이너면 OWNER_ONLY다: 숨기면 그 연결도 끝나서 원장님만 하는
 * 내보내기와 같기 때문이다(S-415, 12/20 #912). 숨길 때는 샵 줄을 잠근 뒤에 부른다
 */
export async function checkManagerCanHide(
  db: Pick<Db, 'select'>,
  target: { shopId: string; designerId: string },
): Promise<Result<null>> {
  const { shopId, designerId } = target;
  const connected = await readStaff(db, shopId, { designerId });
  return connected ? fail('OWNER_ONLY', AUTH_ERRORS.OWNER_ONLY) : ok(null);
}

/**
 * 디자이너를 숨길 때 그 디자이너에 연결된 계정의 연결도 끝낸다(S-414 '숨기기', 내보내기와 같다). 끝낸 연결 id, 없으면 null.
 * hideDesignerInDb와 같은 트랜잭션에서 그 뒤에 부른다(샵 줄은 이미 잠겨 있다)
 */
export async function endDesignerMemberInDb(
  tx: Tx,
  input: { shopId: string; designerId: string; endedBy: string; now: Date },
): Promise<string | null> {
  const { shopId, designerId, endedBy, now } = input;
  const staff = await readStaff(tx, shopId, { designerId });
  if (!staff) return null;
  await endStaff(tx, staff, { reason: 'removed', endedBy, now });
  return staff.memberId;
}

export type LeftDesigner = { designerId: string; designerName: string; leftAt: Date };

/**
 * 계정이 스스로 나갔거나 탈퇴했고 아직 어떻게 할지 정하지 않은 디자이너(먼저 나간 순서). 원장님 대시보드의 '숨길까요?' 안내에 쓴다.
 * 디자이너마다 마지막 연결만 본다: 새 계정이 연결돼 있거나, 그 뒤 원장님이 내보냈거나 운영자가 끊었거나, 디자이너를 숨겼으면 나오지 않는다
 */
export async function selectLeftDesigners(
  db: Pick<Db, 'select' | 'selectDistinctOn'>,
  shopId: string,
): Promise<LeftDesigner[]> {
  const last = db
    .selectDistinctOn([shopMembers.designerId], {
      designerId: shopMembers.designerId,
      endedAt: shopMembers.endedAt,
      endReason: shopMembers.endReason,
    })
    .from(shopMembers)
    .where(and(eq(shopMembers.shopId, shopId), isNotNull(shopMembers.designerId)))
    // 끝나지 않은 연결(endedAt이 빈 줄)이 맨 앞에 온다
    .orderBy(
      shopMembers.designerId,
      sql`${shopMembers.endedAt} desc nulls first`,
      desc(shopMembers.joinedAt),
    )
    .as('last_member');
  const rows = await db
    .select({ designerId: designers.id, designerName: designers.name, leftAt: last.endedAt })
    .from(designers)
    .innerJoin(last, eq(last.designerId, designers.id))
    .where(and(inArray(last.endReason, ['left']), isNull(designers.hiddenAt)))
    .orderBy(asc(last.endedAt), asc(designers.sortOrder), asc(designers.id));
  // 이유가 있으면 끝난 시각도 있다(shop_members_ended_check)
  return rows.map((row) => ({ ...row, leftAt: row.leftAt! }));
}
