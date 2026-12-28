import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { fail, ok, type Result } from '@/lib/result';

import { HOLD_CHECK_SECONDS, type HoldCheck, watchHold } from './hold-watch';

// 다른 손님이 결제 중인 매물을 보고 있는 화면 하나. 진짜 화면은 tests/e2e/hold-return.spec.ts가 본다
function openScreen({ shownAgain = false } = {}) {
  const page = Object.assign(new EventTarget(), {
    visibilityState: 'visible' as DocumentVisibilityState,
  });
  const ask = vi.fn(() => Promise.resolve<Result<HoldCheck>>(ok('waiting')));
  const changed = vi.fn(() => Promise.resolve());
  const stop = watchHold({ ask, changed, shownAgain }, page);
  return {
    ask,
    changed,
    stop,
    look(visibilityState: DocumentVisibilityState) {
      page.visibilityState = visibilityState;
      page.dispatchEvent(new Event('visibilitychange'));
    },
  };
}

/** 확인할 차례를 times번 흘린다 */
const turns = (times = 1) => vi.advanceTimersByTimeAsync(times * HOLD_CHECK_SECONDS * 1000);

/** 시간은 그대로 두고, 온 답만 처리한다 */
const settle = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('watchHold (다른 손님이 결제 중이던 매물이 풀렸는지 보기, SHOW-41)', () => {
  it('막 연 화면은 서버가 방금 그렸으니 바로 묻지 않고, 그 뒤로 정한 간격마다 묻는다', async () => {
    const screen = openScreen();
    await settle();
    expect(screen.ask).not.toHaveBeenCalled();
    await turns(3);
    expect(screen.ask).toHaveBeenCalledTimes(3);
    // 아직 결제 중이면 화면은 그대로다
    expect(screen.changed).not.toHaveBeenCalled();
  });

  it('풀렸거나 앞 손님이 예약했으면 화면을 새로 읽는다', async () => {
    const screen = openScreen();
    screen.ask.mockResolvedValueOnce(ok('changed'));
    await turns();
    expect(screen.changed).toHaveBeenCalledTimes(1);
  });

  it('화면이 숨겨져 있으면 쉬고, 다시 보이면 바로 한 번 묻고 이어서 묻는다', async () => {
    const screen = openScreen();
    screen.look('hidden');
    await turns(10);
    expect(screen.ask).not.toHaveBeenCalled();
    screen.look('visible');
    expect(screen.ask).toHaveBeenCalledTimes(1);
    await turns();
    expect(screen.ask).toHaveBeenCalledTimes(2);
  });

  it('앱 안의 다른 화면에 갔다가 돌아오면 바로 한 번 묻는다. 떠나기 전 모습이 그대로 보여서다', async () => {
    const screen = openScreen({ shownAgain: true });
    expect(screen.ask).toHaveBeenCalledTimes(1);
    await turns();
    expect(screen.ask).toHaveBeenCalledTimes(2);
  });

  it('확인하지 못하면(연결이 끊김, 서버 문제) 화면을 그대로 두고 다음 차례에 다시 묻는다', async () => {
    const screen = openScreen();
    screen.ask.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    screen.ask.mockResolvedValueOnce(fail('LOAD_FAILED', '확인하지 못했어요'));
    await turns(2);
    expect(screen.changed).not.toHaveBeenCalled();
    screen.ask.mockResolvedValueOnce(ok('changed'));
    await turns();
    expect(screen.changed).toHaveBeenCalledTimes(1);
  });

  it('답이 늦으면 그 답이 올 때까지 또 묻지 않는다', async () => {
    const screen = openScreen();
    let answer: (result: Result<HoldCheck>) => void = () => {};
    screen.ask.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    await turns(3);
    screen.look('visible');
    expect(screen.ask).toHaveBeenCalledTimes(1);
    answer(ok('waiting'));
    await turns();
    expect(screen.ask).toHaveBeenCalledTimes(2);
  });

  it('열려 있는 창이 닫히기를 기다리는 동안에는 또 묻거나 또 읽지 않는다', async () => {
    const screen = openScreen();
    let closed = () => {};
    screen.changed.mockReturnValueOnce(new Promise<void>((resolve) => (closed = resolve)));
    screen.ask.mockResolvedValue(ok('changed'));
    await turns(3);
    expect(screen.ask).toHaveBeenCalledTimes(1);
    expect(screen.changed).toHaveBeenCalledTimes(1);
    closed();
    await turns();
    expect(screen.changed).toHaveBeenCalledTimes(2);
  });

  it('더 기다릴 것이 없으면 그만 묻고 화면도 그대로 둔다', async () => {
    const screen = openScreen();
    screen.ask.mockResolvedValueOnce(ok('over'));
    await turns();
    screen.look('visible');
    await turns(5);
    expect(screen.ask).toHaveBeenCalledTimes(1);
    expect(screen.changed).not.toHaveBeenCalled();
  });

  it('화면을 떠나면 더 묻지 않고, 떠난 뒤에 온 답으로 다른 화면을 새로 읽지 않는다', async () => {
    const screen = openScreen();
    let answer: (result: Result<HoldCheck>) => void = () => {};
    screen.ask.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    await turns();
    screen.stop();
    answer(ok('changed'));
    await turns(3);
    screen.look('visible');
    expect(screen.ask).toHaveBeenCalledTimes(1);
    expect(screen.changed).not.toHaveBeenCalled();
  });
});
