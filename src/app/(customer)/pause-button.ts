// 서비스 점검(A-117) 때 막히는 버튼(연결 36, #919). 매물 상세·시간대 상세 [예약하기], 예약 확인 [결제하기],
// 내 예약 상세 [예약 취소]·[동의하고 취소할게요]가 같이 쓴다.
// 문구는 page.tsx가 서버에서 읽어(getHoldPauseLabel·getPaymentPauseLabel) 값으로 넘긴다. 문구는 누르기 전에 미리 알리는 것이고,
// 누를 때는 서버 함수가 다시 확인해서 막는다

/** 버튼에 보일 문구와, 점검 때문에 누를 수 없는지 */
export type PausableButton = { label: string; paused: boolean };

/** 점검 문구가 있으면 버튼을 누를 수 없게 하고 그 자리에 점검 문구를 그대로 보여 준다. 없으면 원래 문구 그대로다 */
export function pausableButton(label: string, pauseLabel: string | null): PausableButton {
  return pauseLabel ? { label: pauseLabel, paused: true } : { label, paused: false };
}
