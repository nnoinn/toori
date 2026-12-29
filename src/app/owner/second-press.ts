import type { MouseEvent } from 'react';

/**
 * 빠르게 두 번 누른 두 번째 누름이 버튼에 닿지 않게 한다(SLOT-25). 누르면 같은 자리에 다른 버튼이 나오는 버튼 줄에 붙인다.
 * 예: 시간대 등록 ③의 [다음]을 두 번 누르면, 두 번째가 새로 나온 ④의 [등록하기]를 눌러 확인할 틈 없이 올라간다.
 * 같은 버튼을 두 번 누르는 것은 pending으로 잠가서 막으므로 이것이 필요 없다.
 *
 * detail은 브라우저가 세는 '이어서 누른 횟수'다. 마우스와 터치 모두 두 번째가 2이고, 키보드로 누르면 0이다.
 * 버튼보다 먼저 받아야 해서 onClick이 아니라 onClickCapture에 넣는다. 체크박스가 든 칸에는 붙이지 않는다(빠르게 켰다 끌 수 없다)
 *
 * ```tsx
 * <div className="flex justify-end gap-2" onClickCapture={ignoreSecondPress}>
 * ```
 */
export function ignoreSecondPress(event: MouseEvent) {
  if (event.detail < 2) return;
  event.preventDefault();
  event.stopPropagation();
}
