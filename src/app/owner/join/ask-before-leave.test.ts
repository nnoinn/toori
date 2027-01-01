import { describe, expect, it } from 'vitest';

import { SIGNED_IN_USER_KEY } from '@/components/ui/account-watch';

import { askBeforeLeave } from './ask-before-leave';

// 진짜 브라우저 창이 뜨는지는 tests/e2e/owner-shopless-join.spec.ts가 본다
function openTab(readAccount: () => string | null = () => 'user-a:owner') {
  return Object.assign(new EventTarget(), {
    localStorage: {
      getItem: (key: string) => (key === SIGNED_IN_USER_KEY ? readAccount() : null),
    },
  });
}

/** 새로 고침하거나 창을 닫는다. 브라우저가 나갈지 물으면 true */
const leave = (tab: EventTarget) =>
  !tab.dispatchEvent(new Event('beforeunload', { cancelable: true }));

describe('askBeforeLeave (입점 신청을 적다가 나감)', () => {
  it('새로 고침하거나 창을 닫으면 묻고, 그만 보면 묻지 않는다(OWNER-10)', () => {
    const tab = openTab();
    const stop = askBeforeLeave(tab);
    expect(leave(tab)).toBe(true);
    stop();
    expect(leave(tab)).toBe(false);
  });

  it('다른 탭에서 로그아웃하거나 계정을 바꿔 이 탭이 새로 열릴 때는 묻지 않는다(OWNER-10)', () => {
    let account: string | null = 'user-a:owner';
    const tab = openTab(() => account);
    askBeforeLeave(tab);
    account = '';
    expect(leave(tab)).toBe(false);
    account = 'user-b:owner';
    expect(leave(tab)).toBe(false);
  });

  it('저장소를 쓸 수 없는 브라우저에서도 묻는다', () => {
    const tab = openTab(() => {
      throw new Error('SecurityError');
    });
    askBeforeLeave(tab);
    expect(leave(tab)).toBe(true);
  });
});
