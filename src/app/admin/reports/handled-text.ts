// 신고를 처리한 결과 문구(A-111). 화면('use client')이 가져다 쓰므로 DB 코드에 닿는 format.ts에 두지 않는다.

/** [조치함]·[문제 없음]을 누른 결과. 화면을 연 뒤에 들어온 신고가 있으면 확인 중으로 남겼다고 알려 준다 */
export function handledText(outcome: string, { handled, left }: { handled: number; left: number }) {
  const done = `신고 ${handled}건을 "${outcome}"으로 처리했어요.`;
  return left > 0 ? `${done} 그사이 새로 들어온 신고 ${left}건은 확인 중으로 남겨 뒀어요.` : done;
}
