import { describe, expect, it } from 'vitest';

import {
  designerChoices,
  designerSummary,
  filterByDesigners,
  groupByDesigner,
  isDesignerChecked,
  isLastChecked,
  menuDesigners,
  pickedDesignerIds,
  toggleDesigner,
} from './designer-filter';

// 디자이너 두 명(지수·민지)과 이름이 빈 서비스가 섞인 샵. 서비스 순서는 메뉴 가격표 순서다
const menus = [
  { id: 'cut-jisu', name: '커트', designerName: '지수' },
  { id: 'cut-minji', name: '커트', designerName: '민지' },
  { id: 'shampoo', name: '샴푸', designerName: null },
  { id: 'perm-jisu', name: '펌', designerName: '지수' },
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

describe('pickedDesignerIds (부분 마감이 서버에 보낼 디자이너, SLOT-15)', () => {
  const minji = { id: 'designer-minji', name: '민지' };
  const jisu = { id: 'designer-jisu', name: '지수' };

  it('[전체]면 빈 목록이다(서버가 모든 디자이너로 받는다)', () => {
    expect(pickedDesignerIds([minji, jisu], null)).toEqual([]);
  });

  it('고른 이름의 디자이너 id를 준다', () => {
    expect(pickedDesignerIds([minji, jisu], ['지수'])).toEqual(['designer-jisu']);
    expect(pickedDesignerIds([minji, jisu], ['민지', '지수'])).toEqual([
      'designer-minji',
      'designer-jisu',
    ]);
  });

  it('고른 디자이너가 지금 목록에 없으면(이름을 바꿨거나 숨김) 보내지 않는다. 빈 목록으로 보내면 샵 전체가 마감된다', () => {
    const renamed = { id: 'designer-jisu', name: '지수 실장' };
    expect(pickedDesignerIds([minji, renamed], ['지수'])).toBeNull();
    expect(pickedDesignerIds([minji], ['지수'])).toBeNull();
  });

  it('여러 명을 골랐는데 한 명만 목록에 없어도 보내지 않는다(그 사람 매물이 남은 줄 모르게)', () => {
    expect(pickedDesignerIds([minji], ['민지', '지수'])).toBeNull();
  });

  it('아무도 고르지 않은 것(빈 목록)도 보내지 않는다', () => {
    expect(pickedDesignerIds([minji, jisu], [])).toBeNull();
  });
});

describe('menuDesigners (부분 마감, S-414)', () => {
  it('서비스 순서대로 디자이너를 한 번씩, 디자이너를 정하지 않은 서비스는 빼고 준다', () => {
    const jisu = { designerId: 'd-jisu', designerName: '지수' };
    const minji = { designerId: 'd-minji', designerName: '민지' };
    const nobody = { designerId: null, designerName: null };
    expect(menuDesigners([nobody, minji, jisu, minji])).toEqual([
      { id: 'd-minji', name: '민지' },
      { id: 'd-jisu', name: '지수' },
    ]);
    expect(menuDesigners([nobody])).toEqual([]);
  });

  it('이름이 같아도 디자이너가 다르면 둘 다 준다', () => {
    expect(
      menuDesigners([
        { designerId: 'a', designerName: '지수' },
        { designerId: 'b', designerName: '지수' },
      ]).map((designer) => designer.id),
    ).toEqual(['a', 'b']);
  });
});

describe('filterByDesigners (S-110)', () => {
  it('[전체]면 모든 서비스가 보인다', () => {
    expect(ids(filterByDesigners(menus, null))).toEqual(ids(menus));
  });

  it('아무도 고르지 않으면 디자이너가 있는 서비스는 숨고, 이름이 빈 서비스만 보인다(12/21 회의)', () => {
    expect(ids(filterByDesigners(menus, []))).toEqual(['shampoo']);
  });

  it('고른 디자이너의 서비스만 보이고, 같은 이름의 서비스가 없는 정하지 않음 서비스는 같이 보인다(12/1 결정)', () => {
    expect(ids(filterByDesigners(menus, ['지수']))).toEqual(['cut-jisu', 'shampoo', 'perm-jisu']);
    expect(ids(filterByDesigners(menus, ['민지']))).toEqual(['cut-minji', 'shampoo']);
  });

  it('고른 디자이너에게 같은 이름의 서비스가 있으면 정하지 않음 서비스는 숨긴다. 여러 명이면 한 명에게만 있어도 숨긴다(DESIGNER-17)', () => {
    const withOpen = [
      ...menus,
      { id: 'perm-open', name: '펌', designerName: null },
      { id: 'cut-open', name: '커트', designerName: null },
    ];
    // 지수는 커트와 펌, 민지는 커트만 한다
    expect(ids(filterByDesigners(withOpen, ['지수']))).toEqual([
      'cut-jisu',
      'shampoo',
      'perm-jisu',
    ]);
    expect(ids(filterByDesigners(withOpen, ['민지']))).toEqual([
      'cut-minji',
      'shampoo',
      'perm-open',
    ]);
    expect(ids(filterByDesigners(withOpen, ['민지', '지수']))).toEqual(ids(menus));
    // [전체]와 아무도 고르지 않은 것은 그대로다
    expect(ids(filterByDesigners(withOpen, null))).toEqual(ids(withOpen));
    expect(ids(filterByDesigners(withOpen, []))).toEqual(['shampoo', 'perm-open', 'cut-open']);
  });

  it('여러 명을 고를 수 있다', () => {
    expect(ids(filterByDesigners(menus, ['민지', '지수']))).toEqual(ids(menus));
  });
});

// 펼치는 이름 목록(12/2 nnoinn, docs/stage3-spec.md S-110 "기본은 전체 선택"). 매물 등록에서는 모두 풀 수 있고(12/21 회의),
// 부분 마감에서는 체크가 하나만 남으면 끄지 않는다(12/3 정민석 결정, 빈 목록이면 샵 전체가 마감되므로)
describe('펼치는 이름 목록의 체크', () => {
  const names = ['지수', '민지', '수아'];

  it('처음은 전체라 모든 이름이 체크돼 있다', () => {
    expect(names.map((name) => isDesignerChecked(null, name))).toEqual([true, true, true]);
    expect(designerSummary(names, null)).toBe('전체');
  });

  it('전체에서 한 명을 끄면 나머지 이름만 체크된다', () => {
    expect(toggleDesigner(names, null, '지수')).toEqual(['민지', '수아']);
    expect(isDesignerChecked(['민지', '수아'], '지수')).toBe(false);
    expect(designerSummary(names, ['민지', '수아'])).toBe('민지 외 1명');
  });

  it('끈 이름을 다시 켜서 모두 체크되면 전체로 돌아간다', () => {
    expect(toggleDesigner(names, ['민지', '수아'], '지수')).toBeNull();
  });

  it('마지막 한 명까지 끄면 아무도 고르지 않은 것이고 전체로 돌아가지 않는다(12/21 회의)', () => {
    expect(toggleDesigner(names, ['민지'], '민지')).toEqual([]);
    expect(toggleDesigner(['지수'], null, '지수')).toEqual([]);
    expect(names.map((name) => isDesignerChecked([], name))).toEqual([false, false, false]);
    expect(designerSummary(names, [])).toBe('선택 안 함');
  });

  it('전체를 푼 뒤 한 명만 켜면 그 사람만 체크된다', () => {
    expect(toggleDesigner(names, [], '민지')).toEqual(['민지']);
  });

  it('디자이너가 한 명뿐이어도 전체를 풀고 그 이름을 켜면 그 사람만 고른 것이다(전체와 보이는 서비스가 다르다, DESIGNER-17)', () => {
    expect(toggleDesigner(['지수'], [], '지수')).toEqual(['지수']);
    expect(designerSummary(['지수'], ['지수'])).toBe('지수');
  });

  it('켠 순서와 상관없이 목록 순서로 남긴다', () => {
    expect(toggleDesigner(names, ['수아'], '지수')).toEqual(['지수', '수아']);
  });

  it('부분 마감은 체크가 하나만 남으면 그 이름을 끌 수 없다', () => {
    expect(isLastChecked(names, ['민지'], '민지')).toBe(true);
    expect(toggleDesigner(names, ['민지'], '민지', true)).toEqual(['민지']);
    expect(designerSummary(names, ['민지'])).toBe('민지');
    expect(isLastChecked(names, ['민지', '수아'], '민지')).toBe(false);
    expect(toggleDesigner(names, ['민지', '수아'], '민지', true)).toEqual(['수아']);
  });

  it('이름이 하나뿐인 샵의 부분 마감은 전체에서도 끌 수 없다', () => {
    expect(isLastChecked(['지수'], null, '지수')).toBe(true);
    expect(toggleDesigner(['지수'], null, '지수', true)).toBeNull();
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
