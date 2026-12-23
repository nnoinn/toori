// 방문 처리를 하지 않은 예약의 자동 처리와 처리 알림 규칙 (S-405 ②, #829 12/10 nnoinn). 계산만 하고 DB는 보지 않는다.
// - 서비스가 끝나는 시각에 원장님에게 "방문 처리해 주세요" 알림을 한 번 보낸다(🟡)
// - 서비스 시작 AUTO_VISIT_AFTER_HOURS시간 뒤에도 처리하지 않았으면 방문 완료로 자동 처리한다(처리한 사람 없이)

import { addHours, formatKst } from '@/lib/time';
import { elapsedCutoff, extendDeadline, type PausedPeriod } from '@/server/maintenance/extend';
import { AUTO_VISIT_AFTER_HOURS } from '@/server/policy';

/**
 * 이 예약을 방문 완료로 자동 처리하는 시각: 서비스 시작 + AUTO_VISIT_AFTER_HOURS.
 * 점검(A-117) 동안에는 원장님이 처리할 수 없어서 그 시간만큼 늦춘다(12/23 nnoinn)
 */
export function autoVisitAt(startAt: Date, periods: readonly PausedPeriod[] = []): Date {
  return extendDeadline(startAt, addHours(startAt, AUTO_VISIT_AFTER_HOURS), periods);
}

/** 지금 자동 처리할 수 있는 예약의 시작 시각 상한. 시작 ≤ 이 시각이면 자동 처리 시각(autoVisitAt)이 지났다 */
export function autoVisitStartCutoff(now: Date, periods: readonly PausedPeriod[] = []): Date {
  return elapsedCutoff(now, AUTO_VISIT_AFTER_HOURS, periods);
}

/** 자동 처리 시각이 지났는지(같은 시각이면 지났다) */
export function isAutoVisitDue(startAt: Date, now: Date): boolean {
  return autoVisitAt(startAt).getTime() <= now.getTime();
}

export const VISIT_PROMPT_EVENT = 'reservation.visit_prompt';

/** 중복 방지 키의 앞부분. DB에서 이미 보냈는지 볼 때 예약 id를 붙인다 */
export const VISIT_PROMPT_DEDUPE_PREFIX = `${VISIT_PROMPT_EVENT}:owner:`;

/** 방문 처리 알림은 예약마다 한 번만 보낸다 */
export function visitPromptDedupeKey(reservationId: string): string {
  return `${VISIT_PROMPT_DEDUPE_PREFIX}${reservationId}`;
}

/**
 * 방문 처리 알림 문구와 주소(🟡 #829). 24시간은 서비스 시작부터 세므로 "24시간이 지나면" 대신 자동 처리 시각을 적는다.
 * 손님 이름·전화번호는 넣지 않는다
 */
export function visitPromptMessage(
  prompt: { reservationId: string; menuName: string; startAt: Date },
  periods: readonly PausedPeriod[] = [],
) {
  return {
    title: '방문 처리해 주세요',
    body: `${prompt.menuName} · ${formatKst(prompt.startAt)} 예약이에요. ${formatKst(autoVisitAt(prompt.startAt, periods))}에 방문 완료로 처리돼요`,
    url: `/owner/reservations/${prompt.reservationId}`,
  };
}
