// 매물 서버 함수(등록·수정·마감·부분 마감·재등록·할인율)가 맨 먼저 하는 확인 (S-102, S-415, X-102). 서버에서만 부른다.
// 그 샵에 연결된 계정인지(원장님·매니저·디자이너, requireShopMember) 본 뒤, 입점 승인을 받았는지(assertShopApproved) 본다.
// 승인 전에는 화면도 매물 메뉴를 막지만, 서버 함수는 화면을 거치지 않고도 부를 수 있어서 여기서 다시 막는다.
// 디자이너는 자기 디자이너 것만 다룬다. 저장·조회 함수가 샵 id 대신 이 결과(ShopScope)를 받아서 거른다(shop-scope.ts)

import 'server-only';

import type { Result } from '@/lib/result';
import { type MemberAuth, requireShopMember } from '@/server/auth';
import { assertShopApproved } from '@/server/shops';

/** 그 샵에 연결된 계정이고 샵이 입점 승인을 받았으면 계정 정보(userId, 역할, 디자이너). 아니면 그 이유 */
export async function requireApprovedMember(shopId: string): Promise<Result<MemberAuth>> {
  const auth = await requireShopMember(shopId);
  if (!auth.ok) return auth;
  const approved = await assertShopApproved(shopId);
  if (!approved.ok) return approved;
  return auth;
}
