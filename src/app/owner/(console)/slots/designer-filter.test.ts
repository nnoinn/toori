import { describe, expect, it } from 'vitest';

import {
  designerChoices,
  filterByDesigners,
  groupByDesigner,
  toggleDesigner,
} from './designer-filter';

// 디자이너 두 명(지수·민지)과 이름이 빈 서비스가 섞인 샵. 서비스 순서는 메뉴 가격표 순서다
const menus = [
  { id: 'cut-jisu', designerName: '지수' },
  { id: 'cut-minji', designerName: '민지' },
  { id: 'shampoo', designerName: null },
  { id: 'perm-jisu', designerName: '지수' },
];
const ids = (items: readonly { id: string }[]) => items.map((item) => item.id);

describe('designerChoices', () => {
  it('서비스 순서대로 처음 나온 이름부터 한 번씩', () => {
    expect(designerChoices(menus)).toEqual(['지수', '민지']);
  });

  it('이름이 하나도 없는 샵은 빈 목록(체크박스를 그리지 않는다)', () => {
    expect(designerChoices([{ designerName: null }, { designerName: null }])).toEqual([]);
  });
});

describe('filterByDesigners (S-110)', () => {
  it('아무도 고르지 않으면 [전체]라 모든 서비스가 보인다', () => {
    expect(ids(filterByDesigners(menus, []))).toEqual(ids(menus));
  });

  it('고른 디자이너의 서비스만 보이고, 이름이 빈 서비스는 늘 보인다(12/1 결정)', () => {
    expect(ids(filterByDesigners(menus, ['지수']))).toEqual(['cut-jisu', 'shampoo', 'perm-jisu']);
    expect(ids(filterByDesigners(menus, ['민지']))).toEqual(['cut-minji', 'shampoo']);
  });

  it('여러 명을 고를 수 있다', () => {
    expect(ids(filterByDesigners(menus, ['민지', '지수']))).toEqual(ids(menus));
  });
});

describe('toggleDesigner', () => {
  it('켜고 끄며, 모두 끄면 빈 목록([전체])이 된다', () => {
    expect(toggleDesigner([], '지수')).toEqual(['지수']);
    expect(toggleDesigner(['지수'], '민지')).toEqual(['지수', '민지']);
    expect(toggleDesigner(['지수', '민지'], '지수')).toEqual(['민지']);
    expect(toggleDesigner(['민지'], '민지')).toEqual([]);
  });
});

describe('groupByDesigner (시간대 확인 단계, 11/29)', () => {
  it('처음 나온 디자이너 순서로 묶고, 이름이 빈 서비스는 맨 뒤 한 묶음', () => {
    expect(groupByDesigner(menus).map((group) => [group.designerName, ids(group.items)])).toEqual([
      ['지수', ['cut-jisu', 'perm-jisu']],
      ['민지', ['cut-minji']],
      [null, ['shampoo']],
    ]);
  });

  it('이름이 하나도 없으면 이름 없는 한 묶음이다', () => {
    const plain = [
      { id: 'a', designerName: null },
      { id: 'b', designerName: null },
    ];
    expect(groupByDesigner(plain)).toEqual([{ designerName: null, items: plain }]);
  });
});
