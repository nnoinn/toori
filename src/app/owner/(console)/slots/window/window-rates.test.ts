import { describe, expect, it } from 'vitest';

import {
  changedWindowRates,
  planWindowRates,
  windowRatesSaved,
  windowRatesSchema,
} from './window-rates';

// 시간대 매물 할인율 수정(11/16 정민석): 서비스마다 할인율만 바꾸고, 할인가는 정가 × (1 − 할인율)을 그대로(원 미만 버림, S-203)

const CUT = '00000000-0000-4000-8000-000000000001';
const PERM = '00000000-0000-4000-8000-000000000002';
const WINDOW = '00000000-0000-4000-8000-0000000000aa';

const current = [
  { menuId: CUT, listPrice: 33500, discountRate: 10 },
  { menuId: PERM, listPrice: 98000, discountRate: 20 },
];

describe('planWindowRates', () => {
  it('바뀐 서비스만 돌려주고 할인가는 등록과 같은 계산(33,500원 30% → 23,450원)', () => {
    expect(
      planWindowRates(current, [
        { menuId: CUT, discountRate: 30, openedRate: 10 },
        { menuId: PERM, discountRate: 20, openedRate: 20 },
      ]),
    ).toEqual({ ok: true, updates: [{ menuId: CUT, discountRate: 30, salePrice: 23450 }] });
  });

  it('하나도 바꾸지 않았으면 빈 목록', () => {
    expect(
      planWindowRates(current, [
        { menuId: PERM, discountRate: 20, openedRate: 20 },
        { menuId: CUT, discountRate: 10, openedRate: 10 },
      ]),
    ).toEqual({ ok: true, updates: [] });
  });

  it('보내지 않은 서비스는 지금 할인율 그대로 둔다', () => {
    expect(planWindowRates(current, [{ menuId: CUT, discountRate: 30, openedRate: 10 }])).toEqual({
      ok: true,
      updates: [{ menuId: CUT, discountRate: 30, salePrice: 23450 }],
    });
  });

  it('시간대에 없는 서비스가 있거나 같은 서비스를 두 번 보내면 받지 않는다', () => {
    const other = '00000000-0000-4000-8000-000000000003';
    const changed = { ok: false, problem: 'MENUS_CHANGED' };
    expect(
      planWindowRates(current, [
        { menuId: CUT, discountRate: 30, openedRate: 10 },
        { menuId: PERM, discountRate: 30, openedRate: 20 },
        { menuId: other, discountRate: 30, openedRate: 20 },
      ]),
    ).toEqual(changed);
    expect(
      planWindowRates(current, [
        { menuId: CUT, discountRate: 30, openedRate: 10 },
        { menuId: CUT, discountRate: 40, openedRate: 10 },
      ]),
    ).toEqual(changed);
  });

  it('서비스 종류 수가 같아도 같은 서비스를 두 번 보내거나 다른 서비스로 바꿔 보내면 받지 않는다', () => {
    const other = '00000000-0000-4000-8000-000000000003';
    const changed = { ok: false, problem: 'MENUS_CHANGED' };
    // 서비스는 커트·펌 둘 다 있지만 커트를 두 번 보냈다
    expect(
      planWindowRates(current, [
        { menuId: CUT, discountRate: 30, openedRate: 10 },
        { menuId: PERM, discountRate: 30, openedRate: 20 },
        { menuId: CUT, discountRate: 40, openedRate: 10 },
      ]),
    ).toEqual(changed);
    // 두 개를 보냈지만 펌 대신 시간대에 없는 서비스다
    expect(
      planWindowRates(current, [
        { menuId: CUT, discountRate: 30, openedRate: 10 },
        { menuId: other, discountRate: 30, openedRate: 20 },
      ]),
    ).toEqual(changed);
  });

  it('보낸 서비스를 그사이 다른 사람이 바꿨으면 나머지 서비스도 저장하지 않는다 (SLOT-19)', () => {
    // 커트를 연 때는 10%였는데 다른 사람이 50%로 바꿨다
    const saved = current.map((menu) =>
      menu.menuId === CUT ? { ...menu, discountRate: 50 } : menu,
    );
    const perm = { menuId: PERM, discountRate: 40, openedRate: 20 } as const;
    expect(
      planWindowRates(saved, [{ menuId: CUT, discountRate: 30, openedRate: 10 }, perm]),
    ).toEqual({ ok: false, problem: 'EDITED_BY_OTHER' });
    // 지금 값이 저장하려는 값과 이미 같으면 막지 않는다(저장됐는데 답을 받지 못해 다시 누른 때)
    expect(
      planWindowRates(saved, [{ menuId: CUT, discountRate: 50, openedRate: 10 }, perm]),
    ).toEqual({ ok: true, updates: [{ menuId: PERM, discountRate: 40, salePrice: 58800 }] });
  });
});

describe('windowRatesSaved', () => {
  it('보낸 할인율이 모두 지금 값이면 저장된 것이다. 보내지 않은 서비스는 보지 않는다', () => {
    const sent = [{ menuId: PERM, discountRate: 40, openedRate: 20 }];
    expect(windowRatesSaved(current, sent)).toBe(false);
    const saved = [
      { menuId: CUT, discountRate: 50 },
      { menuId: PERM, discountRate: 40 },
    ];
    expect(windowRatesSaved(saved, sent)).toBe(true);
    const both = [...sent, { menuId: CUT, discountRate: 30, openedRate: 10 }];
    expect(windowRatesSaved(saved, both), '하나라도 다르면 저장되지 않았다').toBe(false);
  });
});

describe('changedWindowRates', () => {
  it('창을 열었을 때와 할인율이 달라진 서비스만 보낸다', () => {
    expect(changedWindowRates(current, { [CUT]: 10, [PERM]: 40 })).toEqual([
      { menuId: PERM, discountRate: 40, openedRate: 20 },
    ]);
    expect(changedWindowRates(current, { [CUT]: 10, [PERM]: 20 })).toEqual([]);
  });

  it('두 사람이 같은 창을 같이 열어 서로 다른 서비스를 바꾸면 늦게 저장한 쪽이 먼저 바꾼 할인율을 되돌리지 않는다 (#1034 원-4)', () => {
    // 창을 연 사이 다른 사람이 커트를 10% → 50%로 바꿨다
    const saved = current.map((menu) =>
      menu.menuId === CUT ? { ...menu, discountRate: 50 } : menu,
    );
    const rates = changedWindowRates(current, { [CUT]: 10, [PERM]: 40 });
    const late = windowRatesSchema.parse({ windowId: WINDOW, rates });
    expect(planWindowRates(saved, late.rates)).toEqual({
      ok: true,
      updates: [{ menuId: PERM, discountRate: 40, salePrice: 58800 }],
    });
  });
});

describe('windowRatesSchema', () => {
  const input = (discountRate: number) => ({
    windowId: WINDOW,
    rates: [{ menuId: CUT, discountRate, openedRate: 10 }],
  });

  it('할인율은 등록과 같은 선택지(10/20/30/40/50%)만 받는다', () => {
    for (const rate of [10, 20, 30, 40, 50]) {
      expect(windowRatesSchema.safeParse(input(rate)).success).toBe(true);
    }
    for (const rate of [0, 5, 15, 60]) {
      expect(windowRatesSchema.safeParse(input(rate)).success).toBe(false);
    }
  });

  it('시간대·서비스 id 모양이 아니거나 서비스가 없거나 연 때의 할인율이 없으면 받지 않는다', () => {
    expect(windowRatesSchema.safeParse({ ...input(30), windowId: 'abc' }).success).toBe(false);
    expect(windowRatesSchema.safeParse({ windowId: WINDOW, rates: [] }).success).toBe(false);
    const noOpened = { windowId: WINDOW, rates: [{ menuId: CUT, discountRate: 30 }] };
    expect(windowRatesSchema.safeParse(noOpened).success).toBe(false);
  });
});
