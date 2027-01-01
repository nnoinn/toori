import { describe, expect, it } from 'vitest';

import {
  closesFromOutside,
  changeDraftRow,
  draftCheckText,
  DRAFT_NO_DURATION,
  MENU_PHOTO_LIMITS,
  type MenuDraftInput,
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
  durationGuessed: false,
  serviceType: 'cut',
  note: '',
  unsure: false,
  options: [],
  ...overrides,
});

const input = (overrides: Partial<MenuDraftInput> = {}): MenuDraftInput => ({
  serviceType: 'cut',
  name: '디자인 커트',
  listPrice: '25,000',
  durationMinutes: 60,
  description: '',
  extraOptions: [],
  // 디자이너는 사진에서 읽지 않고 '정하지 않음'으로 시작한다(S-414)
  designer: { kind: 'none' },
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
        typeFollowsName: false,
        checks: [],
        source: { priceRange: '', durationMinutes: 60 },
      },
    ]);
  });

  it('초안 줄은 읽은 순서(메뉴판 순서) 그대로다 (MENU-07)', () => {
    const names = ['왼쪽 단 1', '왼쪽 단 2', '오른쪽 단 1', '오른쪽 단 2'];
    const { rows } = toMenuDraft(
      'hair',
      names.map((name, index) => read({ name, price: 10000 + index })),
      [],
    );
    expect(rows.map((row) => row.input.name)).toEqual(names);
    expect(rows.map((row) => row.key)).toEqual(['0', '1', '2', '3']);
  });

  it('이름 앞뒤·가운데 공백을 정리하고, 이름을 못 읽은 줄도 남겨 이름을 넣게 안내한다 (MENU-07)', () => {
    const { rows } = toMenuDraft(
      'hair',
      [read({ name: '  디자인   커트 ' }), read({ name: '  ' }), read({ name: '', price: 25000 })],
      [],
    );
    expect(rows.map((row) => [row.input.name, row.include, row.checks])).toEqual([
      ['디자인 커트', true, []],
      ['', true, ['noName']],
      // 이름을 못 읽은 줄끼리는 같은 메뉴인지 알 수 없어 겹침으로 빼지 않는다
      ['', true, ['noName']],
    ]);
    expect(draftCheckText('noName', rows[1])).toBe(
      '사진에서 메뉴 이름을 읽지 못했어요. 서비스 이름을 입력해 주세요',
    );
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

  it('흐려서 확실하지 않은 줄은 값은 그대로 넣고 사진과 비교해 확인하라는 표시를 맨 앞에 붙인다 (12/16, #869)', () => {
    const [row] = toMenuDraft('hair', [read({ unsure: true, price: null })], []).rows;
    expect(row.input.name).toBe('디자인 커트');
    expect(row.include).toBe(true);
    expect(row.checks).toEqual(['unsure', 'noPrice']);
    expect(draftCheckText('unsure', row)).toBe(
      '사진이 흐려서 확실하지 않아요. 사진과 비교해 이름과 가격을 확인해 주세요',
    );
  });

  it('소요 시간을 못 읽었으면 비우고, 고를 수 없는 값은 30분 단위로 올리고 8시간에서 멈춘다 (MENU-07)', () => {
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
      [DRAFT_NO_DURATION, ['noDuration']],
      [90, ['durationRounded']],
      [30, ['durationRounded']],
      [480, ['durationRounded']],
      [90, []],
    ]);
    expect(draftCheckText('durationRounded', rows[1])).toBe(
      '사진의 소요 시간(1시간 20분)을 고를 수 있는 시간(1시간 30분)으로 바꿨어요. 확인해 주세요',
    );
    expect(draftCheckText('noDuration', rows[0])).toBe(
      '사진에서 소요 시간을 읽지 못했어요. 소요 시간을 골라 주세요',
    );
  });

  it('사진에 없어 AI가 짐작한 소요 시간은 넣고 짐작했다는 확인을 붙인다(30분 단위로 올린 것은 따로 알리지 않는다) (MENU-07)', () => {
    const { rows } = toMenuDraft(
      'hair',
      [
        read({ name: '커트', durationMinutes: 60, durationGuessed: true }),
        read({ name: '펌', durationMinutes: 100, durationGuessed: true }),
      ],
      [],
    );
    expect(rows.map((row) => [row.input.durationMinutes, row.checks])).toEqual([
      [60, ['durationGuessed']],
      [120, ['durationGuessed']],
    ]);
    expect(draftCheckText('durationGuessed', rows[0])).toBe(
      '사진에 소요 시간이 없어 AI가 짐작한 시간(1시간)을 넣었어요. 확인해 주세요',
    );
    // 안내에는 AI가 짐작한 값이 아니라 칸에 넣은 값(30분 단위로 올린 값)을 적는다
    expect(draftCheckText('durationGuessed', rows[1])).toBe(
      '사진에 소요 시간이 없어 AI가 짐작한 시간(2시간)을 넣었어요. 확인해 주세요',
    );
  });

  it('추가 요금은 추가 요금 칸 초안으로 넣고, 읽지 못한 이름·금액은 비워 넣게 안내한다 (MENU-07, S-111)', () => {
    const [row] = toMenuDraft(
      'hair',
      [
        read({
          options: [
            { name: ' 어깨 아래  기장 ', amount: 5000, group: '기장 추가' },
            { name: '가슴 아래 기장', amount: null, group: '기장 추가' },
            { name: '', amount: 3000, group: '' },
          ],
        }),
      ],
      [],
    ).rows;
    expect(
      row.input.extraOptions.map(({ name, amount, group }) => ({ name, amount, group })),
    ).toEqual([
      { name: '어깨 아래 기장', amount: '5,000', group: '기장 추가' },
      { name: '가슴 아래 기장', amount: '', group: '기장 추가' },
      { name: '', amount: '3,000', group: '' },
    ]);
    // 화면 줄 key로 쓰는 임시 id라 줄마다 다르다
    expect(new Set(row.input.extraOptions.map((option) => option.id)).size).toBe(3);
    expect(row.input.description).toBe('');
    expect(row.checks).toEqual(['optionBlank']);
    expect(draftCheckText('optionBlank', row)).toBe(
      '추가 요금에서 읽지 못한 이름이나 금액이 있어요. 비어 있는 칸을 넣어 주세요',
    );
  });

  it('서비스 종류는 지금 업종 목록에 있는 추천만 쓰고, 아니면 읽은 이름으로 정한다', () => {
    const { rows } = toMenuDraft(
      'hair',
      [
        read({ name: '디자인', serviceType: 'perm' }),
        read({ name: '볼륨 매직', serviceType: 'gel_nail' }),
        read({ name: '뿌리 염색', serviceType: null }),
        read({ name: '원장님 특선', serviceType: null }),
        read({ name: '', serviceType: null }),
      ],
      [],
    );
    expect(rows.map((row) => row.input.serviceType)).toEqual([
      'perm',
      'perm',
      'color',
      'hair_other',
      '',
    ]);
  });

  it('이름으로 정한 줄은 이름을 고치면 종류도 따라가고, AI가 골랐거나 원장님이 고른 종류는 그대로 둔다', () => {
    const [byName, byAi] = toMenuDraft(
      'hair',
      [read({ name: '', serviceType: null }), read({ name: '디자인', serviceType: 'cut' })],
      [],
    ).rows;
    const renamed = changeDraftRow('hair', byName, { name: '볼륨 매직' });
    expect(renamed.input).toMatchObject({ name: '볼륨 매직', serviceType: 'perm' });
    expect(changeDraftRow('hair', byAi, { name: '뿌리 염색' }).input.serviceType).toBe('cut');

    const chosen = changeDraftRow('hair', renamed, { serviceType: 'clinic' });
    expect(changeDraftRow('hair', chosen, { name: '뿌리 염색' }).input.serviceType).toBe('clinic');
    // 다른 칸만 고치면 종류는 그대로다
    expect(changeDraftRow('hair', renamed, { listPrice: '50,000' }).input).toMatchObject({
      listPrice: '50,000',
      serviceType: 'perm',
    });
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
    expect(readMenuItemSchema.safeParse({ ...read(), durationGuessed: undefined }).success).toBe(
      false,
    );
    expect(
      readMenuItemSchema.safeParse(read({ options: [{ name: '기장', amount: 1.5, group: '' }] }))
        .success,
    ).toBe(false);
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
          designer: { kind: 'none' },
          extraOptions: [],
        },
        {
          serviceType: 'perm',
          name: '펌',
          listPrice: 25000,
          durationMinutes: 60,
          description: null,
          designer: { kind: 'none' },
          extraOptions: [],
        },
      ],
    });
  });

  it('비운 소요 시간과 비어 있는 추가 요금 칸은 원장님이 넣기 전까지 저장하지 않는다 (MENU-07)', () => {
    const result = validateMenus('hair', [
      input({ durationMinutes: DRAFT_NO_DURATION }),
      input({ extraOptions: [{ id: 'new-a', name: '어깨 아래 기장', amount: '', group: '' }] }),
    ]);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.rowErrors[0]?.durationMinutes).toBe('소요 시간을 골라 주세요');
    expect(result.rowErrors[1]?.optionRows?.[0]?.amount).toBeTruthy();
  });

  it('사진에서 추가 요금을 읽지 못한 메뉴에 원장님이 옵션을 적으면 상세 설명이 아니라 옵션으로 저장한다 (MENU-07, S-111)', () => {
    const [row] = toMenuDraft('hair', [read()], []).rows;
    expect(row.input.extraOptions).toEqual([]);
    const result = validateMenus('hair', [
      {
        ...row.input,
        extraOptions: [
          { id: 'new-a', name: '어깨 아래 기장', amount: '5,000', group: '기장' },
          { id: 'new-b', name: '가슴 아래 기장', amount: '10,000', group: '기장' },
        ],
      },
    ]);
    expect(result.ok && result.data[0]).toMatchObject({
      description: null,
      extraOptions: [
        { name: '어깨 아래 기장', amount: 5000, group: '기장' },
        { name: '가슴 아래 기장', amount: 10000, group: '기장' },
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

  it('줄마다 고른 디자이너를 그대로 넘기고, 고른 값이 틀리면 그 줄 디자이너 칸에 오류를 준다(S-414)', () => {
    const minji = '0d4b8f6e-2a51-4c8e-9a43-3f5f3c1f6a10';
    const saved = validateMenus('hair', [
      input({ designer: { kind: 'pick', id: minji } }),
      input({ name: '펌' }),
    ]);
    expect(saved.ok && saved.data.map((menu) => menu.designer)).toEqual([
      { kind: 'pick', id: minji },
      { kind: 'none' },
    ]);

    const wrong = validateMenus('hair', [
      input(),
      input({ designer: { kind: 'pick', id: 'minji' } }),
    ]);
    expect(!wrong.ok && wrong.rowErrors).toEqual([
      null,
      { designer: '디자이너를 다시 골라 주세요' },
    ]);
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

describe('사진으로 메뉴 등록 창을 바깥 누르기나 Esc로 닫기 (MENU-16)', () => {
  it('읽은 메뉴를 확인하는 단계에서는 바깥을 누르거나 Esc를 눌러도 닫히지 않는다', () => {
    // 닫히면 고치던 초안이 사라지고 사진을 다시 읽어야 한다(AI를 또 부른다)
    expect(closesFromOutside('review')).toBe(false);
    expect(closesFromOutside('reading')).toBe(false);
  });

  it('사진을 고르는 단계에서는 바깥을 눌러 닫을 수 있다', () => {
    expect(closesFromOutside('pick')).toBe(true);
  });
});
