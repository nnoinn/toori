// 디자이너 더하기 흐름의 입력 검사와 고른 것 바꾸기(S-414 '디자이너 더하기 흐름', 12/20 nnoinn).
// 기댓값 근거: docs/stage3-spec.md S-414 '디자이너 더하기 흐름'·'1인 샵 원장님 프로필', 디자이너 이름 20자(DESIGNER_NAME_MAX)

import { describe, expect, it } from 'vitest';

import { validateMenu } from '../menu/menu';
import {
  importedMenuInput,
  movesFromChoices,
  ownerProfileInput,
  parseMenuImport,
  parseMenuMoves,
  shouldAskUnassigned,
  slotFormHref,
  unassignedMenus,
} from './add-flow';

const MENU_A = '44444444-4444-4444-8444-444444444444';
const MENU_B = '55555555-5555-4555-8555-555555555555';
const DESIGNER = '11111111-1111-4111-8111-111111111111';
const OWNER_PROFILE = '22222222-2222-4222-8222-222222222222';
const OPTION_ID = '66666666-6666-4666-8666-666666666666';

describe('parseMenuImport: 가져올 메뉴 입력', () => {
  it('메뉴 id와 고친 정가·소요 시간 목록을 받는다', () => {
    const items = [
      { menuId: MENU_A, listPrice: '30,000', durationMinutes: 60 },
      { menuId: MENU_B, listPrice: '50000', durationMinutes: 90 },
    ];
    expect(parseMenuImport(items)).toEqual(items);
  });

  it('비었거나 같은 메뉴가 두 번이거나 모양이 틀리면 받지 않는다', () => {
    const item = { menuId: MENU_A, listPrice: '30000', durationMinutes: 60 };
    expect(parseMenuImport([])).toBeNull();
    expect(parseMenuImport([item, item])).toBeNull();
    expect(parseMenuImport([{ ...item, menuId: 'menu-a' }])).toBeNull();
    expect(parseMenuImport([{ ...item, durationMinutes: 1.5 }])).toBeNull();
    expect(parseMenuImport('menus')).toBeNull();
  });
});

describe('importedMenuInput: 원래 메뉴를 이 디자이너의 새 메뉴 입력으로', () => {
  const source = {
    serviceType: 'perm',
    name: '디지털 펌',
    description: '커트 포함',
    extraOptions: [{ id: OPTION_ID, name: '어깨 아래 기장', amount: 20000, group: '기장' }],
  };

  it('서비스 종류·이름·설명·옵션은 그대로, 정가·소요 시간은 고친 값, 디자이너는 이 디자이너다', () => {
    const input = importedMenuInput(
      source,
      { listPrice: '90,000', durationMinutes: 180 },
      DESIGNER,
    );
    const checked = validateMenu('hair', input);
    expect(checked.ok).toBe(true);
    if (!checked.ok) return;
    expect(checked.data).toMatchObject({
      serviceType: 'perm',
      name: '디지털 펌',
      listPrice: 90000,
      durationMinutes: 180,
      description: '커트 포함',
      designer: { kind: 'pick', id: DESIGNER },
    });
    expect(checked.data.extraOptions).toHaveLength(1);
    expect(checked.data.extraOptions[0]).toMatchObject({
      name: '어깨 아래 기장',
      amount: 20000,
      group: '기장',
    });
    // 원래 메뉴의 옵션과 id가 겹치지 않게 새로 만든다
    expect(checked.data.extraOptions[0].id).not.toBe(OPTION_ID);
  });

  it('설명이 없는 메뉴는 빈 설명으로 가져온다', () => {
    expect(
      importedMenuInput(
        { ...source, description: null, extraOptions: [] },
        { listPrice: '1000', durationMinutes: 30 },
        DESIGNER,
      ),
    ).toMatchObject({ description: '', extraOptions: [] });
  });
});

describe("'정하지 않음' 메뉴 묻기", () => {
  const menus = [
    { id: 'a', designerId: null, hidden: false },
    { id: 'b', designerId: DESIGNER, hidden: false },
    { id: 'c', designerId: null, hidden: true },
  ];

  it('보이는 정하지 않음 메뉴만 고른다', () => {
    expect(unassignedMenus(menus).map((menu) => menu.id)).toEqual(['a']);
  });

  it('보이는 디자이너가 없던 샵에서 첫 디자이너를 더하고, 보이는 정하지 않음 메뉴가 있을 때만 묻는다', () => {
    expect(shouldAskUnassigned(0, menus)).toBe(true);
    expect(shouldAskUnassigned(1, menus)).toBe(false);
    expect(shouldAskUnassigned(0, menus.slice(1))).toBe(false);
    expect(shouldAskUnassigned(0, [])).toBe(false);
  });

  it('그대로 두기는 빼고, 이 디자이너와 원장님 프로필로 옮긴다', () => {
    expect(
      movesFromChoices({ a: 'designer', b: 'owner', c: 'keep' }, DESIGNER, OWNER_PROFILE),
    ).toEqual([
      { menuId: 'a', designerId: DESIGNER },
      { menuId: 'b', designerId: OWNER_PROFILE },
    ]);
    expect(movesFromChoices({ a: 'keep' }, DESIGNER, null)).toEqual([]);
  });

  it('원장님을 고른 메뉴가 있는데 원장님 프로필이 아직 없으면 옮기지 않는다', () => {
    expect(movesFromChoices({ a: 'designer', b: 'owner' }, DESIGNER, null)).toBeNull();
  });

  it('옮기기 입력은 메뉴 id와 디자이너 id 모양이고 같은 메뉴가 두 번이면 받지 않는다', () => {
    const move = { menuId: MENU_A, designerId: DESIGNER };
    expect(parseMenuMoves([move])).toEqual([move]);
    expect(parseMenuMoves([])).toBeNull();
    expect(parseMenuMoves([move, { ...move, designerId: OWNER_PROFILE }])).toBeNull();
    expect(parseMenuMoves([{ ...move, designerId: 'owner' }])).toBeNull();
  });
});

describe('1인 샵 원장님 프로필', () => {
  it('원장님 계정 이름과 직급 원장을 채운다', () => {
    expect(ownerProfileInput(' 김원장 ')).toEqual({ name: '김원장', title: '원장', intro: '' });
  });

  it('이름은 디자이너 이름 길이(20자)까지만 채운다', () => {
    expect(Array.from(ownerProfileInput('가'.repeat(25)).name)).toHaveLength(20);
  });
});

describe('매물 올리기 바로가기', () => {
  it('매물 등록 화면을 이 디자이너가 골라진 채로 연다', () => {
    expect(slotFormHref(DESIGNER)).toBe(`/owner/slots/new?designer=${DESIGNER}`);
  });
});
