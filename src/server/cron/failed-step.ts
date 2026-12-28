// 여러 일을 묶은 예약 작업(결제 정리·리마인드·새 매물 알림)에서 하지 못한 일을 실행 기록에 남기는 모양(#1023 서-8·서-9·서-22).
// 운영자 예약 작업 화면도 쓰므로 여기서 서버 전용 파일을 불러오지 않는다(paused.ts와 같다).

/** 하지 못한 일 하나. 처리 개수 자리에 대신 남는다. stepError는 오류 이름과 메시지 첫 줄이다(describeCronError) */
export type FailedStep = { stepError: string };

export function isFailedStep(value: unknown): value is FailedStep {
  return (
    typeof value === 'object' &&
    value !== null &&
    'stepError' in value &&
    typeof value.stepError === 'string'
  );
}

/**
 * 묶은 일 중 하나라도 하지 못한 실행. 나머지 일은 했으므로 그 처리 개수(summary)도 같이 들고 있다.
 * 실행 기록은 실패로 남고(3번 이어지면 운영자 경고), 처리 개수 칸에는 한 일과 하지 못한 일이 함께 남는다(run-log.ts)
 */
export class CronStepsError extends Error {
  override readonly name = 'CronStepsError';

  constructor(
    readonly summary: Record<string, unknown>,
    /** 정한 시간 안에 끝나지 않은 일이 있는지. 있으면 이번 실행에서 다른 일을 더 시작하지 않는다 */
    readonly timedOut: boolean,
  ) {
    const failed = Object.entries(summary).flatMap(([step, value]) =>
      isFailedStep(value) ? [`${step} ${value.stepError}`] : [],
    );
    super(failed.join(', '));
  }
}
