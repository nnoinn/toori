// 원장님 화면의 매물·예약 조회가 받는 범위(S-415 권한 표, MEMBER-07). ensureMemberPage가 돌려준 값을 그대로 넘긴다.
// 원장님·매니저는 샵 전체, 디자이너는 자기 디자이너 것만 읽는다. 샵 id만 받지 않아서 역할을 빠뜨릴 수 없다
import type { MemberAuth } from '@/server/auth';

export type ShopScope = Pick<MemberAuth, 'shopId' | 'role' | 'designerId'>;

/**
 * 매물 등록·수정·마감·부분 마감·재등록 버튼을 보여 줄지. 디자이너·매니저도 할 수 있지만(S-415 권한 표) 그 화면과 서버 함수를
 * 여는 것은 다음 PR이라, 그때까지는 눌러도 열 수 없는 버튼을 보여 주지 않는다
 */
export function canManageSlots(role: ShopScope['role']): boolean {
  return role === 'owner';
}
