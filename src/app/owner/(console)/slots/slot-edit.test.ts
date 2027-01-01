import { describe, expect, it } from 'vitest';

import { canEditSlot, type SlotHoldInput } from '@/features/slot-status/slot-status';
import { SLOT_STATUS_CASES } from '@/features/slot-status/slot-status-cases';

import {
  cannotEditAnymore,
  editStartWindow,
  openedValues,
  SLOT_EDIT_MESSAGES,
  slotEditedByOther,
  slotEditProblem,
} from './slot-edit';

const noHold: SlotHoldInput = { holdCustomerId: null, holdExpiresAt: null };
const heldUntil = (now: Date, deltaMs: number): SlotHoldInput => ({
  holdCustomerId: 'c1',
  holdExpiresAt: new Date(now.getTime() + deltaMs),
});

describe('매물 수정·마감 가능 여부 (O10, S-206)', () => {
  it('O1 canEditSlot과 같은 답을 낸다(상태 경우 × 홀딩 없음·홀딩 중·만료)', () => {
    for (const { name, slot, now } of SLOT_STATUS_CASES) {
      for (const hold of [noHold, heldUntil(now, 60_000), heldUntil(now, 0)]) {
        const input = { ...slot, ...hold };
        expect(slotEditProblem(input, now) === null, name).toBe(canEditSlot(input, now));
      }
    }
  });

  it('막힌 이유를 상태별로 알려준다', () => {
    const now = new Date('2026-10-31T12:00:00+09:00');
    const base = {
      publishAt: new Date('2026-10-30T12:00:00+09:00'),
      startAt: new Date('2026-11-01T12:00:00+09:00'),
      ...noHold,
    };
    expect(slotEditProblem({ ...base, status: 'published' }, now)).toBeNull();
    expect(slotEditProblem({ ...base, status: 'published', ...heldUntil(now, 60_000) }, now)).toBe(
      'SLOT_ON_HOLD',
    );
    expect(slotEditProblem({ ...base, status: 'reserved' }, now)).toBe('SLOT_RESERVED');
    expect(slotEditProblem({ ...base, status: 'closed' }, now)).toBe('SLOT_CLOSED');
    expect(slotEditProblem({ ...base, status: 'cancelled' }, now)).toBe('SLOT_ENDED');
    expect(slotEditProblem({ ...base, status: 'completed' }, now)).toBe('SLOT_ENDED');
    // 시작이 지난 게시중 매물은 마감으로 본다
    expect(
      slotEditProblem({ ...base, status: 'published' }, new Date('2026-11-01T12:00:00+09:00')),
    ).toBe('SLOT_CLOSED');
  });

  it('같은 시간의 다른 매물이 예약돼 저절로 마감된 매물은 그 까닭을 알려준다', () => {
    const closed = {
      status: 'closed',
      publishAt: new Date('2026-10-30T12:00:00+09:00'),
      startAt: new Date('2026-11-01T12:00:00+09:00'),
      ...noHold,
    } as const;
    const now = new Date('2026-10-31T12:00:00+09:00');
    const problem = slotEditProblem({ ...closed, closeReason: 'same_time_booked' }, now);
    expect(problem).toBe('SLOT_CLOSED_SAME_TIME');
    expect(SLOT_EDIT_MESSAGES[problem!]).toBe(
      '같은 시간에 예약이 들어와 자동으로 마감된 매물이에요',
    );
    // 원장님이 마감한 매물은 그대로다
    expect(slotEditProblem({ ...closed, closeReason: 'mistake' }, now)).toBe('SLOT_CLOSED');
    expect(slotEditProblem({ ...closed, closeReason: null }, now)).toBe('SLOT_CLOSED');
  });
});

describe('저장이 막힌 뒤 수정 화면을 계속 둘지 (SLOT-28, #1034 106번)', () => {
  it('예약·마감·판매가 끝났거나 없어진 매물은 더 고칠 수 없다', () => {
    for (const code of [
      'SLOT_NOT_FOUND',
      'SLOT_RESERVED',
      'SLOT_CLOSED',
      'SLOT_CLOSED_SAME_TIME',
      'SLOT_ENDED',
    ]) {
      expect(cannotEditAnymore(code), code).toBe(true);
    }
  });

  it('손님이 결제 중이거나 다른 사람이 고쳤거나 고른 값이 틀렸으면 고른 값을 두고 다시 하게 한다', () => {
    for (const code of ['SLOT_ON_HOLD', 'SLOT_CHANGED', 'EDITED_BY_OTHER', 'SLOT_OVERLAP']) {
      expect(cannotEditAnymore(code), code).toBe(false);
    }
  });
});

describe('고칠 때 고를 수 있는 시작 시각 범위 (S-205, 11/9)', () => {
  const now = new Date('2026-10-31T12:00:00+09:00');
  const startAt = new Date('2026-11-05T14:00:00+09:00');

  it('게시중이면 48시간 안, 게시예정이면 14일 안', () => {
    expect(editStartWindow({ status: 'published', publishAt: now, startAt }, now)).toBe(
      'published',
    );
    expect(
      editStartWindow(
        { status: 'scheduled', publishAt: new Date('2026-11-03T14:00:00+09:00'), startAt },
        now,
      ),
    ).toBe('advance');
  });

  it('게시 시각이 지나 저절로 게시중이 된 게시예정 매물은 게시중으로 본다', () => {
    expect(
      editStartWindow(
        { status: 'scheduled', publishAt: new Date('2026-10-31T11:00:00+09:00'), startAt },
        now,
      ),
    ).toBe('published');
  });
});

describe('화면을 연 사이 다른 사람이 고쳤는지 (SLOT-19, #1034 원-3)', () => {
  const MENU = '00000000-0000-4000-8000-000000000001';
  const OTHER_MENU = '00000000-0000-4000-8000-000000000002';
  const slot = {
    menuId: MENU,
    startAt: new Date('2026-11-01T10:00:00+09:00'),
    discountRate: 20,
    newCustomerOnly: false,
  };
  const opened = openedValues(slot);
  /** 할인율만 30%로 바꿔 저장한다 */
  const save = { ...opened, discountRate: 30, opened };

  it('메뉴·시작 시각·할인율·신규 고객 전용 중 하나라도 연 때와 다르면 다른 사람이 고친 것이다', () => {
    expect(slotEditedByOther(slot, save)).toBe(false);
    for (const changed of [
      { menuId: OTHER_MENU },
      { startAt: new Date('2026-11-01T11:00:00+09:00') },
      { discountRate: 50 },
      { newCustomerOnly: true },
    ]) {
      expect(slotEditedByOther({ ...slot, ...changed }, save), JSON.stringify(changed)).toBe(true);
    }
  });

  it('지금 값이 저장하려는 값과 이미 같으면 막지 않는다(저장됐는데 답을 받지 못해 다시 누른 때)', () => {
    expect(slotEditedByOther({ ...slot, discountRate: 30 }, save)).toBe(false);
  });

  it('같은 시각이면 적은 모양이 달라도 같은 값이다', () => {
    const sameTime = { ...opened, startAt: '2026-11-01T10:00:00+09:00' };
    expect(slotEditedByOther(slot, { ...save, opened: sameTime })).toBe(false);
  });

  it('연 때의 값을 보내지 않으면 저장하지 않게 고친 것으로 본다', () => {
    expect(slotEditedByOther(slot, { ...opened, discountRate: 30 })).toBe(true);
    expect(slotEditedByOther(slot, { ...save, opened: { menuId: MENU } })).toBe(true);
  });
});
