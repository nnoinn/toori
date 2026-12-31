import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { windowOverlapMessage } from '@/server/slot-windows/errors';
import { findWindowOverlap } from '@/server/slot-windows/rules';

import type { BusyItem } from '../busy-items';
import type { SlotMenuOption } from '../slot-form';
import { takenRanges, windowConflict, windowNotes } from './window-busy';
import { dayCells } from './window-cells';
import { fittingMenuIds } from './window-draft';
import { ServicesStep } from './window-steps';

// 12/31(목)의 시각
const at = (hm: string) => new Date(`2026-12-31T${hm}:00+09:00`);
const range = (start: string, end: string) => ({ start: at(start), end: at(end) });

const slot = (start: string, end: string, more: Partial<BusyItem> = {}): BusyItem => ({
  ...range(start, end),
  kind: 'slot',
  reserved: false,
  menuId: 'perm',
  name: '디자인 펌',
  designerIds: ['jisu'],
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

const menu = (id: string, designer: { id: string; name: string } | null): SlotMenuOption => ({
  id,
  serviceType: 'cut',
  name: `${designer?.name ?? '모두'} 커트`,
  listPrice: 20000,
  durationMinutes: 60,
  designerName: designer?.name ?? null,
  designerId: designer?.id ?? null,
  extraOptions: [],
});
const jisu = menu('jisu-cut', { id: 'jisu', name: '지수' });
const minho = menu('minho-cut', { id: 'minho', name: '민호' });
const blank = menu('blank-cut', null);

describe('시간대에 담을 수 없는 서비스 (S-110, SAME-02)', () => {
  it('같은 디자이너의 시간대와 겹칠 때만 이유와 함께 막는다', () => {
    const busy = [window('13:00', '18:00', ['jisu'])];
    expect(windowConflict(jisu, [range('17:00', '19:00')], busy)).toBe(
      '지수의 서비스가 든 시간대(12/31(목) 13:00~18:00)와 시간이 겹쳐요',
    );
    expect(windowConflict(minho, [range('17:00', '19:00')], busy)).toBeNull();
    // 끝나는 시각에 바로 이어지면 겹치지 않는다
    expect(windowConflict(jisu, [range('18:00', '19:00')], busy)).toBeNull();
    // 묶음이 여럿이면 하나만 겹쳐도 막는다
    expect(windowConflict(jisu, [range('10:00', '12:00'), range('17:00', '19:00')], busy)).toMatch(
      /^지수의 서비스가/,
    );
  });

  it('한 시술 매물이나 예약과 겹쳐도 담을 수 있다', () => {
    const busy = [slot('14:00', '16:00'), slot('16:00', '17:00', { reserved: true })];
    expect(windowConflict(jisu, [range('13:00', '18:00')], busy)).toBeNull();
    expect(windowConflict(blank, [range('13:00', '18:00')], busy)).toBeNull();
  });

  it('화면이 막는 것과 알리는 말이 서버와 같다', () => {
    const ranges = [range('14:00', '16:00')];
    const windows = [
      window('13:00', '15:00', ['jisu']),
      window('15:00', '18:00', ['minho', null]),
      window('13:00', '18:00', [null]),
      window('13:00', '18:00', ['jisu', 'minho']),
      window('16:00', '18:00', ['jisu', null]),
    ];
    const cases = [...windows.map((item) => [item]), [windows[1], windows[0]], windows];
    for (const busy of cases) {
      for (const item of [jisu, minho, blank]) {
        const server = findWindowOverlap({
          ranges,
          designers: [{ id: item.designerId, name: item.designerName }],
          busy: busy.map(({ start, end, designerIds }) => ({
            start,
            end,
            designers: designerIds.map((id) => ({ id, name: null })),
          })),
        });
        expect(windowConflict(item, ranges, busy)).toBe(server && windowOverlapMessage(server));
      }
    }
  });
});

describe('① 시간표에서 잠글 칸 (S-110, #1034 104번)', () => {
  const locked = (menus: SlotMenuOption[], busy: BusyItem[]) =>
    dayCells('2026-12-31', [], at('00:00'), takenRanges(menus, busy))
      .filter((cell) => cell.lock === 'busy')
      .map((cell) => new Date(cell.start.getTime() + 9 * 3600_000).toISOString().slice(11, 16));

  it('디자이너를 쓰지 않는 샵은 시간대와 예약만 잠그고 판매 전 매물은 잠그지 않는다', () => {
    const busy = [
      slot('11:00', '12:00', { designerIds: [null] }),
      slot('13:00', '14:00', { designerIds: [null], reserved: true }),
      window('15:00', '16:00', [null]),
    ];
    expect(locked([blank], busy)).toEqual(['13:00', '13:30', '15:00', '15:30']);
  });

  it('그 시간에 올릴 수 있는 다른 디자이너의 서비스가 있으면 잠그지 않는다', () => {
    const busy = [
      window('13:00', '16:00', ['jisu']),
      slot('17:00', '18:00', { reserved: true, designerIds: ['jisu'] }),
    ];
    expect(locked([jisu, minho], busy)).toEqual([]);
    // 디자이너 계정처럼 그 디자이너의 서비스뿐이면 잠근다
    expect(locked([jisu], busy)).toHaveLength(8);
    // 디자이너를 정하지 않은 시간대는 모두와 묶인다
    expect(locked([jisu, minho], [window('13:00', '14:00', [null])])).toEqual(['13:00', '13:30']);
  });

  it('디자이너마다 다른 매물로 찼으면 모두 찬 시간만 잠근다', () => {
    const busy = [
      window('13:00', '16:00', ['jisu']),
      slot('15:00', '17:00', { reserved: true, designerIds: ['minho'] }),
    ];
    expect(locked([jisu, minho], busy)).toEqual(['15:00', '15:30']);
  });
});

describe('② 서비스 화면 (S-110, #1034 104번)', () => {
  const ranges = [range('13:00', '18:00')];

  it('같이 묶이는 매물과 빠지는 예약 시간을 알려 준다', () => {
    const busy = [
      slot('14:00', '16:00'),
      slot('16:00', '17:00', { reserved: true, name: '여성 커트' }),
      slot('13:00', '14:00', { designerIds: ['minho'], name: '전체 염색' }),
      slot('18:00', '19:00'),
    ];
    expect(windowNotes([jisu], ranges, busy)).toEqual([
      '이 시간에 이미 올린 매물이 있어요: 디자인 펌 14:00~16:00. 하나가 예약되면 겹치는 시간은 저절로 마감돼요.',
      '이미 예약된 시간에는 같은 디자이너의 서비스가 빠져요: 여성 커트 16:00~17:00.',
    ]);
    expect(windowNotes([], ranges, busy)).toEqual([]);
    expect(windowNotes([jisu], [range('10:00', '12:00')], busy)).toEqual([]);
    expect(windowNotes([blank], ranges, [slot('14:00', '16:00')])[0]).toMatch(
      /디자이너를 정하지 않은 서비스는 모든 디자이너와 묶여요\.$/,
    );
  });

  it('겹친 서비스는 이유와 함께 잠그고, 채워 둔 서비스에서도 뺀다', () => {
    const busy = [
      window('13:00', '15:00', ['jisu']),
      slot('15:00', '16:00', { designerIds: ['minho'] }),
    ];
    const menus = [jisu, minho];
    const chosenIds = fittingMenuIds(menus, new Set([jisu.id, minho.id]), ranges, busy);
    expect(chosenIds).toEqual([minho.id]);
    const html = renderToStaticMarkup(
      createElement(ServicesStep, {
        menus,
        ownOnly: false,
        ranges,
        busy,
        dateKey: '2026-12-31',
        chosenIds,
        prefilled: false,
        onToggle: () => {},
        designers: null,
        onDesignersChange: () => {},
      }),
    );
    const card = (name: string) =>
      html.split('<button').find((part) => part.includes(`>${name}<`)) ?? '';
    expect(card('지수 커트')).toContain('disabled=""');
    expect(card('지수 커트')).toContain('지수의 서비스가 든 시간대(12/31(목) 13:00~15:00)');
    expect(card('민호 커트')).not.toContain('disabled=""');
    expect(html).toContain('이 시간에 이미 올린 매물이 있어요: 디자인 펌 15:00~16:00.');
  });
});
