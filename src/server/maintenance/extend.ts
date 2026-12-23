// 서비스 점검(A-117)으로 막혀 있던 시간만큼 기한을 늦추는 계산(12/23 nnoinn). DB 없이 계산만 한다. 명세: docs/stage3-spec.md A-117.
// - 점검하는 동안에는 시계가 멈춘 것으로 본다. 기한까지 남은 시간은 점검이 끝난 뒤 이어서 센다
// - '결제만 멈춤'과 전체 점검 모두 환불을 막아서 둘을 나누지 않는다
import { addHours } from '@/lib/time';

/** 점검으로 막은(막을) 시간. 일찍 끝냈으면 끝낸 시각까지다 */
export type PausedPeriod = { startsAt: Date; endsAt: Date };

/** 기한을 점검으로 막힌 시간만큼 늦춘다. from은 시간을 세기 시작한 때라서, 그 전의 점검은 빼지 않는다 */
export function extendDeadline(from: Date, due: Date, periods: readonly PausedPeriod[]): Date {
  let extended = due.getTime();
  // 겹친 점검을 두 번 세지 않게 앞 점검이 끝난 때부터 센다
  let countedUntil = from.getTime();
  for (const period of periods.toSorted((a, b) => a.startsAt.getTime() - b.startsAt.getTime())) {
    const pausedFrom = Math.max(period.startsAt.getTime(), countedUntil);
    if (pausedFrom >= extended) break;
    const pausedUntil = Math.max(period.endsAt.getTime(), pausedFrom);
    extended += pausedUntil - pausedFrom;
    countedUntil = pausedUntil;
  }
  return new Date(extended);
}

/**
 * 점검으로 막힌 시간을 빼고 세어 지금 hours시간이 지난 시각. 이 시각까지 시작한 것은 기한이 지났다.
 * 기한이 지난 줄을 DB에서 고를 때 쓴다: from ≤ 이 값이면 extendDeadline(from, from + hours) ≤ now다
 */
export function elapsedCutoff(now: Date, hours: number, periods: readonly PausedPeriod[]): Date {
  let cutoff = addHours(now, -hours).getTime();
  let countedFrom = now.getTime();
  for (const period of periods.toSorted((a, b) => b.endsAt.getTime() - a.endsAt.getTime())) {
    const pausedUntil = Math.min(period.endsAt.getTime(), countedFrom);
    if (pausedUntil <= cutoff) break;
    const pausedFrom = Math.min(period.startsAt.getTime(), pausedUntil);
    cutoff -= pausedUntil - pausedFrom;
    countedFrom = pausedFrom;
  }
  return new Date(cutoff);
}
