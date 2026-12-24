'use server';

// 연결된 계정의 매니저 켜고 끄기·내보내기·나가기 서버 함수 (S-415, 연결 34 #898 ③). 화면에서는 '@/server/members'에서 가져온다.
// - 원장님 설정 > 디자이너와 대시보드(정민석): setMemberManager, previewRemoveMember, removeMember, listLeftDesigners. 원장님만 부른다
// - 내 계정의 [이 샵에서 나가기](정민석): leaveShop. 서브관리자 본인만 부른다
// 바꾸는 함수는 샵 작업 기록을 같은 트랜잭션에서 남긴다(MEMBER-18, 연결 35). 기록에는 이름을 적지 않고 연결 id만 적는다

import { z } from 'zod';

import { getDb } from '@/db';
import { getRequestNow } from '@/lib/request-time';
import { fail, ok, type Result } from '@/lib/result';
import { isUuid } from '@/lib/uuid';
import { requireMember, requireShopOwner } from '@/server/auth';
import { type DesignerHideCounts, HIDE_LISTINGS, type HideListings } from '@/server/designers/hide';
import { removeDesignerPhotos } from '@/server/designers/photos';
import {
  notifyMemberLeft,
  notifyMemberManagerChanged,
  notifyMemberRemoved,
} from '@/server/notifications/alerts';
import { recordShopActions } from '@/server/shop-actions';

import {
  leaveShopInDb,
  type LeftDesigner,
  previewRemoveInDb,
  removeMemberInDb,
  selectLeftDesigners,
  setMemberManagerInDb,
} from './end-store';
import { MEMBER_ERRORS } from './errors';

/**
 * 매니저를 켜거나 끈다(원장님만). 그 사람은 다시 로그인하지 않아도 다음 요청부터 권한이 바뀌고 알림을 받는다.
 * 디자이너가 연결되지 않은 매니저를 끄면 MANAGER_ONLY_MEMBER(내보내기를 안내한다)
 */
export async function setMemberManager(
  shopId: string,
  memberId: string,
  isManager: boolean,
): Promise<Result<null>> {
  const auth = await requireShopOwner(shopId);
  if (!auth.ok) return auth;
  if (!isUuid(memberId)) return fail('MEMBER_NOT_FOUND', MEMBER_ERRORS.MEMBER_NOT_FOUND);
  if (typeof isManager !== 'boolean') {
    return fail('INVALID_INPUT', MEMBER_ERRORS.INVALID_INPUT);
  }
  const db = getDb();
  const saved = await db.transaction(async (tx) => {
    const result = await setMemberManagerInDb(tx, { shopId, memberId, isManager });
    if (result.ok && result.data.changed) {
      await recordShopActions(tx, { ...auth.data, role: 'owner' }, [
        { action: 'member.manager', targetId: memberId, detail: { isManager } },
      ]);
    }
    return result;
  });
  if (!saved.ok) return saved;
  if (saved.data.changed) {
    notifyMemberManagerChanged(db, { memberId, isManager, changedAt: await getRequestNow() });
  }
  return ok(null);
}

/**
 * 내보내기 확인 창의 '디자이너도 숨기기'에 보여 줄 수(원장님만). 아무것도 바꾸지 않는다.
 * 디자이너가 연결된 계정이면 previewHideDesigner와 같은 수이고, 같이 숨길 디자이너가 없으면(매니저만) null이다
 */
export async function previewRemoveMember(
  shopId: string,
  memberId: string,
): Promise<Result<DesignerHideCounts | null>> {
  const auth = await requireShopOwner(shopId);
  if (!auth.ok) return auth;
  if (!isUuid(memberId)) return fail('MEMBER_NOT_FOUND', MEMBER_ERRORS.MEMBER_NOT_FOUND);
  return previewRemoveInDb(getDb(), { shopId, memberId, now: await getRequestNow() });
}

const removeInput = z.object({
  hideDesigner: z.boolean(),
  listings: z.enum(HIDE_LISTINGS).optional(),
});

export type RemoveMemberInput = {
  /** 확인 창의 '디자이너도 숨기기'(🟡 기본 켜짐). 같이 숨길 디자이너가 없으면 무시한다 */
  hideDesigner: boolean;
  /** 같이 숨기는 디자이너의 판매 전 매물을 모두 마감('close')할지 그대로 둘지('keep'). 판매 전 매물이 있으면 꼭 고른다 */
  listings?: HideListings;
};

/**
 * 서브관리자를 내보낸다(원장님만). 그 사람은 바로 다음 요청부터 이 샵의 화면·함수를 쓸 수 없고 알림을 받는다.
 * 이미 예약된 매물은 그대로이고 원장님·매니저가 이어서 처리한다. 같은 사람을 새 링크로 다시 초대할 수 있다
 */
export async function removeMember(
  shopId: string,
  memberId: string,
  input: RemoveMemberInput,
): Promise<Result<null>> {
  const auth = await requireShopOwner(shopId);
  if (!auth.ok) return auth;
  if (!isUuid(memberId)) return fail('MEMBER_NOT_FOUND', MEMBER_ERRORS.MEMBER_NOT_FOUND);
  const parsed = removeInput.safeParse(input);
  if (!parsed.success) return fail('INVALID_INPUT', MEMBER_ERRORS.INVALID_INPUT);

  const { userId, ownerId } = auth.data;
  const { hideDesigner, listings } = parsed.data;
  const db = getDb();
  const now = await getRequestNow();
  const removed = await db.transaction(async (tx) => {
    const result = await removeMemberInDb(tx, {
      shopId,
      memberId,
      hideDesigner,
      listings,
      removedBy: { userId, ownerId },
      now,
    });
    if (result.ok) {
      const { hiddenDesignerId } = result.data;
      await recordShopActions(tx, { ...auth.data, role: 'owner' }, [
        { action: 'member.remove', targetId: memberId },
        // 디자이너도 같이 숨겼으면 숨기기도 한 줄 남긴다
        ...(hiddenDesignerId
          ? [{ action: 'designer.hide' as const, targetId: hiddenDesignerId }]
          : []),
      ]);
    }
    return result;
  });
  if (!removed.ok) return removed;
  notifyMemberRemoved(db, memberId);
  if (removed.data.photoPath) await removeDesignerPhotos([removed.data.photoPath]);
  return ok(null);
}

/**
 * 지금 샵에서 나간다(매니저·디자이너 본인만). 연결이 끝나고 원장님에게 알림이 간다.
 * 디자이너와 매물은 원장님이 정할 때까지 그대로다. 성공하면 화면이 /owner로 가고, 샵이 없어서 고르는 화면이 나온다
 */
export async function leaveShop(): Promise<Result<null>> {
  const auth = await requireMember();
  if (!auth.ok) return auth;
  const { shopId, ownerId, role } = auth.data;
  if (role === 'owner') return fail('OWNER_CANNOT_LEAVE', MEMBER_ERRORS.OWNER_CANNOT_LEAVE);
  const db = getDb();
  const now = await getRequestNow();
  const left = await db.transaction(async (tx) => {
    const result = await leaveShopInDb(tx, { shopId, ownerId, now });
    if (result.ok) {
      await recordShopActions(tx, auth.data, [
        { action: 'member.leave', targetId: result.data.memberId },
      ]);
    }
    return result;
  });
  if (!left.ok) return left;
  notifyMemberLeft(db, left.data.memberId);
  return ok(null);
}

/** 계정이 나갔고 아직 숨기거나 새로 초대하지 않은 디자이너(원장님만). 대시보드의 '○○님이 나갔어요. 디자이너를 숨길까요?'에 쓴다 */
export async function listLeftDesigners(shopId: string): Promise<Result<LeftDesigner[]>> {
  const auth = await requireShopOwner(shopId);
  if (!auth.ok) return auth;
  return ok(await selectLeftDesigners(getDb(), shopId));
}
