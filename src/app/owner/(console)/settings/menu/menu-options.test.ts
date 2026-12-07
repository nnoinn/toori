// 메뉴의 추가 요금 옵션 검사(S-111 ①). 기댓값은 명세 S-111과 #659 승인 숫자(이름 30자, 묶음 20자,
// 금액 100원~1,000,000원 10원 단위, 메뉴당 10줄), #658(id는 바꾸지 않음, 같은 묶음 줄은 붙여 저장) 그대로다.

import { describe, expect, it } from 'vitest';

import {
  emptyOptionInput,
  type ExtraOptionInput,
  groupTogether,
  optionBlocks,
  optionInputsFrom,
  optionsSummaryText,
  validateExtraOptions,
} from './menu-options';

const SHOULDER = '11111111-1111-4111-8111-111111111111';
const CHEST = '22222222-2222-4222-8222-222222222222';

const row = (overrides: Partial<ExtraOptionInput> = {}): ExtraOptionInput => ({
  ...emptyOptionInput(),
  name: '어깨 아래 기장',
  amount: '5,000',
  ...overrides,
});

// 새 줄에 붙는 id를 순서대로 정해 둔다(결과를 그대로 비교하려고)
const ids = () => {
  let n = 0;
  return () => `00000000-0000-4000-8000-00000000000${(n += 1)}`;
};

describe('validateExtraOptions (S-111 ①)', () => {
  it('옵션은 선택이라 줄이 없으면 빈 목록이다', () => {
    expect(validateExtraOptions([])).toEqual({ ok: true, data: [] });
  });

  it('이름·묶음은 앞뒤 공백을 빼고, 금액은 쉼표를 지우고, 비운 묶음은 묶음 없음이다', () => {
    expect(
      validateExtraOptions(
        [
          row({ name: '  어깨 아래 기장 ', amount: '5,000', group: ' 기장 ' }),
          row({ name: '클리닉 추가', amount: '20000', group: '   ' }),
        ],
        ids(),
      ),
    ).toEqual({
      ok: true,
      data: [
        {
          id: '00000000-0000-4000-8000-000000000001',
          name: '어깨 아래 기장',
          amount: 5000,
          group: '기장',
        },
        { id: '00000000-0000-4000-8000-000000000002', name: '클리닉 추가', amount: 20000 },
      ],
    });
  });

  it('이미 있던 줄은 id를 그대로 두고, 새 줄과 겹치거나 모양이 틀린 id는 새로 만든다', () => {
    const result = validateExtraOptions(
      [
        row({ id: SHOULDER }),
        row({ id: 'new-abc', name: '가슴 아래 기장', amount: '10,000' }),
        row({ id: SHOULDER, name: '허리 아래 기장', amount: '15,000' }),
      ],
      ids(),
    );
    expect(result.ok && result.data.map((option) => option.id)).toEqual([
      SHOULDER,
      '00000000-0000-4000-8000-000000000001',
      '00000000-0000-4000-8000-000000000002',
    ]);
  });

  it('금액은 100원부터 1,000,000원까지 10원 단위다', () => {
    for (const amount of ['100', '1,000,000', '5,550']) {
      expect(validateExtraOptions([row({ amount })]).ok).toBe(true);
    }
    const low = validateExtraOptions([row({ amount: '90' })]);
    expect(!low.ok && low.rows[0]?.amount).toBe('금액은 100원부터 1,000,000원까지 입력해 주세요');
    const high = validateExtraOptions([row({ amount: '1,000,010' })]);
    expect(!high.ok && high.rows[0]?.amount).toBe('금액은 100원부터 1,000,000원까지 입력해 주세요');
    const step = validateExtraOptions([row({ amount: '5,005' })]);
    expect(!step.ok && step.rows[0]?.amount).toBe('금액은 10원 단위로 입력해 주세요');
    const blank = validateExtraOptions([row({ amount: '' })]);
    expect(!blank.ok && blank.rows[0]?.amount).toBe(
      '금액은 100원부터 1,000,000원까지 입력해 주세요',
    );
  });

  it('이름은 1~30자, 묶음 이름은 20자까지이고, 한 메뉴 안에서 같은 이름은 막는다', () => {
    const result = validateExtraOptions([
      row({ name: ' ' }),
      row({ name: '가'.repeat(31) }),
      row({ name: '가'.repeat(30), group: '나'.repeat(21) }),
      row({ name: '어깨 아래 기장' }),
      row({ name: ' 어깨 아래 기장 ' }),
    ]);
    expect(result).toEqual({
      ok: false,
      rows: [
        { name: '옵션 이름을 입력해 주세요' },
        { name: '옵션 이름은 30자까지 쓸 수 있어요' },
        { group: '묶음 이름은 20자까지 쓸 수 있어요' },
        null,
        { name: '같은 이름의 옵션이 이미 있어요' },
      ],
    });
  });

  it('메뉴 하나에 10줄까지다', () => {
    const rows = (count: number) =>
      Array.from({ length: count }, (_, index) => row({ name: `옵션 ${index + 1}` }));
    expect(validateExtraOptions(rows(10)).ok).toBe(true);
    expect(validateExtraOptions(rows(11))).toEqual({
      ok: false,
      message: '옵션은 10줄까지 적을 수 있어요',
      rows: [],
    });
  });

  it('같은 묶음 줄은 처음 나온 자리에 붙여 저장한다(#658)', () => {
    const result = validateExtraOptions(
      [
        row({ name: '어깨 아래', group: '기장' }),
        row({ name: '클리닉 추가', amount: '20,000' }),
        row({ name: '가슴 아래', amount: '10,000', group: '기장' }),
      ],
      ids(),
    );
    expect(result.ok && result.data.map((option) => option.name)).toEqual([
      '어깨 아래',
      '가슴 아래',
      '클리닉 추가',
    ]);
  });
});

describe('groupTogether·optionBlocks·optionsSummaryText', () => {
  const options = [
    { id: SHOULDER, name: '어깨 아래', amount: 5000, group: '기장' },
    { id: 'clinic', name: '클리닉 추가', amount: 20000 },
    { id: CHEST, name: '가슴 아래', amount: 10000, group: '기장' },
  ];

  it('묶음 밖 줄과 묶음의 순서는 적은 순서 그대로, 같은 묶음만 모은다', () => {
    expect(groupTogether(options).map((option) => option.id)).toEqual([SHOULDER, CHEST, 'clinic']);
  });

  it('이어진 같은 묶음을 한 덩어리로 보여 준다', () => {
    expect(
      optionBlocks(groupTogether(options)).map((block) => [
        block.group,
        block.options.map((option) => option.name),
      ]),
    ).toEqual([
      ['기장', ['어깨 아래', '가슴 아래']],
      [null, ['클리닉 추가']],
    ]);
  });

  it('좁은 곳에는 한 줄로 요약한다', () => {
    expect(optionsSummaryText(groupTogether(options))).toBe(
      '기장(하나만) 어깨 아래 +5,000원, 가슴 아래 +10,000원 · 클리닉 추가 +20,000원',
    );
  });

  it('저장된 옵션을 메뉴 창 입력칸 모양으로 되돌린다(금액은 쉼표, 묶음 없으면 빈 칸)', () => {
    expect(optionInputsFrom(options.slice(0, 2))).toEqual([
      { id: SHOULDER, name: '어깨 아래', amount: '5,000', group: '기장' },
      { id: 'clinic', name: '클리닉 추가', amount: '20,000', group: '' },
    ]);
  });
});
