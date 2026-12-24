/** 고른 샵에 한꺼번에 보낸 결과 문구. already는 결과를 못 받고 다시 보냈을 때 이미 받아서 뺀 샵 수 */
export function sentText({
  sent,
  failed,
  already,
}: {
  sent: number;
  failed: number;
  already: number;
}): string {
  return [
    sent > 0 && `${sent}곳에 알림을 보냈어요.`,
    already > 0 && `${already}곳은 이미 보내서 다시 보내지 않았어요.`,
    sent === 0 && already === 0 && '알림을 보내지 못했어요.',
    failed > 0 &&
      `${failed}곳은 보내지 못했어요. 승인이 풀렸거나 원장님이 탈퇴했는지 확인해 주세요.`,
  ]
    .filter(Boolean)
    .join(' ');
}
