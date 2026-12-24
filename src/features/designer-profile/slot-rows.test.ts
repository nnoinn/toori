import { describe, expect, it } from 'vitest';

import type { SlotListItem, WindowListItem } from '@/features/map/slot-list/types';

import { withoutDesignerName } from './slot-rows';

const slot = {
  kind: 'slot',
  slotId: 'slot-1',
  menuName: '볼륨 펌',
  designerName: '도윤',
} as SlotListItem;
const window = {
  kind: 'window',
  windowId: 'window-1',
  firstMenuName: '커트',
  menuCount: 2,
  designerNames: ['도윤', '지수'],
} as WindowListItem;

describe('디자이너 창 안 지금 매물 줄 (C-312)', () => {
  it('그 디자이너의 창이라 줄마다 디자이너 이름을 다시 쓰지 않고(시간대의 "외 1명"도), 나머지 값은 그대로다', () => {
    expect(withoutDesignerName(slot)).toEqual({ ...slot, designerName: null });
    expect(withoutDesignerName(window)).toEqual({ ...window, designerNames: [] });
    // 샵 프로필 목록이 같은 값을 쓰므로 받은 값은 바꾸지 않는다
    expect(slot.designerName).toBe('도윤');
    expect(window.designerNames).toEqual(['도윤', '지수']);
  });
});
