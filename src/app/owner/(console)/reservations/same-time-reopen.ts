// 원장님 사정 취소 뒤 [다시 열기] 문구 (S-110, SAME-05·07, #787). 화면('use client')과 테스트가 같이 쓴다.
// 원장님 사정으로 취소하면 같이 마감된 같은 시간 매물은 저절로 열리지 않는다. 취소를 마친 창과 예약 상세(시작 전까지)에서
// 원장님에게 다시 열지 묻는다. 상태와 개수는 서버(readSameTimeReopen·reopenSameTimeAfterOwnerFault, 강규민 same-time.ts)가 준다.

/** 다시 열 수 있는 것: 같이 마감된 한 시술 매물 수, 그 시간이 막혀 있는 시간대 수 */
export type ReopenCounts = { slotCount: number; windowCount: number };

/** 다시 열 수 없는 이유(서버 상태 이름 그대로) */
export type ReopenBlockedStatus = 'done' | 'not_owner_fault' | 'started' | 'shop_closed';

export const REOPEN_TITLE = '같이 마감된 매물 다시 열기';
export const REOPEN_SUBMIT = '다시 열기';
export const REOPEN_LATER = '나중에';
export const REOPEN_LATER_NOTE = '서비스 시작 전까지 예약 상세에서도 다시 열 수 있어요';
export const REOPEN_FAILED = '다시 열지 못했어요. 잠시 뒤에 다시 해 주세요';

/** 다시 열지 묻는 문구. 한 시술 매물이 있으면 그 수를 묻고, 막힌 시간대는 같이 풀린다고 덧붙인다 */
export function reopenQuestion({ slotCount, windowCount }: ReopenCounts): string[] {
  const lines: string[] = [];
  if (slotCount > 0) {
    lines.push(`이 예약 때문에 같이 마감된 매물 ${slotCount}개를 다시 열까요?`);
    if (windowCount > 0)
      lines.push(`시간대 매물 ${windowCount}개에서 막아 둔 이 시간도 같이 풀려요.`);
  } else if (windowCount > 0) {
    lines.push(`시간대 매물 ${windowCount}개에서 막아 둔 이 시간을 다시 열까요?`);
  }
  lines.push('그 시간에 다른 손님을 받을 수 있을 때만 열어 주세요.');
  return lines;
}

/** 다시 연 뒤 결과. 개수는 서버가 실제로 연 매물 수와 풀린 시간대 수다 */
export function reopenDoneText({ slotCount, windowCount }: ReopenCounts): string {
  const parts: string[] = [];
  if (slotCount > 0) parts.push(`매물 ${slotCount}개를 다시 열었어요.`);
  if (windowCount > 0) parts.push(`시간대 매물 ${windowCount}개에서 막아 둔 시간도 풀었어요.`);
  return parts.length > 0 ? parts.join(' ') : '다시 열었어요.';
}

/** [다시 열기]를 눌렀지만 열지 못했을 때(그사이 상태가 바뀜) 이유 */
export const REOPEN_BLOCKED_MESSAGES: Record<ReopenBlockedStatus, string> = {
  done: '이미 다시 열었어요',
  not_owner_fault: '원장님 사정으로 취소한 예약만 다시 열 수 있어요',
  started: '서비스 시작 시각이 지나서 다시 열 수 없어요',
  shop_closed: '지금은 새 매물을 게시할 수 없는 샵이라 다시 열 수 없어요',
};

/** [다시 열기]의 서버 결과(reopenOwnerFaultSameTime). available은 아직 열 수 있는데 열지 못한 것 */
type ReopenResult =
  ({ status: 'reopened' | 'available' } & ReopenCounts) | { status: ReopenBlockedStatus };

/** [다시 열기]를 누른 뒤 화면에 보일 것: 연 개수, 더 열 수 없는 까닭, 다시 누르라는 안내 */
export type ReopenOutcome =
  | { kind: 'done'; counts: ReopenCounts }
  | { kind: 'blocked'; reason: string }
  | { kind: 'retry'; message: string };

/** 더 열 수 없으면(blocked) 까닭만 남기고 버튼을 없앤다. 다시 눌러도 같은 답이다(SAME-10, #1034 114번) */
export function reopenOutcome(result: ReopenResult): ReopenOutcome {
  if (result.status === 'reopened') {
    const { slotCount, windowCount } = result;
    return { kind: 'done', counts: { slotCount, windowCount } };
  }
  if (result.status === 'available') return { kind: 'retry', message: REOPEN_FAILED };
  return { kind: 'blocked', reason: REOPEN_BLOCKED_MESSAGES[result.status] };
}
