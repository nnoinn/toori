import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { type BusyItem, sharedItems, sharedNote, startProblem } from './busy-items';
import type { SlotMenuOption } from './slot-form';
import { TimeStep } from './slot-form-steps';
import { groupByKstDate, startCandidates } from './slot-time';

// 12/31(목)의 시각
const at = (hm: string, day = '2026-12-31') => new Date(`${day}T${hm}:00+09:00`);
const range = (start: string, end: string) => ({ start: at(start), end: at(end) });

const slot = (start: string, end: string, more: Partial<BusyItem> = {}): BusyItem => ({
  ...range(start, end),
  kind: 'slot',
  reserved: false,
  menuId: 'perm',
  name: '디자인 펌',
  designerIds: ['minji'],
  ...more,
});
const window = (start: string, end: string, designerIds: (string | null)[]): BusyItem => ({
  ...range(start, end),
  kind: 'window',
  reserved: false,
  menuId: null,
  name: null,
  designerIds,
});
/** 민지의 커트(1시간) */
const cut = (start: string, end: string, designerId: string | null = 'minji') => ({
  menuId: 'cut',
  designerId,
  ...range(start, end),
});

describe('한 시술 매물을 올릴 수 없는 시각 (S-110, SAME-01)', () => {
  it('같은 디자이너의 판매 전 매물·시간대와 겹쳐도 올릴 수 있다', () => {
    const busy = [slot('14:00', '16:00'), window('13:00', '18:00', ['minji'])];
    expect(startProblem(cut('15:00', '16:00'), busy)).toBeNull();
  });

  it('같은 디자이너의 예약과 겹치면 막고, 끝 시각에 바로 이어지면 막지 않는다', () => {
    const busy = [slot('14:00', '16:00', { reserved: true })];
    expect(startProblem(cut('15:30', '16:30'), busy)).toBe('reserved');
    expect(startProblem(cut('13:30', '14:30'), busy)).toBe('reserved');
    expect(startProblem(cut('16:00', '17:00'), busy)).toBeNull();
    expect(startProblem(cut('13:00', '14:00'), busy)).toBeNull();
  });

  it('시간대에서 손님이 예약한 시간도 예약이다', () => {
    const busy = [slot('14:00', '15:00', { kind: 'window_slot', reserved: true })];
    expect(startProblem(cut('14:30', '15:30'), busy)).toBe('reserved');
  });

  it('디자이너가 다르면 예약이 있어도 막지 않는다. 한쪽이라도 정하지 않았으면 막는다', () => {
    const mine = slot('14:00', '16:00', { reserved: true });
    const blank = slot('14:00', '16:00', { reserved: true, designerIds: [null] });
    expect(startProblem(cut('14:00', '15:00', 'jisu'), [mine])).toBeNull();
    expect(startProblem(cut('14:00', '15:00', null), [mine])).toBe('reserved');
    expect(startProblem(cut('14:00', '15:00', 'jisu'), [blank])).toBe('reserved');
  });

  it('같은 서비스를 같은 시작 시각에 또 올리는 것만 막는다', () => {
    const busy = [slot('14:00', '15:00', { menuId: 'cut', name: '커트' })];
    expect(startProblem(cut('14:00', '15:00'), busy)).toBe('same_menu');
    // 메뉴의 디자이너를 나중에 바꿨어도 같은 서비스다(DB slots_same_menu_start_unique)
    expect(startProblem(cut('14:00', '15:00', 'jisu'), busy)).toBe('same_menu');
    expect(startProblem(cut('14:30', '15:30'), busy)).toBeNull();
    // 시간대에서 손님이 고른 같은 서비스는 여기에 들지 않는다
    const inWindow = [{ ...busy[0], kind: 'window_slot' as const }];
    expect(startProblem(cut('14:00', '15:00'), inWindow)).toBeNull();
  });
});

describe('같은 시간에 이미 올린 매물 안내 (S-110)', () => {
  it('같은 묶음의 판매 전 매물과 시간대를 시간과 같이 알려 준다', () => {
    const busy = [slot('14:00', '16:00'), window('13:00', '18:00', ['jisu', 'minji'])];
    expect(sharedNote(cut('15:00', '16:00'), busy)).toBe(
      '이 시간에 이미 올린 매물이 있어요: 디자인 펌 14:00~16:00, 시간대 매물 13:00~18:00. 하나가 예약되면 겹치는 시간은 저절로 마감돼요.',
    );
  });

  it('다른 디자이너의 매물, 겹치지 않는 매물, 예약된 매물, 시간대 안에서 만든 매물은 넣지 않는다', () => {
    const busy = [
      slot('14:00', '16:00', { designerIds: ['jisu'] }),
      window('13:00', '18:00', ['jisu']),
      slot('16:00', '17:00'),
      slot('14:00', '16:00', { reserved: true }),
      slot('15:00', '16:00', { kind: 'window_slot' }),
    ];
    expect(sharedItems(cut('15:00', '16:00'), busy)).toEqual([]);
    expect(sharedNote(cut('15:00', '16:00'), busy)).toBeNull();
  });

  it('디자이너를 정하지 않아서 묶였으면 그 이유를 덧붙인다. 샵에 디자이너가 없으면 덧붙이지 않는다', () => {
    const reason = '디자이너를 정하지 않은 서비스는 모든 디자이너와 묶여요.';
    const blank = slot('14:00', '16:00', { designerIds: [null] });
    expect(sharedNote(cut('15:00', '16:00', null), [slot('14:00', '16:00')])).toContain(reason);
    expect(sharedNote(cut('15:00', '16:00'), [blank])).toContain(reason);
    expect(sharedNote(cut('15:00', '16:00', null), [blank])).not.toContain(reason);
    expect(sharedNote(cut('15:00', '16:00'), [slot('14:00', '16:00')])).not.toContain(reason);
  });

  it('여럿이면 셋까지 적고 나머지는 수로 알려 준다. 자정을 넘기면 (익일)을 붙인다', () => {
    const many = ['14:00', '14:30', '15:00', '15:30', '15:30'].map((start) => slot(start, '17:00'));
    expect(sharedNote(cut('15:00', '16:00'), many)).toContain('디자인 펌 15:00~17:00 외 2개.');
    const late = [{ ...slot('23:00', '23:30'), end: at('01:00', '2027-01-01') }];
    expect(
      sharedNote({ ...cut('23:30', '23:30'), end: at('00:30', '2027-01-01') }, late),
    ).toContain('디자인 펌 23:00~01:00(익일).');
  });
});

describe('② 시간 화면 (S-110, #1034 104번)', () => {
  const menu = {
    id: 'cut',
    name: '커트',
    durationMinutes: 60,
    designerId: 'minji',
  } as SlotMenuOption;
  const busy = [
    slot('14:00', '16:00'),
    slot('17:00', '18:00', { reserved: true }),
    slot('19:00', '20:00', { menuId: 'cut', name: '커트' }),
  ];
  const html = (start: string | null) =>
    renderToStaticMarkup(
      createElement(TimeStep, {
        menu,
        days: groupByKstDate(startCandidates(new Date('2026-12-30T09:10:00+09:00'))),
        todayKey: '2026-12-30',
        startWindow: 'advance',
        dateKey: '2026-12-31',
        businessHours: [],
        busyRanges: busy,
        startIso: start ? at(start).toISOString() : null,
        onChooseDate: () => {},
        onChooseStart: () => {},
      }),
    );
  const button = (time: string) =>
    html(null).match(new RegExp(`<button[^>]*>${time}</button>`))?.[0] ?? '';

  it('이미 올린 매물과 겹치는 시각은 고를 수 있고, 예약과 겹치거나 같은 서비스를 올린 시각은 이유와 함께 막는다', () => {
    expect(button('15:00')).not.toMatch(/disabled=""|line-through/);
    expect(button('16:30')).toMatch(/disabled="".*이미 예약이 있는 시간이에요/);
    expect(button('19:00')).toMatch(/disabled="".*같은 서비스를 이미 올린 시각이에요/);
    expect(button('19:30')).not.toContain('disabled=""');
    expect(html(null)).toContain('이미 예약이 있거나 같은 서비스를 올린 시각이라 고를 수 없어요');
  });

  it('겹치는 시각을 고르면 무엇과 겹치고 어떻게 되는지 알려 준다', () => {
    expect(html(null)).not.toContain('저절로 마감돼요');
    expect(html('15:00')).toContain('디자인 펌 14:00~16:00. 하나가 예약되면');
    expect(html('12:00')).not.toContain('저절로 마감돼요');
  });
});
