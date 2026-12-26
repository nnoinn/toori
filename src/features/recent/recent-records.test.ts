import { describe, expect, it, vi } from 'vitest';

import {
  clearRecentRecords,
  RECENT_SEARCH_KEY,
  RECENT_SLOTS_EVENT,
  RECENT_SLOTS_KEY,
} from './recent-records';

// 로그아웃·탈퇴하면 이 기기의 최근 본 매물(C-212)과 최근 검색어(C-210)를 지운다(#1012 49번, 12/26 정찬형).
// 진짜 브라우저에서 지워지는지는 tests/e2e/logout.spec.ts와 customer-withdraw.spec.ts가 본다
function openTab(saved: Map<string, string>) {
  return Object.assign(new EventTarget(), {
    localStorage: { removeItem: (key: string) => void saved.delete(key) },
  });
}

describe('clearRecentRecords (이 기기의 최근 본 매물과 최근 검색어)', () => {
  it('두 기록만 지우고, 로그인 표시나 푸시 알림 기억 같은 다른 값은 그대로 둔다', () => {
    const saved = new Map([
      [RECENT_SLOTS_KEY, '[{"kind":"slot","id":"1"}]'],
      [RECENT_SEARCH_KEY, '["펌"]'],
      ['toori:signed-in-user', 'user-a'],
      ['toori:push-restore', '{}'],
    ]);
    clearRecentRecords(openTab(saved));
    expect([...saved.keys()]).toEqual(['toori:signed-in-user', 'toori:push-restore']);
  });

  it('보고 있던 화면의 [최근 본 매물] 버튼이 바로 사라지게 알린다', () => {
    const tab = openTab(new Map());
    const changed = vi.fn();
    tab.addEventListener(RECENT_SLOTS_EVENT, changed);
    clearRecentRecords(tab);
    expect(changed).toHaveBeenCalledTimes(1);
  });

  it('저장소를 쓸 수 없는 브라우저(사생활 보호 창 등)에서도 로그아웃이 멈추지 않는다', () => {
    class BlockedTab extends EventTarget {
      get localStorage(): Pick<Storage, 'removeItem'> {
        throw new Error('막힘');
      }
    }
    expect(() => clearRecentRecords(new BlockedTab())).not.toThrow();
  });
});
