import { describe, expect, it } from 'vitest';

import { MENU_DEFAULT_DURATION_MINUTES, type MenuInput } from './menu';
import {
  draftCheckText,
  MENU_PHOTO_LIMITS,
  type ReadMenuItem,
  readMenuItemSchema,
  toMenuDraft,
  validateMenus,
} from './menu-photo';

const read = (overrides: Partial<ReadMenuItem> = {}): ReadMenuItem => ({
  name: '디자인 커트',
  price: 25000,
  priceRange: '',
  durationMinutes: 60,
  serviceType: 'cut',
  note: '',
  ...overrides,
});

const input = (overrides: Partial<MenuInput> = {}): MenuInput => ({
  serviceType: 'cut',
  name: '디자인 커트',
  listPrice: '25,000',
  durationMinutes: 60,
  description: '',
  ...overrides,
});

describe('toMenuDraft: 사진에서 읽은 줄 → 초안 (S-109)', () => {
  it('읽은 값을 [메뉴 추가] 창과 같은 칸으로 채우고, 확인할 것이 없으면 담아 둔다', () => {
    const { rows, dropped } = toMenuDraft('hair', [read({ note: ' 샴푸 포함 ' })], []);
    expect(dropped).toBe(0);
    expect(rows).toEqual([
      {
        key: '0',
        include: true,
        input: input({ description: '샴푸 포함' }),
        checks: [],
        source: { priceRange: '', durationMinutes: 60 },
      },
    ]);
  });

  it('이름 앞뒤·가운데 공백을 정리하고, 이름이 빈 줄은 뺀다', () => {
    const { rows } = toMenuDraft(
      'hair',
      [read({ name: '  디자인   커트 ' }), read({ name: '  ' })],
      [],
    );
    expect(rows.map((row) => row.input.name)).toEqual(['디자인 커트']);
  });

  it('범위 가격은 낮은 가격을 정가에, 사진의 글자는 상세 설명 뒤에 넣고 확인을 붙인다', () => {
    const [row] = toMenuDraft(
      'hair',
      [read({ price: 15000, priceRange: '15,000~20,000', note: '기장 추가' })],
      [],
    ).rows;
    expect(row.input.listPrice).toBe('15,000');
    expect(row.input.description).toBe('기장 추가 · 가격 15,000~20,000');
    expect(row.checks).toEqual(['priceRange']);
    expect(draftCheckText('priceRange', row)).toContain('"15,000~20,000"');
  });

  it('가격을 읽지 못했으면 정가를 비우고 확인을 붙인다(범위 글자는 쓰지 않는다)', () => {
    const [row] = toMenuDraft('hair', [read({ price: null, priceRange: '문의' })], []).rows;
    expect(row.input.listPrice).toBe('');
    expect(row.input.description).toBe('');
    expect(row.checks).toEqual(['noPrice']);
    expect(draftCheckText('noPrice', row)).toBe(
      '사진에서 가격을 읽지 못했어요. 정가를 입력해 주세요',
    );
  });

  it('소요 시간이 없으면 기본값으로 채우고, 고를 수 없는 값은 30분 단위로 올리고 8시간에서 멈춘다', () => {
    const { rows } = toMenuDraft(
      'hair',
      [
        read({ name: '없음', durationMinutes: null }),
        read({ name: '80분', durationMinutes: 80 }),
        read({ name: '10분', durationMinutes: 10 }),
        read({ name: '10시간', durationMinutes: 600 }),
        read({ name: '90분', durationMinutes: 90 }),
      ],
      [],
    );
    expect(rows.map((row) => [row.input.durationMinutes, row.checks])).toEqual([
      [MENU_DEFAULT_DURATION_MINUTES, ['durationDefault']],
      [90, ['durationRounded']],
      [30, ['durationRounded']],
      [480, ['durationRounded']],
      [90, []],
    ]);
    expect(draftCheckText('durationRounded', rows[1])).toBe(
      '사진의 소요 시간(1시간 20분)을 고를 수 있는 시간(1시간 30분)으로 바꿨어요. 확인해 주세요',
    );
    expect(draftCheckText('durationDefault', rows[0])).toContain('1시간으로 채웠어요');
  });

  it('서비스 종류는 지금 업종 목록에 있는 추천만 골라 두고, 아니면 비워 둔다', () => {
    const { rows } = toMenuDraft(
      'hair',
      [
        read({ name: '펌', serviceType: 'perm' }),
        read({ name: '젤', serviceType: 'gel_nail' }),
        read({ name: '모름', serviceType: null }),
      ],
      [],
    );
    expect(rows.map((row) => row.input.serviceType)).toEqual(['perm', '', '']);
  });

  it('이미 등록한 메뉴와 이름(공백·영문 대소문자 무시)·가격이 같으면 담기를 빼고 표시한다. 가격이 다르면 새 메뉴다', () => {
    const existing = [{ name: '디자인커트', listPrice: 25000 }];
    const { rows } = toMenuDraft(
      'hair',
      [read({ name: '디자인 커트' }), read({ name: '디자인 커트', price: 30000 })],
      existing,
    );
    expect(rows.map((row) => [row.include, row.checks])).toEqual([
      [false, ['duplicate']],
      [true, []],
    ]);
    expect(draftCheckText('duplicate', rows[0])).toBe(
      '이미 등록한 메뉴와 이름·가격이 같아서 담기를 빼 두었어요',
    );
  });

  it('사진끼리 겹쳐 같은 이름·가격이 또 나오면 처음 것만 둔다', () => {
    const { rows } = toMenuDraft(
      'hair',
      [
        read({ note: '첫 사진' }),
        read({ name: 'Cut', price: 10000 }),
        read({ note: '둘째 사진' }),
        read({ name: 'cut', price: 10000 }),
      ],
      [],
    );
    expect(rows.map((row) => [row.input.name, row.input.description])).toEqual([
      ['디자인 커트', '첫 사진'],
      ['Cut', ''],
    ]);
    expect(rows.map((row) => row.key)).toEqual(['0', '1']);
  });

  it(`${MENU_PHOTO_LIMITS.rows}개까지만 담고 넘은 수를 알려 준다`, () => {
    const items = Array.from({ length: MENU_PHOTO_LIMITS.rows + 3 }, (_, index) =>
      read({ name: `메뉴 ${index}` }),
    );
    const { rows, dropped } = toMenuDraft('hair', items, []);
    expect(rows).toHaveLength(MENU_PHOTO_LIMITS.rows);
    expect(dropped).toBe(3);
  });
});

describe('readMenuItemSchema: 읽기 함수가 돌려준 모양 확인', () => {
  it('가격·시간은 정수만, 없으면 null로 받는다', () => {
    expect(readMenuItemSchema.safeParse(read({ price: null, durationMinutes: null })).success).toBe(
      true,
    );
    expect(readMenuItemSchema.safeParse(read({ price: 1.5 })).success).toBe(false);
    expect(readMenuItemSchema.safeParse(read({ price: -100 })).success).toBe(false);
    expect(readMenuItemSchema.safeParse({ ...read(), note: undefined }).success).toBe(false);
  });
});

describe('validateMenus: 한꺼번에 저장 전 검사', () => {
  it('모두 맞으면 저장할 값으로 바꾼다', () => {
    expect(validateMenus('hair', [input(), input({ name: '펌', serviceType: 'perm' })])).toEqual({
      ok: true,
      data: [
        {
          serviceType: 'cut',
          name: '디자인 커트',
          listPrice: 25000,
          durationMinutes: 60,
          description: null,
          // 사진 초안에는 디자이너 이름 칸이 없어서 이름 없음으로 저장한다(S-110)
          designerName: null,
          extraOptions: [],
        },
        {
          serviceType: 'perm',
          name: '펌',
          listPrice: 25000,
          durationMinutes: 60,
          description: null,
          // 사진 초안에는 디자이너 이름 칸이 없어서 이름 없음으로 저장한다(S-110)
          designerName: null,
          extraOptions: [],
        },
      ],
    });
  });

  it('하나라도 틀리면 저장할 값 없이 틀린 줄의 칸 오류만 돌려준다', () => {
    const result = validateMenus('hair', [input(), input({ serviceType: '', listPrice: '' })]);
    expect(result).toEqual({
      ok: false,
      message: '확인할 메뉴가 1개 있어요. 빨간 칸을 고친 뒤 다시 저장해 주세요',
      rowErrors: [
        null,
        expect.objectContaining({
          serviceType: '서비스 종류를 골라 주세요',
          listPrice: expect.stringContaining('정가는'),
        }),
      ],
    });
  });

  it('빈 목록, 목록이 아닌 값, 한도를 넘는 목록은 막는다(줄별 오류 없이)', () => {
    const empty = { ok: false, message: '저장할 메뉴를 골라 주세요', rowErrors: [] };
    expect(validateMenus('hair', [])).toEqual(empty);
    expect(validateMenus('hair', 'x')).toEqual(empty);
    expect(
      validateMenus(
        'hair',
        Array.from({ length: MENU_PHOTO_LIMITS.rows + 1 }, () => input()),
      ),
    ).toEqual({
      ok: false,
      message: `한 번에 ${MENU_PHOTO_LIMITS.rows}개까지 저장할 수 있어요`,
      rowErrors: [],
    });
    expect(
      validateMenus(
        'hair',
        Array.from({ length: MENU_PHOTO_LIMITS.rows }, () => input()),
      ),
    ).toMatchObject({ ok: true });
  });
});
