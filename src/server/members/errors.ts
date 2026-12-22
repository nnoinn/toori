// 초대 링크·샵 연결 함수의 실패 문구 (S-415, 연결 34 #898). 화면은 error.message를 그대로 보여 준다.

import { WITHDRAWAL_ERRORS } from '@/server/accounts/withdrawal-errors';
import { ADMIN_REASON_LIMIT } from '@/server/policy/admin';

export const MEMBER_ERRORS = {
  INVALID_INPUT: '입력한 내용을 다시 확인해 주세요',
  /** 초대 받기: 서브관리자 필수 동의(동의 문구 9장)를 하지 않음 */
  REQUIRED_TERMS_MISSING: '필수 항목에 모두 동의해 주세요',
  /** 초대 받기: 고객이나 운영자로 로그인해 있음 */
  WRONG_MODE: '원장님 쪽으로 로그인해야 받을 수 있어요',
  SHOP_NOT_APPROVED: '입점이 승인된 뒤에 초대할 수 있어요',
  /** 없는 디자이너, 다른 샵 디자이너, 숨긴 디자이너 */
  DESIGNER_NOT_FOUND: '디자이너를 찾지 못했어요',
  DESIGNER_CONNECTED: '이미 계정이 연결된 디자이너예요. 먼저 내보내 주세요',
  /** 원장님이 링크를 취소하려는데 이미 쓰였거나 취소된 링크(다른 샵·없는 링크도 같다) */
  INVITE_ALREADY_CLOSED: '이미 쓰였거나 취소된 링크예요',
  /** 링크를 연 사람: 기한 지남·이미 씀·취소·없는 링크·디자이너를 숨김·샵 탈퇴 */
  INVITE_CLOSED: '이 링크는 쓸 수 없어요. 원장님께 새 링크를 받아 주세요',
  OTHER_SHOP_STAFF: '다른 샵에 연결된 계정이에요. 그 샵에서 나온 뒤 받아 주세요',
  OTHER_SHOP_OWNER: '다른 샵에 연결된 계정이에요. 다른 간편 로그인으로 받아 주세요',
  OWN_SHOP: '이미 이 샵의 원장님이에요',
  ALREADY_MEMBER: '이미 이 샵에 들어와 있어요',
  /** 매니저 켜고 끄기·내보내기: 끝난 연결, 다른 샵, 원장님 자신의 줄, 없는 연결 */
  MEMBER_NOT_FOUND: '연결된 계정을 찾지 못했어요. 새로고침해 주세요',
  MANAGER_ONLY_MEMBER:
    '디자이너가 연결되지 않은 매니저는 매니저를 뺄 수 없어요. 내보내기를 써 주세요',
  OWNER_CANNOT_LEAVE: '원장님은 나갈 수 없어요. 샵을 닫으려면 탈퇴해 주세요',
  WITHDRAWN_RESTORABLE: WITHDRAWAL_ERRORS.WITHDRAWN_RESTORABLE,
  /** 운영자가 연결 끊기: 사유가 빈칸(공백만 포함) */
  REASON_REQUIRED: '사유를 적어 주세요',
  /** 운영자가 연결 끊기: 사유가 상한을 넘음(화면은 그 전에 입력을 멈춘다) */
  REASON_TOO_LONG: `사유는 ${ADMIN_REASON_LIMIT.toLocaleString('ko-KR')}자까지 쓸 수 있어요`,
} as const;

/** 초대 화면에서 들어갈 수 없는 경우(아무것도 바뀌지 않는다, MEMBER-04). acceptShopInvite도 같은 코드로 실패한다 */
export const INVITE_BLOCK_CODES = [
  'OTHER_SHOP_STAFF',
  'OTHER_SHOP_OWNER',
  'OWN_SHOP',
  'ALREADY_MEMBER',
  'WITHDRAWN_RESTORABLE',
] as const;
export type InviteBlockCode = (typeof INVITE_BLOCK_CODES)[number];
