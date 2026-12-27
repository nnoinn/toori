// 매물이 올라갔는데 답을 받지 못해 다시 눌렀을 때의 안내 (SLOT-21). 화면('use client')과 서버가 같이 쓴다.
// 매물이 두 번 올라가지 않는 것은 DB가 막는다(S-110). 여기서는 실패한 것처럼 보이지 않게 이미 올라갔다고 알려 준다

import type { TimeRange } from './slot-time';

/** 올리려는 매물이 이미 있을 때. 화면은 대시보드로 가는 버튼을 같이 보여 준다 */
export const ALREADY_POSTED = {
  code: 'ALREADY_POSTED',
  message: '이미 올라간 매물이에요',
} as const;

/** 연결이 끊겨 서버의 답을 받지 못했을 때. 이미 저장됐어도 다시 누르면 하나만 남으므로 다시 누르게 한다 */
export const RESULT_UNKNOWN_MESSAGE = '결과를 받지 못했어요. 연결을 확인하고 다시 눌러 주세요';

/** 판매 중인 시간대의 시간과 서비스 */
export type PostedWindow = TimeRange & { menuIds: readonly string[] };

/**
 * 올리려는 시간대마다 시간과 서비스가 똑같은 시간대가 이미 있는지. 할인율은 보지 않는다(한 시술 매물도 서비스와 시작 시각만 본다).
 * 한 번에 올리는 시간대는 모두 같이 저장되므로, 하나라도 없으면 다시 누른 것이 아니다
 */
export function windowsAlreadyPosted(
  input: { ranges: readonly TimeRange[]; menuIds: readonly string[] },
  posted: readonly PostedWindow[],
): boolean {
  const menuIds = new Set(input.menuIds);
  return (
    input.ranges.length > 0 &&
    input.ranges.every((range) =>
      posted.some(
        (window) =>
          window.start.getTime() === range.start.getTime() &&
          window.end.getTime() === range.end.getTime() &&
          window.menuIds.length === menuIds.size &&
          window.menuIds.every((id) => menuIds.has(id)),
      ),
    )
  );
}
