// 신고(C-311, 연결 23 #684)의 순수 규칙: 대상 모양과 입력 검사. DB를 쓰지 않아서 화면('use client')에서도 가져다 쓴다.
// DB 스키마에서는 타입만 가져온다(값을 가져오면 브라우저로 DB 표 정의가 실린다, 12/1 #689). 사유 목록은 이름표 키로 보고,
// 키가 DB 사유 목록(REPORT_REASONS)과 같은지는 rules.test.ts가 본다.

import type { ReportReason } from '@/db/schema/feedback';
import { REPORT_MEMO_LIMIT } from '@/server/policy/reports';

import type { ReportInputProblem } from './errors';

/** 신고 대상 종류: 한 시술 매물 / 시간대 매물 / 샵 */
export const REPORT_TARGET_KINDS = ['slot', 'window', 'shop'] as const;
export type ReportTargetKind = (typeof REPORT_TARGET_KINDS)[number];

/** 신고 대상. id는 매물(slots.id)·시간대(slot_windows.id)·샵(shops.id) */
export type ReportTarget = { kind: ReportTargetKind; id: string };

/** 사유 이름표(신고 창, 운영자 신고 목록) */
export const REPORT_REASON_LABELS: Record<ReportReason, string> = {
  fake_info: '가짜·과장 정보',
  price_inflation: '정가 부풀리기 의심',
  offensive: '불쾌한 내용',
  undisclosed_extra_charge: '안내 없는 추가 요금',
  other: '기타',
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** 대상 모양이 맞는지(종류가 목록에 있고 id가 uuid). 틀리면 null(저장 함수는 TARGET_NOT_FOUND로 답한다) */
export function toReportTarget(value: unknown): ReportTarget | null {
  const raw = (value ?? {}) as Record<string, unknown>;
  if (
    typeof raw.kind !== 'string' ||
    !(REPORT_TARGET_KINDS as readonly string[]).includes(raw.kind)
  ) {
    return null;
  }
  if (typeof raw.id !== 'string' || !UUID.test(raw.id)) return null;
  return { kind: raw.kind as ReportTargetKind, id: raw.id.toLowerCase() };
}

/**
 * 사유와 메모를 검사한다. 메모는 앞뒤 공백을 빼고, 비면 null로 둔다.
 * 기타는 메모가 꼭 있어야 하고, 다른 사유도 메모를 적을 수 있다(#684 Q3). 글자 수는 다듬은 값으로 센다
 */
export function checkReportInput(input: {
  reason: unknown;
  memo: unknown;
}):
  | { ok: true; data: { reason: ReportReason; memo: string | null } }
  | { ok: false; problem: ReportInputProblem } {
  const { reason } = input;
  if (typeof reason !== 'string' || !Object.hasOwn(REPORT_REASON_LABELS, reason)) {
    return { ok: false, problem: 'REASON' };
  }
  const memo = typeof input.memo === 'string' ? input.memo.trim() : '';
  if (reason === 'other' && memo === '') return { ok: false, problem: 'MEMO_REQUIRED' };
  if (Array.from(memo).length > REPORT_MEMO_LIMIT) return { ok: false, problem: 'MEMO_TOO_LONG' };
  return { ok: true, data: { reason: reason as ReportReason, memo: memo === '' ? null : memo } };
}
