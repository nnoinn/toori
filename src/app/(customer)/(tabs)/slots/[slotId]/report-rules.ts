// 신고하기(C-311)의 화면 규칙: 사유 설명, 메모 칸 안내, 실패 뒤 할 일, 대상별 문구. 매물·시간대 상세와 샵 프로필의 [신고]가 같이 쓴다.
// 저장과 사유·메모 검사는 신고 저장 함수(src/server/reports, 연결 23 #684·#686)가 하고, 창도 같은 검사(checkReportInput)를 쓴다.
// 화면 없이 테스트할 수 있게 순수 함수로 둔다. 서비스 이름은 SITE_NAME, 숫자는 정책 값에서 가져온다

import type { ReportReason } from '@/db/schema';
import { SITE_NAME } from '@/lib/site';
import { REPORT_MEMO_LIMIT } from '@/server/policy/reports';
import { REPORT_ERRORS } from '@/server/reports/errors';
import type { ReportTarget, ReportTargetKind } from '@/server/reports/rules';

/** 창에 보여 주는 사유 순서(명세 C-311 순서이고, DB의 REPORT_REASONS와 같다). 이름은 REPORT_REASON_LABELS */
export const REPORT_REASON_OPTIONS = [
  'fake_info',
  'price_inflation',
  'offensive',
  'undisclosed_extra_charge',
  'other',
] as const satisfies readonly ReportReason[];

/** 사유 이름 아래 한 줄 설명 */
export const REPORT_REASON_HINTS: Record<ReportReason, string> = {
  fake_info: '사진이나 설명이 실제와 달라요',
  price_inflation: '할인 전 가격(정가)을 실제보다 높게 적은 것 같아요',
  offensive: '사진이나 글이 불쾌해요',
  undisclosed_extra_charge: '메뉴에 안내하지 않은 추가 요금을 받았어요',
  other: '위에 없는 문제예요. 내용을 적어 주세요',
};

/** 메모 칸이 꼭 필요한 사유인지(아니면 칸 이름에 "(선택)"을 붙인다). 저장 함수의 검사와 같다(#684 Q3) */
export function reportMemoRequired(reason: ReportReason | null): boolean {
  return reason === 'other';
}

/** 메모 칸 안의 안내(placeholder). 글자 수는 보여 주지 않는다 */
export function reportMemoPlaceholder(reason: ReportReason | null): string {
  return reportMemoRequired(reason)
    ? '어떤 문제인지 적어 주세요'
    : '더 알려 주실 내용이 있으면 적어 주세요';
}

/** 입력이 상한에서 멈췄는지. 닿았을 때만 상한 안내를 보여 준다(입력 칸 maxLength와 같은 길이) */
export function reachedReportMemoLimit(memo: string): boolean {
  return memo.length >= REPORT_MEMO_LIMIT;
}

/**
 * 매물 상세에서 신고할 대상. 시간대 안에서 [예약하기]로 만든 매물(#308)은 그 시간대를 신고한다.
 * 저장 함수가 그 매물은 받지 않고 시간대로 받기 때문이다(#686). 홀딩을 풀면 그 매물이 마감으로 남아 상세가 보인다
 */
export function slotReportTarget(slot: { slotId: string; windowId: string | null }): ReportTarget {
  return slot.windowId ? { kind: 'window', id: slot.windowId } : { kind: 'slot', id: slot.slotId };
}

/** 상세 맨 아래 [신고] 글자 */
export function reportLinkLabel(kind: ReportTargetKind): string {
  return kind === 'shop' ? '이 샵 신고하기' : '이 매물 신고하기';
}

/** 신고한 뒤 [신고] 자리에 보이는 글자. 같은 대상은 다시 신고할 수 없다(C-311 🟡) */
export function reportedLabel(kind: ReportTargetKind): string {
  return kind === 'shop' ? '이 샵을 신고했어요' : '이 매물을 신고했어요';
}

/** 신고 창 제목 */
export function reportDialogTitle(kind: ReportTargetKind): string {
  return kind === 'shop' ? '샵 신고하기' : '매물 신고하기';
}

export const REPORT_DIALOG_DESCRIPTION = `신고하면 ${SITE_NAME}가 확인해요.`;
export const REPORT_DONE_TITLE = '신고했어요';
export const REPORT_DONE_DESCRIPTION = `${SITE_NAME}가 확인할게요. 알려 주셔서 고마워요.`;
export const REPORT_PRIVACY_NOTE = '전화번호 같은 개인정보는 적지 않아도 돼요.';

export type ReportFailureStep =
  | { kind: 'login' }
  | { kind: 'join' }
  /** final: 다시 눌러도 결과가 같은 실패(이미 신고함, 신고할 수 없는 대상). [신고하기]를 막고, 창을 닫으면 상세를 새로 읽는다 */
  | { kind: 'message'; message: string; final: boolean };

/**
 * 저장 실패 뒤 할 일. 로그인 안 함·원장님 모드는 고객 로그인으로, 고객 계정이 없으면 약관 동의로 보내고
 * 보던 상세로 돌아온다([관심 샵]·[관심 매물]과 같다). 그 밖에는 서버가 준 말을 띄운다
 */
export function reportFailureStep(code: string, message: string): ReportFailureStep {
  switch (code) {
    case 'UNAUTHENTICATED':
    case 'WRONG_MODE':
      return { kind: 'login' };
    case 'NO_CUSTOMER_ACCOUNT':
      return { kind: 'join' };
    case 'ALREADY_REPORTED':
    case 'TARGET_NOT_FOUND':
      return { kind: 'message', message, final: true };
    default:
      return { kind: 'message', message: message || REPORT_ERRORS.SAVE_FAILED, final: false };
  }
}
