// 메뉴 수정 창을 연 사이 다른 사람이 그 메뉴를 고쳤는지 (SLOT-19, #1034 원-3). 기댓값은 docs/stage3-spec.md
// "매물과 메뉴를 같이 고치거나, 열어 둔 사이 바뀔 때"
import { describe, expect, it } from 'vitest';

import type { MenuValues } from './menu';
import { menuEditedByOther, openedMenu, type OpenedMenu } from './menu-edit';

const OPENED: OpenedMenu = {
  serviceType: 'cut',
  name: '커트',
  listPrice: 20000,
  durationMinutes: 30,
  description: '샴푸 포함',
  designerId: 'designer-1',
  extraOptions: [
    { name: '어깨 아래', amount: 5000, group: '기장 추가' },
    { name: '두피 관리', amount: 10000, group: null },
  ],
};

const values = (change: Partial<MenuValues> = {}): MenuValues => ({
  serviceType: 'cut',
  name: '커트',
  listPrice: 25000,
  durationMinutes: 30,
  description: '샴푸 포함',
  designer: { kind: 'pick', id: 'designer-1' },
  extraOptions: [
    { id: 'a', name: '어깨 아래', amount: 5000, group: '기장 추가' },
    { id: 'b', name: '두피 관리', amount: 10000 },
  ],
  ...change,
});

describe('메뉴 수정 창을 연 사이 다른 사람이 고쳤는지 (SLOT-19)', () => {
  it('연 때와 지금 값이 같으면 저장한다', () => {
    expect(menuEditedByOther(OPENED, OPENED, values())).toBe(false);
  });

  it('창에서 고치는 값 중 하나라도 다른 사람이 바꿨으면 저장하지 않는다', () => {
    const changes: Partial<OpenedMenu>[] = [
      { serviceType: 'perm' },
      { name: '남성 커트' },
      { listPrice: 22000 },
      { durationMinutes: 60 },
      { description: null },
      { designerId: null },
      { extraOptions: [] },
      { extraOptions: [{ ...OPENED.extraOptions[0], amount: 7000 }, OPENED.extraOptions[1]] },
      { extraOptions: [{ ...OPENED.extraOptions[0], group: null }, OPENED.extraOptions[1]] },
      { extraOptions: [...OPENED.extraOptions].reverse() },
    ];
    for (const change of changes) {
      expect(
        menuEditedByOther({ ...OPENED, ...change }, OPENED, values()),
        JSON.stringify(change),
      ).toBe(true);
    }
  });

  it('지금 값이 저장하려는 값과 이미 같으면 막지 않는다(저장됐는데 답을 받지 못해 다시 누른 때)', () => {
    expect(menuEditedByOther({ ...OPENED, listPrice: 25000 }, OPENED, values())).toBe(false);
  });

  it('연 때의 값을 보내지 않았거나 모양이 틀리면 비교할 수 없으므로 저장하지 않는다', () => {
    for (const opened of [undefined, null, {}, { ...OPENED, listPrice: '20,000' }]) {
      expect(menuEditedByOther(OPENED, opened, values())).toBe(true);
    }
  });

  it('메뉴 줄에서 비교할 값만 고른다. 디자이너는 이름이 아니라 id로 봐서 이름만 바뀐 것으로는 막히지 않는다', () => {
    const row = {
      ...OPENED,
      designerName: '지수',
      extraOptions: values().extraOptions,
    };
    expect(openedMenu(row)).toEqual(OPENED);
    const renamed = { ...row, designerName: '한지수' };
    expect(menuEditedByOther(openedMenu(renamed), openedMenu(row), values())).toBe(false);
  });
});
