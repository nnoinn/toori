// 부분 마감 규칙 테스트. 기댓값은 docs/stage3-spec.md S-210(마감되는 것·시간대 매물·남기는 것·디자이너 체크박스)과
// #707 결정(시간대가 통째로 덮이면 시간대 마감, 되돌리기 없음)에서 가져온다(테스트 규칙 ①)

import { describe, expect, it } from 'vitest';

import {
  clipToWindow,
  closedAsPlanned,
  closedUnlikeConfirmed,
  designerAffected,
  hasPartialCloseWork,
  parsedRanges,
  partialCloseSchema,
  designersToClose,
  plannedResult,
  planPartialClose,
  type SingleListing,
  type WindowListing,
} from './partial-close';

const at = (time: string) => new Date(`2026-12-10T${time}:00+09:00`);
const range = (from: string, to: string) => ({ start: at(from), end: at(to) });
const KIM = { id: 'designer-kim', name: '김' };
const LEE = { id: 'designer-lee', name: '이' };

function single(
  id: string,
  from: string,
  to: string,
  extra: Partial<SingleListing> = {},
): SingleListing {
  return {
    id,
    ...range(from, to),
    menuName: '여성 커트',
    designerName: null,
    designerId: null,
    state: 'sellable',
    ...extra,
  };
}

/** 12~16시 시간대(명세 예시) */
function window12to16(extra: Partial<WindowListing> = {}): WindowListing {
  return {
    id: 'w1',
    ...range('12:00', '16:00'),
    menus: [{ menuName: '여성 커트', designerId: null }],
    inner: [],
    ...extra,
  };
}

describe('한 시술 매물', () => {
  it('고른 시간과 겹치는 판매 전 매물은 통째로 마감한다', () => {
    const plan = planPartialClose({
      ranges: [range('13:00', '14:00')],
      designers: [],
      singles: [single('a', '13:30', '14:30'), single('b', '14:00', '15:00')],
      windows: [],
    });
    expect(plan.closeSlots.map((slot) => slot.id)).toEqual(['a']);
  });

  it('예약된 매물은 마감하지 않고 남긴다', () => {
    const plan = planPartialClose({
      ranges: [range('13:00', '14:00')],
      designers: [],
      singles: [single('a', '13:00', '14:00', { state: 'reserved' })],
      windows: [],
    });
    expect(plan.closeSlots).toEqual([]);
    expect(plan.keptReserved.map((slot) => slot.id)).toEqual(['a']);
    expect(hasPartialCloseWork(plan)).toBe(false);
  });

  it('손님이 결제 중인 매물은 마감하지 않고 남긴다', () => {
    const plan = planPartialClose({
      ranges: [range('13:00', '14:00')],
      designers: [],
      singles: [single('a', '13:00', '14:00', { state: 'holding' })],
      windows: [],
    });
    expect(plan.closeSlots).toEqual([]);
    expect(plan.keptHolding).toMatchObject([{ id: 'a', windowId: null }]);
  });
});

describe('디자이너 체크박스', () => {
  const singles = [
    single('kim', '13:00', '14:00', { designerName: '김', designerId: KIM.id }),
    single('lee', '13:00', '14:00', { designerName: '이', designerId: LEE.id }),
    single('none', '13:00', '14:00'),
  ];

  it('아무도 고르지 않으면 모든 디자이너의 매물을 마감한다', () => {
    const plan = planPartialClose({
      ranges: [range('13:00', '14:00')],
      designers: [],
      singles,
      windows: [],
    });
    expect(plan.closeSlots.map((slot) => slot.id).sort()).toEqual(['kim', 'lee', 'none']);
  });

  it('고른 디자이너의 매물과 이름이 빈 매물만 마감하고, 다른 디자이너 매물은 그대로 둔다', () => {
    const plan = planPartialClose({
      ranges: [range('13:00', '14:00')],
      designers: [KIM],
      singles,
      windows: [],
    });
    expect(plan.closeSlots.map((slot) => slot.id).sort()).toEqual(['kim', 'none']);
  });

  it('이름이 빈 매물은 어느 디자이너를 골라도 막힌다', () => {
    expect(designerAffected([KIM], null)).toBe(true);
    expect(designerAffected([KIM], LEE.id)).toBe(false);
    expect(designerAffected([], LEE.id)).toBe(true);
  });

  it('이름이 아니라 디자이너로 본다: 이름이 같은 다른 디자이너는 그대로 두고, 이름을 바꾼 디자이너의 지난 이름 매물은 마감한다(S-414)', () => {
    const plan = planPartialClose({
      ranges: [range('13:00', '14:00')],
      designers: [KIM],
      singles: [
        single('same-name', '13:00', '14:00', { designerName: '김', designerId: LEE.id }),
        single('old-name', '13:00', '14:00', { designerName: '김 인턴', designerId: KIM.id }),
      ],
      windows: [],
    });
    expect(plan.closeSlots.map((slot) => slot.id)).toEqual(['old-name']);
  });
});

describe('시간대 매물', () => {
  it('12~16시 시간대에서 13~14시만 고르면 그 시간만 막고 나머지는 그대로 판다', () => {
    const plan = planPartialClose({
      ranges: [range('13:00', '14:00')],
      designers: [],
      singles: [],
      windows: [window12to16()],
    });
    expect(plan.closeWindows).toEqual([]);
    expect(plan.blockWindows).toMatchObject([
      { windowId: 'w1', ranges: [range('13:00', '14:00')], designers: [null] },
    ]);
  });

  it('고른 시간이 시간대 밖으로 넘치면 시간대 안만 막는다', () => {
    expect(clipToWindow([range('11:00', '13:00')], range('12:00', '16:00'))).toEqual([
      range('12:00', '13:00'),
    ]);
    expect(clipToWindow([range('09:00', '11:00')], range('12:00', '16:00'))).toEqual([]);
  });

  it('시간대 전체 시간을 덮고 모든 서비스가 막히면 시간대를 마감한다', () => {
    const plan = planPartialClose({
      ranges: [range('11:00', '14:00'), range('14:00', '17:00')],
      designers: [],
      singles: [],
      windows: [window12to16()],
    });
    expect(plan.closeWindows.map((window) => window.id)).toEqual(['w1']);
    expect(plan.blockWindows).toEqual([]);
  });

  it('시간대 전체를 덮어도 고르지 않은 디자이너의 서비스가 있으면 고른 디자이너의 시간만 막는다', () => {
    const plan = planPartialClose({
      ranges: [range('12:00', '16:00')],
      designers: [KIM],
      singles: [],
      windows: [
        window12to16({
          menus: [
            { menuName: '여성 커트', designerId: KIM.id },
            { menuName: '펌', designerId: LEE.id },
          ],
        }),
      ],
    });
    expect(plan.closeWindows).toEqual([]);
    expect(plan.blockWindows).toMatchObject([
      {
        windowId: 'w1',
        designers: [KIM],
        menus: [{ menuName: '여성 커트', designerId: KIM.id }],
      },
    ]);
  });

  it('고른 디자이너의 서비스도 이름이 빈 서비스도 없는 시간대는 건드리지 않는다', () => {
    const plan = planPartialClose({
      ranges: [range('13:00', '14:00')],
      designers: [LEE],
      singles: [],
      windows: [window12to16({ menus: [{ menuName: '여성 커트', designerId: KIM.id }] })],
    });
    expect(plan.blockWindows).toEqual([]);
    expect(hasPartialCloseWork(plan)).toBe(false);
  });

  it('막을 시간에 손님이 결제 중이거나 예약한 칸이 있으면 그 칸은 남긴다', () => {
    const plan = planPartialClose({
      ranges: [range('13:00', '14:00')],
      designers: [],
      singles: [],
      windows: [
        window12to16({
          inner: [
            {
              id: 'held',
              ...range('13:00', '14:00'),
              menuName: '여성 커트',
              designerName: null,
              designerId: null,
              state: 'holding',
            },
            {
              id: 'booked',
              ...range('13:30', '14:30'),
              menuName: '여성 커트',
              designerName: null,
              designerId: null,
              state: 'reserved',
            },
            {
              id: 'later',
              ...range('15:00', '16:00'),
              menuName: '여성 커트',
              designerName: null,
              designerId: null,
              state: 'reserved',
            },
          ],
        }),
      ],
    });
    expect(plan.keptHolding).toMatchObject([{ id: 'held', windowId: 'w1' }]);
    expect(plan.keptReserved.map((slot) => slot.id)).toEqual(['booked']);
  });
});

describe('전에 막아 둔 시간(slot_window_blocks)', () => {
  it('막아 둔 시간과 이번에 막는 시간을 합쳐 시간대 전체가 막히면 시간대를 마감한다', () => {
    const plan = planPartialClose({
      ranges: [range('14:00', '16:00')],
      designers: [],
      singles: [],
      windows: [window12to16({ blocks: [{ ...range('12:00', '14:00'), designerId: null }] })],
    });
    expect(plan.closeWindows.map((window) => window.id)).toEqual(['w1']);
    expect(plan.blockWindows).toEqual([]);
  });

  it('이미 막혀 있는 시간만 다시 고르면 그 시간대는 할 일이 없다', () => {
    const plan = planPartialClose({
      ranges: [range('13:00', '14:00')],
      designers: [],
      singles: [],
      windows: [window12to16({ blocks: [{ ...range('12:00', '15:00'), designerId: null }] })],
    });
    expect(hasPartialCloseWork(plan)).toBe(false);
  });

  it('다른 디자이너를 막아 둔 시간과 이번에 막는 디자이너를 합쳐 서비스가 모두 막히면 시간대를 마감한다', () => {
    const plan = planPartialClose({
      ranges: [range('12:00', '16:00')],
      designers: [KIM],
      singles: [],
      windows: [
        window12to16({
          menus: [
            { menuName: '여성 커트', designerId: KIM.id },
            { menuName: '펌', designerId: LEE.id },
          ],
          blocks: [{ ...range('12:00', '16:00'), designerId: LEE.id }],
        }),
      ],
    });
    // 이의 펌은 전에 막혔고 김의 커트는 이번에 막혀서, 시간대의 서비스가 모두 막힌다
    expect(plan.closeWindows.map((window) => window.id)).toEqual(['w1']);
  });

  it('이름이 빈 디자이너로 막아 둔 시간은 모든 서비스를 막은 것이다', () => {
    const plan = planPartialClose({
      ranges: [range('13:00', '14:00')],
      designers: [KIM],
      singles: [],
      windows: [
        window12to16({
          menus: [{ menuName: '여성 커트', designerId: KIM.id }],
          blocks: [{ ...range('12:00', '16:00'), designerId: null }],
        }),
      ],
    });
    expect(hasPartialCloseWork(plan)).toBe(false);
  });
});

describe('입력', () => {
  const KIM_ID = '11111111-1111-4111-8111-111111111111';
  const iso = (time: string) => at(time).toISOString();

  it('30분 단위가 아니거나 끝이 시작보다 빠르면 받지 않는다', () => {
    const ok = { ranges: [{ startAt: iso('13:00'), endAt: iso('14:00') }], designers: [] };
    expect(partialCloseSchema.safeParse(ok).success).toBe(true);
    expect(
      partialCloseSchema.safeParse({
        ranges: [{ startAt: iso('13:10'), endAt: iso('14:00') }],
        designers: [],
      }).success,
    ).toBe(false);
    expect(
      partialCloseSchema.safeParse({
        ranges: [{ startAt: iso('14:00'), endAt: iso('13:00') }],
        designers: [],
      }).success,
    ).toBe(false);
    expect(partialCloseSchema.safeParse({ ranges: [], designers: [] }).success).toBe(false);
  });

  it('이어진 시간은 하나로 합치고 같은 디자이너는 한 번만 남긴다', () => {
    const parsed = partialCloseSchema.parse({
      ranges: [
        { startAt: iso('14:00'), endAt: iso('15:00') },
        { startAt: iso('13:00'), endAt: iso('14:00') },
      ],
      designers: [KIM_ID, KIM_ID],
    });
    expect(parsedRanges(parsed)).toEqual({
      ranges: [range('13:00', '15:00')],
      designerIds: [KIM_ID],
    });
  });

  it('디자이너는 이름이 아니라 id(uuid)로만 받는다', () => {
    const input = (designers: string[]) => ({
      ranges: [{ startAt: iso('13:00'), endAt: iso('14:00') }],
      designers,
    });
    expect(partialCloseSchema.safeParse(input([KIM_ID])).success).toBe(true);
    expect(partialCloseSchema.safeParse(input(['김'])).success).toBe(false);
  });
});

describe('디자이너 계정 (S-415)', () => {
  const plan = (window: WindowListing, singles: SingleListing[] = []) =>
    planPartialClose({
      ranges: [range('12:00', '16:00')],
      designers: [KIM],
      singles,
      windows: [window],
      ownOnly: true,
    });
  const kimCut = { menuName: '김 커트', designerId: KIM.id };

  it('디자이너를 정하지 않은 매물은 마감하지 않는다', () => {
    const result = plan(window12to16({ menus: [] }), [
      single('own', '12:00', '13:00', { designerName: KIM.name, designerId: KIM.id }),
      single('unassigned', '13:00', '14:00'),
      single('others', '14:00', '15:00', { designerName: LEE.name, designerId: LEE.id }),
    ]);
    expect(result.closeSlots.map((slot) => slot.id)).toEqual(['own']);
  });

  it('자기 서비스만 든 시간대는 내내 고르면 마감한다', () => {
    const result = plan(window12to16({ menus: [kimCut] }));
    expect(result.closeWindows.map((window) => window.id)).toEqual(['w1']);
  });

  it('정하지 않은 서비스가 같이 든 시간대는 내내 골라도 마감하지 않고 자기 서비스만 막는다', () => {
    const result = plan(
      window12to16({ menus: [kimCut, { menuName: '여성 커트', designerId: null }] }),
    );
    expect(result.closeWindows).toEqual([]);
    expect(result.blockWindows).toMatchObject([{ designers: [KIM], menus: [kimCut] }]);
  });

  it('다른 디자이너 서비스가 이미 다 막혀 있어도 같이 든 시간대는 마감하지 않는다', () => {
    const result = plan(
      window12to16({
        menus: [kimCut, { menuName: '이 커트', designerId: LEE.id }],
        blocks: [{ ...range('12:00', '16:00'), designerId: LEE.id }],
      }),
    );
    expect(result.closeWindows).toEqual([]);
    expect(result.blockWindows).toHaveLength(1);
  });

  it('무엇을 골라 보내든 자기 디자이너만 마감한다. 원장님·매니저는 고른 대로다', () => {
    const shop = { shopId: 'shop', designerId: null };
    expect(designersToClose({ ...shop, role: 'designer', designerId: KIM.id }, [])).toEqual([
      KIM.id,
    ]);
    expect(designersToClose({ ...shop, role: 'designer', designerId: KIM.id }, [LEE.id])).toEqual([
      KIM.id,
    ]);
    expect(designersToClose({ ...shop, role: 'designer' }, [LEE.id])).toBeNull();
    expect(designersToClose({ ...shop, role: 'manager' }, [LEE.id])).toEqual([LEE.id]);
    expect(designersToClose({ ...shop, role: 'owner' }, [])).toEqual([]);
  });
});

describe('plannedResult', () => {
  it('마감했는데 답을 받지 못했을 때 보여 줄 결과는 확인 화면에서 보여 준 개수와 남는 매물이다 (ERR-05)', () => {
    const plan = planPartialClose({
      ranges: [range('12:00', '14:00')],
      designers: [],
      singles: [
        single('a', '12:00', '13:00'),
        single('b', '13:00', '14:00'),
        single('c', '12:30', '13:30', { state: 'reserved' }),
        single('d', '13:30', '14:30', { state: 'holding' }),
      ],
      windows: [window12to16()],
    });
    expect(plannedResult(plan)).toEqual({
      closedSlots: 2,
      closedWindows: 0,
      blockedWindows: 1,
      closed: {
        closeSlots: plan.closeSlots,
        closeWindows: plan.closeWindows,
        blockWindows: plan.blockWindows,
      },
      keptReserved: plan.keptReserved,
      keptHolding: plan.keptHolding,
    });
    expect(plan.keptReserved.map(({ id }) => id)).toEqual(['c']);
    expect(plan.keptHolding.map(({ id }) => id)).toEqual(['d']);
  });
});

describe('closedUnlikeConfirmed (SLOT-24, #1034 원-9)', () => {
  const plan = (singles: SingleListing[], windows: WindowListing[] = []) =>
    planPartialClose({ ranges: [range('12:00', '14:00')], designers: [], singles, windows });
  const a = single('a', '12:00', '13:00');
  const b = single('b', '13:00', '14:00');
  const whole = window12to16({ id: 'w2', ...range('12:00', '14:00') });

  it('확인 화면을 연 사이 새로 올라온 매물과 시간대만 골라낸다', () => {
    const changed = closedUnlikeConfirmed(plan([a]), plan([a, b], [window12to16(), whole]));
    expect(changed.closeSlots.map(({ id }) => id)).toEqual(['b']);
    expect(changed.closeWindows.map(({ id }) => id)).toEqual(['w2']);
    expect(changed.blockWindows.map(({ windowId }) => windowId)).toEqual(['w1']);
  });

  it('확인 화면에서 결제 중이라 남는다고 했는데 결제가 풀려 마감된 매물도 골라낸다', () => {
    const confirmed = plan([a, { ...b, state: 'holding' }]);
    expect(confirmed.keptHolding.map(({ id }) => id)).toEqual(['b']);
    expect(closedUnlikeConfirmed(confirmed, plan([a, b])).closeSlots.map(({ id }) => id)).toEqual([
      'b',
    ]);
  });

  it('확인 화면 그대로이거나 그보다 적게 마감했으면 비어 있다. 남긴 매물은 따로 보여 준다', () => {
    const none = { closeSlots: [], closeWindows: [], blockWindows: [] };
    const confirmed = plan([a, b], [window12to16(), whole]);
    expect(closedUnlikeConfirmed(confirmed, confirmed)).toEqual(none);
    expect(closedUnlikeConfirmed(confirmed, plan([a, { ...b, state: 'holding' }]))).toEqual(none);
  });
});

describe('closedAsPlanned', () => {
  const pick = { ranges: [range('12:00', '14:00')], designers: [], windows: [] };
  const a = single('a', '12:00', '13:00');
  const kept = single('c', '13:00', '14:00', { state: 'holding' });
  const plan = planPartialClose({ ...pick, singles: [a, kept] });
  const now = (singles: SingleListing[]) => planPartialClose({ ...pick, singles });

  it('다시 읽으니 마감할 것이 없고 남는 매물도 그대로면 앞에서 이미 마감된 것이다 (ERR-05)', () => {
    expect(closedAsPlanned(plan, now([kept]))).toBe(true);
    // 확인 화면에서 결제 중이던 매물이 그사이 예약됐거나, 결제하지 않아 닫혔다
    expect(closedAsPlanned(plan, now([{ ...kept, state: 'reserved' }]))).toBe(true);
    expect(closedAsPlanned(plan, now([]))).toBe(true);
  });

  it('마감하려던 매물을 그사이 손님이 결제하고 있거나 예약했으면 마감됐다고 보지 않는다 (ERR-05)', () => {
    expect(closedAsPlanned(plan, now([{ ...a, state: 'reserved' }, kept]))).toBe(false);
    expect(closedAsPlanned(plan, now([{ ...a, state: 'holding' }, kept]))).toBe(false);
  });

  it('아직 마감할 것이 있으면 마감된 것이 아니다 (ERR-05)', () => {
    expect(closedAsPlanned(plan, plan)).toBe(false);
  });
});
