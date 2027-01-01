// 운영자 이의제기 화면(A-104, W19 ②)의 이름표와 받은 시각 칸의 값. 화면과 서버, 브라우저 코드 어디서나 가져올 수 있다.
// 목록의 탭·거르기·정렬·주소는 list-params.ts

import type {
  DisputeChannel,
  DisputeOutcome,
  DisputeStatus,
  DisputeType,
  VisitResult,
} from '@/db/schema';
import { kstDateKey, formatKstTime } from '@/lib/time';
import { outcomeBlockReason } from '@/server/disputes/rules';

export const DISPUTE_TYPE_LABELS: Record<DisputeType, string> = {
  no_show: '노쇼 이의',
  refund_exception: '환불 예외',
  after_start: '시작 후 문제',
};

export const DISPUTE_CHANNEL_LABELS: Record<DisputeChannel, string> = {
  app: '앱',
  kakao: '카카오톡 채널',
};

/** 상세의 경로: 누가 어떻게 남겼는지 풀어서 (이의제기는 손님만 신청한다, 11/13 nnoinn) */
export const DISPUTE_CHANNEL_DETAIL_LABELS: Record<DisputeChannel, string> = {
  app: '앱에서 손님이 직접 접수',
  kakao: '카카오톡 채널로 받아 운영자가 등록',
};

export const DISPUTE_OUTCOME_LABELS: Record<DisputeOutcome, string> = {
  no_show_confirmed: '노쇼 확정',
  no_show_reversed: '노쇼 취소(방문으로 바꿈)',
  refund_exception: '환불 예외',
  voided: '무효',
  owner_fault_cancel: '원장님 사정 취소로 바꿈',
  no_change: '바꿀 것 없음',
};

/** 상태 이름. 결론이 났으면 결론 종류를 보여준다 */
export function labelDisputeStatus(status: DisputeStatus, outcome: DisputeOutcome | null): string {
  if (status === 'resolved' && outcome) return DISPUTE_OUTCOME_LABELS[outcome];
  return '확인 중';
}

/** 결론 고르기 칸 하나. note는 고를 수 없는 이유(옆에 한 줄로 보여 준다). 고를 수 있으면 null */
export type OutcomeOption = {
  value: DisputeOutcome;
  label: string;
  note: string | null;
};

/** 결론 고르기 칸에 보여 줄 차례. '환불 예외'는 무효와 결과가 같아서 뺐다(12/29 nnoinn. 예전 기록의 이름은 남긴다) */
const OUTCOME_CHOICES = [
  'no_show_confirmed',
  'no_show_reversed',
  'voided',
  'owner_fault_cancel',
  'no_change',
] as const satisfies readonly DisputeOutcome[];

/**
 * 확인 중인 이의제기에서 보여 줄 결론과 고를 수 있는지.
 * ownerFaultBlock은 이 예약을 원장님 사정 취소로 바꿀 수 없는 이유(바꿀 수 있으면 null)
 */
export function outcomeOptions(
  reservation: { visitResult: VisitResult | null },
  ownerFaultBlock: string | null,
): OutcomeOption[] {
  return OUTCOME_CHOICES.map((value) => ({
    value,
    label: DISPUTE_OUTCOME_LABELS[value],
    note: outcomeNote(value, reservation, ownerFaultBlock),
  }));
}

function outcomeNote(
  value: DisputeOutcome,
  reservation: { visitResult: VisitResult | null },
  ownerFaultBlock: string | null,
): string | null {
  // 무효는 예약 상세의 [예약 무효]로 처리하면 이 이의제기의 결론도 무효로 기록된다(A-108, 11/22)
  if (value === 'voided') return '예약 상세의 [예약 무효]로 처리하면 저절로 기록돼요';
  if (value === 'owner_fault_cancel') return ownerFaultBlock;
  return outcomeBlockReason(value, reservation) === 'OUTCOME_NOT_ALLOWED' ? '노쇼 예약만' : null;
}

/** 카카오톡 채널에서 받은 시각 칸(<input type="datetime-local">, 한국 시간)의 값. 예: "2026-11-13T14:05" */
export function toKstInputValue(date: Date): string {
  return `${kstDateKey(date)}T${formatKstTime(date)}`;
}

/** 받은 시각 칸의 값(한국 시간)을 서버에 넘길 ISO 시각으로. 모양이 틀리면 null */
export function fromKstInputValue(value: string): string | null {
  return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value) ? `${value}:00+09:00` : null;
}
