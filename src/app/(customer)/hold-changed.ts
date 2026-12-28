// 화면을 옮기지 않았는데 내 홀딩이 바뀐 것을 위쪽 결제 중 칩·알약((tabs)/hold-bar.tsx)에 알린다.
// 칩·알약은 메뉴가 있는 화면 틀에만 있어서, 그 틀 밖의 예약 확인에서도 알릴 수 있게 window로 보낸다

const HOLD_CHANGED_EVENT = 'toori:hold-changed';

/** 칩·알약이 지금 내 홀딩을 서버에 다시 묻게 한다 */
export function announceHoldChange() {
  window.dispatchEvent(new Event(HOLD_CHANGED_EVENT));
}

/** 알릴 때마다 listener를 부른다. 그만 들을 때 부를 함수를 돌려준다 */
export function onHoldChange(listener: () => void): () => void {
  window.addEventListener(HOLD_CHANGED_EVENT, listener);
  return () => window.removeEventListener(HOLD_CHANGED_EVENT, listener);
}
