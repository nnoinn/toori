// 디자이너 더하기 흐름의 규칙: 서비스 고르기의 줄 모으기와 입력 검사(S-414 '디자이너 더하기 흐름', 12/22 nnoinn #942).
// 기댓값 근거: docs/stage3-spec.md S-414 '디자이너 더하기 흐름'·'1인 샵 원장님 프로필', 디자이너 이름 20자(DESIGNER_NAME_MAX)

import { describe, expect, it } from 'vitest';

import { validateMenu } from '../menu/menu';
import {
  canMakeOwnerProfile,
  ownerProfileInput,
  parseServicePicks,
  serviceMenuInput,
  serviceRows,
  slotFormHref,
} from './add-flow';

const MENU_A = '44444444-4444-4444-8444-444444444444';
const MENU_B = '55555555-5555-4555-8555-555555555555';
const DESIGNER = '11111111-1111-4111-8111-111111111111';
const JISU = '22222222-2222-4222-8222-222222222222';
const MINHO = '33333333-3333-4333-8333-333333333333';
const OPTION_ID = '66666666-6666-4666-8666-666666666666';

describe('serviceRows: 서비스 고르기의 줄', () => {
  const menu = (id: string, name: string, designer: [string, string] | null, hidden = false) => ({
    id,
    name,
    hidden,
    designerId: designer?.[0] ?? null,
    designerName: designer?.[1] ?? null,
  });
  const jisu: [string, string] = [JISU, '지수'];
  const minho: [string, string] = [MINHO, '민호'];

  it('같은 이름의 메뉴는 메뉴 순서대로 한 줄로 모으고 지금 하는 디자이너를 모두 적는다', () => {
    const rows = serviceRows(
      [
        menu('a', '여성 커트', jisu),
        menu('b', '디자인 펌', minho),
        menu('c', '여성 커트', minho),
        menu('d', '여성 커트', minho),
      ],
      DESIGNER,
    );
    expect(rows.map((row) => [row.menu.id, row.action, row.designerNames])).toEqual([
      ['a', 'copy', ['지수', '민호']],
      ['b', 'copy', ['민호']],
    ]);
  });

  it('디자이너를 더할 때는 정하지 않음 메뉴도 옮기지 않고 그 이름의 첫 메뉴를 본뜬다(DESIGNER-17)', () => {
    const rows = serviceRows(
      [menu('a', '여성 커트', jisu), menu('b', '여성 커트', null), menu('c', '전체 염색', null)],
      DESIGNER,
    );
    expect(rows.map((row) => [row.menu.id, row.action, row.designerNames])).toEqual([
      ['a', 'copy', ['지수', null]],
      ['c', 'copy', [null]],
    ]);
  });

  it('원장님 프로필이면 그 이름의 정하지 않음 메뉴가 순서가 뒤여도 그 메뉴를 옮기고, 없으면 본뜬다', () => {
    const rows = serviceRows(
      [
        menu('a', '여성 커트', jisu),
        menu('b', '여성 커트', null),
        menu('c', '전체 염색', null),
        menu('d', '디자인 펌', minho),
      ],
      DESIGNER,
      true,
    );
    expect(rows.map((row) => [row.menu.id, row.action, row.designerNames])).toEqual([
      ['b', 'move', ['지수', null]],
      ['c', 'move', [null]],
      ['d', 'copy', ['민호']],
    ]);
  });

  it('숨긴 메뉴와 이 디자이너가 이미 하는 서비스는 보여 주지 않는다', () => {
    const rows = serviceRows(
      [
        menu('a', '숨긴 펌', jisu, true),
        menu('b', '볼륨 펌', [DESIGNER, '민지']),
        menu('c', '볼륨 펌', jisu),
        menu('d', '여성 커트', null, true),
        menu('e', '여성 커트', jisu),
      ],
      DESIGNER,
    );
    // 숨긴 정하지 않음 메뉴(d)는 옮기지 않고, 보이는 지수의 메뉴(e)를 본뜬다
    expect(rows.map((row) => [row.menu.id, row.action])).toEqual([['e', 'copy']]);
    expect(serviceRows([], DESIGNER)).toEqual([]);
  });
});

describe('parseServicePicks: 고른 서비스 입력', () => {
  it('메뉴 id와 고친 정가·소요 시간 목록을 받는다', () => {
    const picks = [
      { menuId: MENU_A, listPrice: '30,000', durationMinutes: 60 },
      { menuId: MENU_B, listPrice: '50000', durationMinutes: 90 },
    ];
    expect(parseServicePicks(picks)).toEqual(picks);
  });

  it('비었거나 같은 메뉴가 두 번이거나 모양이 틀리면 받지 않는다', () => {
    const pick = { menuId: MENU_A, listPrice: '30000', durationMinutes: 60 };
    expect(parseServicePicks([])).toBeNull();
    expect(parseServicePicks([pick, pick])).toBeNull();
    expect(parseServicePicks([{ ...pick, menuId: 'menu-a' }])).toBeNull();
    expect(parseServicePicks([{ ...pick, durationMinutes: 1.5 }])).toBeNull();
    expect(parseServicePicks('menus')).toBeNull();
  });
});

describe('serviceMenuInput: 고른 서비스를 이 디자이너의 메뉴 입력으로', () => {
  const menu = {
    serviceType: 'perm',
    name: '디지털 펌',
    description: '커트 포함',
    extraOptions: [{ id: OPTION_ID, name: '어깨 아래 기장', amount: 20000, group: '기장' }],
  };
  const edit = { listPrice: '90,000', durationMinutes: 180 };

  it('서비스 종류·이름·설명·옵션은 그대로, 정가·소요 시간은 고친 값, 디자이너는 이 디자이너다', () => {
    for (const action of ['move', 'copy'] as const) {
      const checked = validateMenu('hair', serviceMenuInput({ menu, action }, edit, DESIGNER));
      expect(checked).toMatchObject({
        ok: true,
        data: {
          serviceType: 'perm',
          name: '디지털 펌',
          listPrice: 90000,
          durationMinutes: 180,
          description: '커트 포함',
          designer: { kind: 'pick', id: DESIGNER },
          extraOptions: [{ name: '어깨 아래 기장', amount: 20000, group: '기장' }],
        },
      });
    }
  });

  it('하나 더 만들면 옵션 id를 새로 만들고, 옮기면 같은 메뉴라 옵션 id를 그대로 둔다', () => {
    const optionId = (action: 'move' | 'copy') => {
      const checked = validateMenu('hair', serviceMenuInput({ menu, action }, edit, DESIGNER));
      return checked.ok ? checked.data.extraOptions[0].id : null;
    };
    expect(optionId('move')).toBe(OPTION_ID);
    expect(optionId('copy')).toEqual(expect.any(String));
    expect(optionId('copy')).not.toBe(OPTION_ID);
  });

  it('설명이 없는 메뉴는 빈 설명으로 넘긴다', () => {
    expect(
      serviceMenuInput(
        { menu: { ...menu, description: null, extraOptions: [] }, action: 'copy' },
        edit,
        DESIGNER,
      ),
    ).toMatchObject({ description: '', extraOptions: [] });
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

describe('canMakeOwnerProfile: [원장님 프로필 만들기]를 보여 줄지(DESIGNER-17)', () => {
  const open = { hidden: false, designerId: null };
  const taken = { hidden: false, designerId: JISU };

  it('보이는 디자이너가 없으면 메뉴와 상관없이 보여 준다', () => {
    expect(canMakeOwnerProfile([], [], '김원장')).toBe(true);
    expect(canMakeOwnerProfile([taken], [], '김원장')).toBe(true);
  });

  it('디자이너가 있어도 보이는 정하지 않음 메뉴가 남아 있으면 보여 준다. 숨긴 메뉴는 세지 않는다', () => {
    expect(canMakeOwnerProfile([taken, open], ['지수'], '김원장')).toBe(true);
    expect(canMakeOwnerProfile([taken], ['지수'], '김원장')).toBe(false);
    expect(canMakeOwnerProfile([taken, { ...open, hidden: true }], ['지수'], '김원장')).toBe(false);
  });

  it('원장님 계정과 이름이 같은 디자이너가 이미 있으면 보여 주지 않는다', () => {
    expect(canMakeOwnerProfile([open], ['지수', '김원장'], ' 김원장 ')).toBe(false);
  });
});
