// 활동이 줄어든 샵에 한꺼번에 보낸 결과 문구 (A-112, 3-1 점검 56번)

import { expect, it } from 'vitest';

import { sentText } from './sent-text';

const FAILED = '곳은 보내지 못했어요. 승인이 풀렸거나 원장님이 탈퇴했는지 확인해 주세요.';

it.each([
  [{ sent: 3, failed: 0, already: 0 }, '3곳에 알림을 보냈어요.'],
  [{ sent: 2, failed: 1, already: 0 }, `2곳에 알림을 보냈어요. 1${FAILED}`],
  [{ sent: 0, failed: 2, already: 0 }, `알림을 보내지 못했어요. 2${FAILED}`],
  // 연결이 끊긴 뒤 다시 보냈을 때
  [
    { sent: 1, failed: 0, already: 2 },
    '1곳에 알림을 보냈어요. 2곳은 이미 보내서 다시 보내지 않았어요.',
  ],
  [{ sent: 0, failed: 0, already: 3 }, '3곳은 이미 보내서 다시 보내지 않았어요.'],
])('%o → %s', (summary, text) => {
  expect(sentText(summary)).toBe(text);
});
