import { describe, expect, it, vi } from 'vitest';

import { SIGNED_IN_USER_KEY, signedInAs, watchAccount } from './account-watch';

// 브라우저 하나에 탭 여러 개(#1012 49번). 탭끼리 저장소(localStorage)를 같이 쓰고, 한 탭이 값을 바꾸면 다른 탭에만 storage 알림이 간다.
// 진짜 탭 두 개는 tests/e2e/two-tabs.spec.ts가 본다
function openBrowser() {
  const saved = new Map<string, string>();
  const tabs: EventTarget[] = [];
  function openTab() {
    const tab = Object.assign(new EventTarget(), {
      location: { reload: vi.fn() },
      localStorage: {
        getItem: (key: string) => saved.get(key) ?? null,
        setItem: (key: string, value: string) => {
          if (saved.get(key) === value) return;
          saved.set(key, value);
          tabs.filter((other) => other !== tab).forEach((other) => sendTo(other, 'storage'));
        },
      },
    });
    tabs.push(tab);
    return tab;
  }
  return { openTab, saved };
}

const sendTo = (tab: EventTarget, type: string) => tab.dispatchEvent(new Event(type));

describe('watchAccount (열어 둔 다른 탭에서 로그인이 바뀜)', () => {
  it('다른 탭에서 로그아웃하면 이 탭을 새로 연다. 앞 계정의 이름·예약이 남지 않는다', () => {
    const { openTab } = openBrowser();
    const [mine, other] = [openTab(), openTab()];
    watchAccount('user-a', true, mine);
    watchAccount('user-a', true, other);
    expect(mine.location.reload).not.toHaveBeenCalled();

    // 로그아웃하면 그 탭은 첫 화면을 통째로 새로 연다(useSignOut)
    watchAccount(null, true, other);
    expect(mine.location.reload).toHaveBeenCalled();
    expect(other.location.reload).not.toHaveBeenCalled();
  });

  it('다른 탭에서 다른 계정으로 로그인하면 이 탭을 새로 연다. 앞 계정의 칸으로 지금 계정에 저장하지 않는다', () => {
    const { openTab } = openBrowser();
    const [mine, other] = [openTab(), openTab()];
    watchAccount('user-a', true, mine);
    watchAccount('user-b', true, other);
    expect(mine.location.reload).toHaveBeenCalled();
    expect(other.location.reload).not.toHaveBeenCalled();
  });

  it('다른 탭에서 같은 사람이 고객·원장님 쪽을 바꾸면 이 탭을 새로 연다', () => {
    const { openTab } = openBrowser();
    const [mine, other] = [openTab(), openTab()];
    watchAccount(signedInAs({ userId: 'user-a', mode: 'owner' }), true, mine);
    watchAccount(signedInAs({ userId: 'user-a', mode: 'owner' }), true, other);
    expect(mine.location.reload).not.toHaveBeenCalled();

    // 로그인 화면의 [고객으로 계속하기]. 누른 탭은 보던 화면으로 그대로 옮겨 간다
    watchAccount(signedInAs({ userId: 'user-a', mode: 'customer' }), true, other);
    expect(mine.location.reload).toHaveBeenCalled();
    expect(other.location.reload).not.toHaveBeenCalled();
  });

  it('같은 계정으로 탭을 더 열거나 다른 값(최근 본 매물 등)이 바뀌면 그대로 둔다', () => {
    const { openTab } = openBrowser();
    const [mine, other] = [openTab(), openTab()];
    watchAccount('user-a', true, mine);
    watchAccount('user-a', true, other);
    other.localStorage.setItem('toori:recent-slots', '[]');
    expect(mine.location.reload).not.toHaveBeenCalled();
  });

  it('로그인하지 않은 탭은 다른 탭에서 로그인해도 그대로 둔다. 앞 계정의 정보가 없다', () => {
    const { openTab } = openBrowser();
    const [mine, other] = [openTab(), openTab()];
    watchAccount(null, true, mine);
    watchAccount('user-a', true, other);
    expect(mine.location.reload).not.toHaveBeenCalled();
  });

  it('알림을 받지 못한 탭(뒤로 가기로 되살아난 화면, 잠든 탭)은 다시 보일 때 확인한다', () => {
    for (const type of ['pageshow', 'visibilitychange']) {
      const { openTab, saved } = openBrowser();
      const mine = openTab();
      watchAccount('user-a', true, mine);
      sendTo(mine, type);
      expect(mine.location.reload).not.toHaveBeenCalled();
      saved.set(SIGNED_IN_USER_KEY, '');
      sendTo(mine, type);
      expect(mine.location.reload).toHaveBeenCalledTimes(1);
    }
  });

  it('앱 안에서 화면을 옮겨 돌아온 틀은 예전 계정을 다시 적지 않고, 그 사이 바뀌었는지 본다', () => {
    const { openTab, saved } = openBrowser();
    const mine = openTab();
    // 원장님 화면에 가 있는 동안 고객 화면 틀은 숨어서 알림을 받지 못한다(Activity)
    const stop = watchAccount('user-a', true, mine);
    stop();
    saved.set(SIGNED_IN_USER_KEY, 'user-b');
    watchAccount('user-a', false, mine);
    expect(saved.get(SIGNED_IN_USER_KEY)).toBe('user-b');
    expect(mine.location.reload).toHaveBeenCalledTimes(1);
  });

  it('그만 보면 알림이 와도 새로 열지 않는다', () => {
    const { openTab } = openBrowser();
    const [mine, other] = [openTab(), openTab()];
    watchAccount('user-a', true, mine)();
    watchAccount(null, true, other);
    expect(mine.location.reload).not.toHaveBeenCalled();
  });

  it('저장소를 쓸 수 없는 브라우저에서도 화면은 그대로 쓴다', () => {
    const { openTab } = openBrowser();
    const blocked = Object.defineProperty(openTab(), 'localStorage', {
      get: () => {
        throw new Error('막혀 있음');
      },
    });
    expect(() => watchAccount('user-a', true, blocked)()).not.toThrow();
    expect(blocked.location.reload).not.toHaveBeenCalled();
  });
});
