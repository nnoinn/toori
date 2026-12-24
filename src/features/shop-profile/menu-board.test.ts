// 샵 프로필 메뉴판 규칙(C-309, 12/19 회의 #932): 서비스 종류별로 묶고, 종류는 정책 목록 순서, 종류 안은 원장님이 정한 순서.
// 기댓값의 종류 이름과 순서는 정책 목록(src/server/policy/catalog.ts SERVICE_TYPES_BY_CATEGORY)에 적힌 그대로 쓴다.

import { describe, expect, it } from 'vitest';

import type { ShopMenuItem } from '@/app/(customer)/(tabs)/shops/[shopId]/types';

import { menuBoardGroups, menuOptionsSummary } from './menu-board';

let nextId = 0;
function menu(name: string, serviceType?: string): ShopMenuItem {
  nextId += 1;
  return {
    menuId: `menu-${nextId}`,
    name,
    listPrice: 20000,
    designerName: null,
    ...(serviceType ? { serviceType, durationMinutes: 60, extraOptions: [] } : {}),
  };
}

/** 묶음마다 [제목, 메뉴 이름들] */
const shape = (menus: ShopMenuItem[]) =>
  menuBoardGroups(menus).map((group) => [group.label, group.menus.map((item) => item.name)]);

describe('메뉴판 묶음 (C-309)', () => {
  it('서비스 종류별로 묶고, 미용실 종류 순서는 정책 목록대로 커트 → 펌 → 염색 → 클리닉 → 기타다', () => {
    const menus = [
      menu('두피 클리닉', 'clinic'),
      menu('뿌리 염색', 'color'),
      menu('헤드 스파', 'hair_other'),
      menu('디자인 펌', 'perm'),
      menu('여성 커트', 'cut'),
    ];
    expect(menuBoardGroups(menus).map((group) => group.label)).toEqual([
      '커트',
      '펌',
      '염색',
      '클리닉',
      '기타',
    ]);
    expect(menuBoardGroups(menus).map((group) => group.serviceType)).toEqual([
      'cut',
      'perm',
      'color',
      'clinic',
      'hair_other',
    ]);
  });

  it('네일·속눈썹 종류 순서는 정책 목록대로 젤네일 → 케어 → 페디 → 속눈썹 연장 → 속눈썹 펌 → 기타다', () => {
    const menus = [
      menu('속눈썹 펌', 'lash_perm'),
      menu('네일 제거', 'nail_lash_other'),
      menu('젤 페디큐어', 'pedicure'),
      menu('속눈썹 연장', 'lash_extension'),
      menu('손톱 케어', 'nail_care'),
      menu('젤네일 원컬러', 'gel_nail'),
    ];
    expect(menuBoardGroups(menus).map((group) => group.label)).toEqual([
      '젤네일',
      '케어',
      '페디',
      '속눈썹 연장',
      '속눈썹 펌',
      '기타',
    ]);
  });

  it('종류 안에서는 받은 순서(원장님이 정한 순서) 그대로다. 이름이나 가격으로 다시 줄 세우지 않는다', () => {
    const menus = [
      menu('여성 커트', 'cut'),
      menu('디자인 펌', 'perm'),
      menu('남성 커트', 'cut'),
      menu('볼륨 펌', 'perm'),
      menu('앞머리 커트', 'cut'),
    ];
    expect(shape(menus)).toEqual([
      ['커트', ['여성 커트', '남성 커트', '앞머리 커트']],
      ['펌', ['디자인 펌', '볼륨 펌']],
    ]);
  });

  it('메뉴가 없는 종류는 묶음이 없고, 메뉴가 하나도 없으면 빈 목록이다', () => {
    expect(shape([menu('디자인 펌', 'perm'), menu('볼륨 펌', 'perm')])).toEqual([
      ['펌', ['디자인 펌', '볼륨 펌']],
    ]);
    expect(menuBoardGroups([])).toEqual([]);
  });

  it('종류를 넘기지 않은 메뉴(원장님 샵 정보 미리보기)는 제목 없는 묶음 하나로 받은 순서 그대로, 종류가 있는 묶음 뒤에 둔다', () => {
    expect(shape([menu('커트'), menu('펌')])).toEqual([[null, ['커트', '펌']]]);
    expect(shape([menu('커트'), menu('염색', 'color')])).toEqual([
      ['염색', ['염색']],
      [null, ['커트']],
    ]);
  });

  it('정책 목록에 없는 종류는 아는 종류 뒤에 처음 나온 차례로, 제목은 key 그대로다', () => {
    expect(
      shape([menu('새 메뉴 2', 'new_b'), menu('새 메뉴 1', 'new_a'), menu('커트', 'cut')]),
    ).toEqual([
      ['커트', ['커트']],
      ['new_b', ['새 메뉴 2']],
      ['new_a', ['새 메뉴 1']],
    ]);
  });
});

describe('메뉴판 옵션 접기 제목 (C-309, S-111)', () => {
  it('옵션이 있으면 "추가 요금 옵션 N개"이고, 없으면(빈 목록·넘기지 않음) 접는 칸이 없다(null)', () => {
    expect(
      menuOptionsSummary([
        { id: 'o1', name: '기장 추가', amount: 10000 },
        { id: 'o2', name: '숱 많음', amount: 5000 },
      ]),
    ).toBe('추가 요금 옵션 2개');
    expect(menuOptionsSummary([{ id: 'o1', name: '기장 추가', amount: 10000 }])).toBe(
      '추가 요금 옵션 1개',
    );
    expect(menuOptionsSummary([])).toBeNull();
    expect(menuOptionsSummary(undefined)).toBeNull();
  });
});
