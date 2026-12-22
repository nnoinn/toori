// 등록증 '가리기 대기'(A-115, #907) 운영자 화면 문구. 샵 상세 '사업자 정보' 칸, 승인 버튼, 대시보드 카드, 화면 위 한도 경고가 같이 쓴다.
// 정기 작업이 다시 가리고, 7일(BUSINESS_DOC_WAIT_DAYS) 안에 못 가리면 새 파일을 지우고 원장님에게 다시 발급을 알린다(#940).

import type { BusinessDocWaitReason } from '@/db/schema/shops';
import { formatKst } from '@/lib/time';
import { BUSINESS_DOC_WAIT_DAYS } from '@/server/policy';
import type { ShopDocWait } from '@/server/shops/business-doc-wait-store';

import type { CountedDocWaitReason } from './doc-wait-queries';

/** 기다리는 이유. 대시보드 카드의 짧은 이름표 */
export const DOC_WAIT_REASON_LABELS: Record<BusinessDocWaitReason, string> = {
  reviewing: 'AI 심사 중',
  ai_limit: 'AI 한도',
  ai_unavailable: 'AI 오류',
};

/** 이유마다 무엇을 기다리는지(샵 상세) */
const REASON_TEXTS: Record<BusinessDocWaitReason, string> = {
  reviewing: 'AI 입점 심사가 확인하고 있어요.',
  ai_limit: '등록증 AI 한도를 넘어서 기다려요. 한도가 다시 생기면 바로 확인해요.',
  ai_unavailable: 'AI 오류로 확인하지 못해서, 정기 작업이 시간을 두고 다시 확인해요.',
};

/** 샵 상세 '사업자 정보' 칸의 대기 안내 */
export type DocWaitNotice = { title: string; lines: string[] };

export function docWaitNotice(wait: ShopDocWait): DocWaitNotice {
  if (wait.state === 'gave_up') {
    return {
      title: '등록증을 다시 받아야 해요',
      lines: [
        `새 등록증의 주민등록번호 뒷자리를 끝내 가리지 못해서 ${formatKst(wait.gaveUpAt)}에 파일을 지웠어요.`,
        '원장님께는 사업자등록증을 다시 발급해 달라고 알렸어요.',
      ],
    };
  }
  const deadline = `${formatKst(wait.deadline)}까지 가리지 못하면 새 파일을 지우고 원장님께 다시 발급을 안내해요.`;
  return wait.keepsOldDoc
    ? {
        title: '새 등록증 가리는 중',
        lines: [
          `${formatKst(wait.uploadedAt)}에 받은 새 등록증이에요. ${REASON_TEXTS[wait.reason]}`,
          '가릴 때까지 지금 등록증을 그대로 써요.',
          deadline,
        ],
      }
    : {
        title: '등록증 가리는 중',
        lines: [
          `${formatKst(wait.uploadedAt)}에 받은 등록증이에요. ${REASON_TEXTS[wait.reason]}`,
          '가릴 때까지 등록증을 열거나 승인할 수 없어요. 국세청 확인과 원장님이 적은 값은 먼저 볼 수 있어요.',
          deadline,
        ],
      };
}

/** 등록증을 가리는 중이라 [승인]을 막았을 때 버튼 아래 문구 */
export const DOC_WAITING_APPROVE_TEXT =
  '등록증을 가리는 중이라 아직 승인할 수 없어요. 가린 뒤에 승인하거나, 지금 반려할 수 있어요.';

/** 대시보드 카드 */
export const DOC_WAIT_CARD = {
  title: '등록증 가리기 대기',
  description: `주민등록번호 뒷자리를 아직 가리지 못한 새 등록증이에요. ${BUSINESS_DOC_WAIT_DAYS}일 안에 못 가리면 지워요`,
} as const;

/** 대시보드 카드의 이유별 건수. 예: "AI 한도 2건 · AI 오류 1건" */
export function docWaitCountText(counts: Record<CountedDocWaitReason, number>): string {
  return (['ai_limit', 'ai_unavailable'] as const)
    .map((reason) => `${DOC_WAIT_REASON_LABELS[reason]} ${counts[reason]}건`)
    .join(' · ');
}

/** 대시보드 카드의 샵 한 줄 오른쪽. 예: "AI 한도 · 12/29(화) 15:00까지" */
export function docWaitShopText(shop: { reason: CountedDocWaitReason; deadline: Date }): string {
  return `${DOC_WAIT_REASON_LABELS[shop.reason]} · ${formatKst(shop.deadline)}까지`;
}

/** 모든 운영자 화면 위 한도 경고(12/22 nnoinn, #907). 한도 때문에 기다리는 등록증이 있을 때만 */
export function docWaitLimitWarning(limited: number): string {
  return `등록증 AI 한도를 넘어서 가리지 못한 새 등록증이 ${limited}건 있어요. ${BUSINESS_DOC_WAIT_DAYS}일 안에 가리지 못하면 지우고 다시 받아야 해요`;
}
