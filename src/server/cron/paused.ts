// 전체 점검(A-117) 중이라 아무 일도 하지 않은 예약 작업의 결과. 여섯 작업이 모두 같은 모양으로 남긴다(run-job.ts).
// 운영자 예약 작업 화면도 쓰므로 여기서 서버 전용 파일을 불러오지 않는다.

export type CronPaused = { paused: true };

/**
 * 아무 일도 하지 않고 쉰 실행의 결과인지. '결제만 멈춤'에 주문·취소 정리만 쉰 결제 정리(PaymentsSweepSummary)는
 * 시간대 칸 개수도 같이 남겨서 아니다
 */
export function isPaused(summary: unknown): summary is CronPaused {
  if (typeof summary !== 'object' || summary === null) return false;
  return 'paused' in summary && summary.paused === true && Object.keys(summary).length === 1;
}
