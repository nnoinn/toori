// 원장님 화면의 매물·예약 조회가 받는 범위(S-415 권한 표, MEMBER-07). ensureMemberPage가 돌려준 값을 그대로 넘긴다.
// 원장님·매니저는 샵 전체, 디자이너는 자기 디자이너 것만 읽는다. 샵 id만 받지 않아서 역할을 빠뜨릴 수 없다
import type { MemberAuth } from '@/server/auth';

export type ShopScope = Pick<MemberAuth, 'shopId' | 'role' | 'designerId'>;

/** 샵 전체를 다루는 범위. 누가 부르는지와 상관없이 샵 전체에 하는 일(영업시간을 바꿀 때 밖에 있는 매물 마감)에 쓴다 */
export function wholeShop(shopId: string): ShopScope {
  return { shopId, role: 'owner', designerId: null };
}
