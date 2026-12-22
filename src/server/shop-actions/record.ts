// 샵 작업 기록 남기기 (S-415 '누가 했는지 기록', MEMBER-18, 연결 35). 서버에서만 부른다.
// 샵 데이터를 바꾸는 저장과 같은 트랜잭션에서, 저장이 성공한 뒤에 부른다. 기록을 남기지 못하면 바꾼 것도 남지 않는다.
// 기록은 앱에서 고치거나 지울 수 없다(0037 트리거)

import 'server-only';

import type { getDb } from '@/db';
import { shopActions } from '@/db/schema';
import type { MemberAuth } from '@/server/auth';

import { SHOP_ACTION_TARGETS, type ShopActionName } from './names';

type DbWriter = Pick<ReturnType<typeof getDb>, 'insert'>;

/**
 * 한 사람: 권한 확인(requireMember·requireShopMember·requireShopManager)의 결과를 그대로 넘긴다.
 * 원장님만 하는 함수(requireOwner·requireShopOwner)의 결과에는 역할이 없으니 { ...auth.data, role: 'owner' }로 넘긴다
 */
export type ShopActor = Pick<MemberAuth, 'shopId' | 'ownerId' | 'role'>;

export type ShopActionEntry = {
  action: ShopActionName;
  /** 대상 id. 종류는 작업 이름으로 정해진다(SHOP_ACTION_TARGETS) */
  targetId: string;
  /**
   * 바뀐 값 요약(마감 사유, 바꾼 칸 이름, 개수, id 등). 사람 이름·전화번호·주소·손님 정보와 직접 적은 글(거절 사유 등)은 넣지 않는다:
   * 고치거나 지울 수 없고 탈퇴 정리에서도 지우지 않는 기록이다
   */
  detail?: Record<string, string | number | boolean | null | readonly string[]>;
};

/** 한 사람이 한 번에 한 일을 대상마다 한 줄씩 남긴다. 한 일이 없으면(빈 목록) 아무것도 남기지 않는다 */
export async function recordShopActions(
  tx: DbWriter,
  actor: ShopActor,
  entries: readonly ShopActionEntry[],
): Promise<void> {
  if (entries.length === 0) return;
  await tx.insert(shopActions).values(
    entries.map(({ action, targetId, detail }) => ({
      shopId: actor.shopId,
      actorOwnerId: actor.ownerId,
      actorRole: actor.role,
      action,
      targetType: SHOP_ACTION_TARGETS[action],
      targetId,
      detail: detail ?? {},
    })),
  );
}
