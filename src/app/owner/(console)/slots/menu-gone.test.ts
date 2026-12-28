import { describe, expect, it } from 'vitest';

import { SLOT_WINDOW_ERRORS } from '@/server/slot-windows/errors';

import { chosenMenusGone, needsFreshMenus } from './menu-gone';
import { SLOT_DRAFT_ERRORS } from './slot-draft-store';

const menus = [{ id: 'cut' }, { id: 'perm' }];

describe('고른 메뉴를 숨기고 돌아왔을 때 (SLOT-23, #1034 원-6)', () => {
  it('고른 메뉴가 목록에 하나도 남지 않으면 다시 고르게 한다', () => {
    expect(chosenMenusGone(menus, ['clinic'])).toBe(true);
    expect(chosenMenusGone(menus, new Set(['clinic', 'color']))).toBe(true);
  });

  it('하나라도 남아 있거나 아직 고르지 않았으면 그대로 둔다', () => {
    expect(chosenMenusGone(menus, ['cut'])).toBe(false);
    expect(chosenMenusGone(menus, new Set(['clinic', 'perm']))).toBe(false);
    expect(chosenMenusGone(menus, [])).toBe(false);
  });

  it('서버가 메뉴가 없거나 바뀌었다고 답하면 메뉴를 새로 받는다. 시간이 겹친 것처럼 메뉴와 상관없으면 받지 않는다', () => {
    // 한 시술과 시간대 저장 함수가 숨긴 메뉴에 주는 코드
    expect(Object.keys(SLOT_DRAFT_ERRORS)).toContain('MENU_NOT_FOUND');
    expect(Object.keys(SLOT_WINDOW_ERRORS)).toContain('MENU_NOT_FOUND');
    expect(needsFreshMenus('MENU_NOT_FOUND')).toBe(true);
    expect(needsFreshMenus('MENU_CHANGED')).toBe(true);
    expect(needsFreshMenus('SLOT_OVERLAP')).toBe(false);
    expect(needsFreshMenus('WINDOW_OVERLAP')).toBe(false);
  });
});
