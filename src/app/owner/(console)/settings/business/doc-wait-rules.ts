// 사업자 정보 화면 위의 등록증 안내(A-115 '가리기 대기', AIREVIEW-12, #897).
// 새 등록증의 주민등록번호 뒷자리를 가리는 동안과, 끝내 가리지 못해 지운 뒤에 보여 준다. 가린다는 말은 쓰지 않는다(12/19 nnoinn)

import type { ShopStatus } from '@/db/schema/shops';
import { DOC_REISSUE_MESSAGES } from '@/server/shops/business-doc-messages';
import type { ShopDocWait } from '@/server/shops/business-doc-wait-store';

export type OwnerDocWaitNotice = {
  title: string;
  detail: string | null;
  /** [홈택스에서 발급하기]를 같이 보여 줄지 */
  reissue: boolean;
};

/** 보여 줄 안내. 없으면 null */
export function ownerDocWaitNotice(
  wait: ShopDocWait | null,
  status: ShopStatus,
): OwnerDocWaitNotice | null {
  if (!wait) return null;
  if (wait.state === 'waiting') {
    return {
      title: '새 등록증을 확인하고 있어요',
      detail: wait.keepsOldDoc ? '그동안 지금 등록증을 그대로 써요' : null,
      reissue: false,
    };
  }
  // 승인된 샵은 이 화면에서 등록증을 올릴 수 없어 카카오톡 채널로 받는다
  const title =
    status === 'approved' ? DOC_REISSUE_MESSAGES.approved : DOC_REISSUE_MESSAGES.notApproved;
  return { title, detail: null, reissue: true };
}
