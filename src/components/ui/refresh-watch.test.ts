import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AUTO_REFRESH_SECONDS, NOTIFICATION_CHECK_SECONDS } from '@/server/policy';

import { announceChecked, watchForRefresh } from './refresh-watch';

/** 보고 있는 브라우저 탭 */
function openTab() {
  const page = Object.assign(new EventTarget(), {
    visibilityState: 'visible' as DocumentVisibilityState,
  });
  return Object.assign(new EventTarget(), { document: page });
}

// 열어 둔 화면 하나. 화면 안내처럼 1분마다 서버에 새 알림을 묻고 답을 알린다. 진짜 화면은 tests/e2e/owner-auto-refresh.spec.ts가 본다
function openScreen({ shownAgain = false, tab = openTab() } = {}) {
  const refresh = vi.fn(() => Promise.resolve());
  const stop = watchForRefresh(refresh, shownAgain, tab);
  return {
    refresh,
    stop,
    /** 서버가 새 알림 확인에 답했다 */
    answered(fresh = 0) {
      announceChecked(fresh, tab);
    },
    look(visibilityState: DocumentVisibilityState) {
      tab.document.visibilityState = visibilityState;
      tab.document.dispatchEvent(new Event('visibilitychange'));
    },
  };
}

/** 시간을 흘린다. 화면 안내가 1분마다 묻고, 서버가 답하면 알린다 */
async function wait(screen: ReturnType<typeof openScreen>, seconds: number, serverUp = true) {
  for (let at = 0; at < seconds; at += NOTIFICATION_CHECK_SECONDS) {
    await vi.advanceTimersByTimeAsync(NOTIFICATION_CHECK_SECONDS * 1000);
    if (serverUp) screen.answered();
  }
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('watchForRefresh (열어 둔 화면을 저절로 새로 읽기, STATUS-06)', () => {
  it('막 연 화면은 서버가 방금 그렸으니 읽지 않는다', () => {
    const screen = openScreen();
    screen.answered();
    expect(screen.refresh).not.toHaveBeenCalled();
  });

  it('새 알림(예약·취소)이 오면 바로 읽는다', () => {
    const screen = openScreen();
    screen.answered(1);
    expect(screen.refresh).toHaveBeenCalledTimes(1);
  });

  it('화면이 켜지는 사이에 온 새 알림도 놓치지 않고, 켜지자마자 한 번 읽는다(12/27)', () => {
    const tab = openTab();
    announceChecked(1, tab);
    expect(openScreen({ tab }).refresh).toHaveBeenCalledTimes(1);
    expect(openScreen({ tab }).refresh).not.toHaveBeenCalled();
  });

  it('화면이 켜지는 사이에 답이 왔어도 새 알림이 없었거나, 온 지 10초가 지났거나, 앞 화면이 들은 알림이면 읽지 않는다', () => {
    const tab = openTab();
    announceChecked(0, tab);
    expect(openScreen({ tab }).refresh).not.toHaveBeenCalled();

    const later = openTab();
    announceChecked(1, later);
    vi.advanceTimersByTime(10_000);
    expect(openScreen({ tab: later }).refresh).not.toHaveBeenCalled();

    const moved = openTab();
    const first = openScreen({ tab: moved });
    first.answered(1);
    first.stop();
    expect(openScreen({ tab: moved }).refresh).not.toHaveBeenCalled();
  });

  it('새 알림이 없으면 5분마다 읽는다', async () => {
    const screen = openScreen();
    await wait(screen, AUTO_REFRESH_SECONDS - NOTIFICATION_CHECK_SECONDS);
    expect(screen.refresh).not.toHaveBeenCalled();
    await wait(screen, NOTIFICATION_CHECK_SECONDS);
    expect(screen.refresh).toHaveBeenCalledTimes(1);
    await wait(screen, AUTO_REFRESH_SECONDS);
    expect(screen.refresh).toHaveBeenCalledTimes(2);
  });

  it('다른 탭이나 앱에 갔다가 돌아오면 서버가 답하는 대로 한 번 읽는다', () => {
    const screen = openScreen();
    screen.look('hidden');
    screen.look('visible');
    expect(screen.refresh).not.toHaveBeenCalled();
    screen.answered();
    screen.answered();
    expect(screen.refresh).toHaveBeenCalledTimes(1);
  });

  it('앱 안의 다른 화면에 갔다가 뒤로 돌아오면 바로 읽는다', () => {
    expect(openScreen({ shownAgain: true }).refresh).toHaveBeenCalledTimes(1);
  });

  it('서버가 답하지 않는 동안(연결이 끊김, 서버 문제)에는 읽지 않고, 다시 답하면 읽는다. 보던 화면이 오류 화면으로 바뀌지 않는다', async () => {
    const screen = openScreen();
    await wait(screen, 60 * 60, false);
    expect(screen.refresh).not.toHaveBeenCalled();
    screen.answered();
    expect(screen.refresh).toHaveBeenCalledTimes(1);
  });

  it('앞에서 부른 것이 창이 닫히기를 기다리는 동안에는 또 부르지 않고, 끝난 뒤에 온 알림은 다시 읽는다', async () => {
    const screen = openScreen();
    let closed = () => {};
    screen.refresh.mockReturnValueOnce(new Promise<void>((resolve) => (closed = resolve)));
    screen.answered(1);
    screen.answered(1);
    screen.answered(1);
    expect(screen.refresh).toHaveBeenCalledTimes(1);
    closed();
    await vi.advanceTimersByTimeAsync(0);
    screen.answered(1);
    expect(screen.refresh).toHaveBeenCalledTimes(2);
  });

  it('화면을 떠나면 더 읽지 않는다', () => {
    const screen = openScreen();
    screen.stop();
    screen.look('visible');
    screen.answered(1);
    expect(screen.refresh).not.toHaveBeenCalled();
  });
});
