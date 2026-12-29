import type { MouseEvent } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { ignoreSecondPress, isSecondPress, SECOND_PRESS_MS } from './second-press';

// SLOT-25. 단계가 바뀌며 같은 자리에 새 버튼이 나오면, 빠르게 두 번 누른 두 번째가 새 버튼을 누른다(#1034 93번)
function press(detail: number) {
  const event = { detail, preventDefault: vi.fn(), stopPropagation: vi.fn() };
  ignoreSecondPress(event as unknown as MouseEvent);
  return {
    stopped: event.stopPropagation.mock.calls.length === 1,
    prevented: event.preventDefault.mock.calls.length === 1,
  };
}

describe('ignoreSecondPress', () => {
  it('빠르게 이어서 누른 두 번째부터 버튼에 닿지 않게 한다', () => {
    expect(press(2)).toEqual({ stopped: true, prevented: true });
    expect(press(3)).toEqual({ stopped: true, prevented: true });
  });

  it('한 번 누르거나 키보드로 누르면 그대로 둔다', () => {
    expect(press(1)).toEqual({ stopped: false, prevented: false });
    // Enter·스페이스로 누르면 횟수가 0이다
    expect(press(0)).toEqual({ stopped: false, prevented: false });
  });
});

describe('isSecondPress', () => {
  it('단계가 바뀐 지 0.5초가 안 됐으면 이어서 누른 두 번째로 보고, 그 뒤나 바뀐 적이 없으면 아니다', () => {
    const changedAt = Date.now();
    expect(isSecondPress(changedAt, changedAt)).toBe(true);
    expect(isSecondPress(changedAt, changedAt + SECOND_PRESS_MS - 1)).toBe(true);
    expect(isSecondPress(changedAt, changedAt + SECOND_PRESS_MS)).toBe(false);
    expect(isSecondPress(0, changedAt)).toBe(false);
  });
});
