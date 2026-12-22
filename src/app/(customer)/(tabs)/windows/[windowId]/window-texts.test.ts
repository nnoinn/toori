import { describe, expect, it } from 'vitest';

import type { SlotWindowMenu } from '@/server/slot-windows';

import {
  firstOpenMenuId,
  reserveHint,
  resolvePick,
  windowMenuGroups,
  windowMenuGroupTitle,
} from './window-texts';

// 시각은 UTC로 적는다. 한국 시간은 +9시간(2026-11-14 토요일)
const kst = (day: number, hour: number, minute = 0) =>
  new Date(Date.UTC(2026, 10, day, hour - 9, minute)).toISOString();

function menu(menuId: string, starts: { startAt: string; endAt: string }[]): SlotWindowMenu {
  return {
    menuId,
    serviceType: 'cut',
    name: `서비스 ${menuId}`,
    description: null,
    durationMinutes: 60,
    listPrice: 20000,
    discountRate: 30,
    salePrice: 14000,
    designerName: null,
    designerId: null,
    extraOptions: [],
    starts,
  };
}

describe('서비스·시작 시각 고르기', () => {
  const a = menu('a', []);
  const b = menu('b', [
    { startAt: kst(14, 14), endAt: kst(14, 15) },
    { startAt: kst(14, 14, 30), endAt: kst(14, 15, 30) },
  ]);

  it('처음에는 시작할 수 있는 시각이 있는 첫 서비스를 골라 둔다', () => {
    expect(firstOpenMenuId([a, b])).toBe('b');
    expect(firstOpenMenuId([a])).toBeNull();
  });

  it('고른 시각이 다시 불러온 목록에 없으면 시각만 비운다', () => {
    expect(resolvePick([a, b], { menuId: 'b', startAt: kst(14, 14, 30) }).start?.startAt).toBe(
      kst(14, 14, 30),
    );
    const gone = resolvePick([a, menu('b', [])], { menuId: 'b', startAt: kst(14, 14, 30) });
    expect(gone.menu?.menuId).toBe('b');
    expect(gone.start).toBeNull();
    expect(resolvePick([a], { menuId: 'b', startAt: null })).toEqual({ menu: null, start: null });
  });

  it('다 고르기 전에는 무엇을 고를지 알려 주고, 다 골랐으면 null', () => {
    expect(reserveHint(null, null)).toBe('서비스를 골라 주세요');
    expect(reserveHint(a, null)).toBe('이 서비스는 지금 고를 수 있는 시각이 없어요');
    expect(reserveHint(b, null)).toBe('시작 시각을 골라 주세요');
    expect(reserveHint(b, b.starts[0])).toBeNull();
  });

  it('서비스 점검으로 새 홀딩을 막는 동안은 다 골랐어도 점검 문구를 먼저 보여 주고 누를 수 없다 (A-117, #919)', () => {
    const paused = '결제 점검 중이에요 · 04:00까지';
    expect(reserveHint(b, b.starts[0], paused)).toBe(paused);
    expect(reserveHint(null, null, paused)).toBe(paused);
    expect(reserveHint(b, null, '곧 결제 점검을 시작해요 · 04:00까지')).toBe(
      '곧 결제 점검을 시작해요 · 04:00까지',
    );
    expect(reserveHint(b, b.starts[0], null)).toBeNull();
  });
});

describe('서비스를 디자이너별로 묶기 (S-110)', () => {
  const by = (menuId: string, designerName: string | null) => ({
    ...menu(menuId, []),
    designerName,
  });
  const ids = (groups: ReturnType<typeof windowMenuGroups>) =>
    groups.map((group) => [group.designerName, group.menus.map((item) => item.menuId)]);

  it('디자이너는 서비스 순서대로 처음 나온 차례, 묶음 안은 받은 순서, 이름 없는 서비스는 맨 아래 한 묶음', () => {
    const menus = [by('a', '지수'), by('b', null), by('c', '민지'), by('d', '지수'), by('e', null)];
    expect(ids(windowMenuGroups(menus))).toEqual([
      ['지수', ['a', 'd']],
      ['민지', ['c']],
      [null, ['b', 'e']],
    ]);
  });

  it('이름 있는 서비스가 하나도 없으면 이름 없는 한 묶음만(지금처럼 묶지 않고 보인다)', () => {
    const menus = [by('a', null), by('b', null)];
    expect(ids(windowMenuGroups(menus))).toEqual([[null, ['a', 'b']]]);
    expect(windowMenuGroups([])).toEqual([]);
  });

  it('묶음 제목: 적은 이름 그대로("지수", 12/2 nnoinn), 이름 없는 묶음은 "디자이너 지정 없음"(12/2 정찬형), 이름 있는 묶음이 없으면 제목 없음', () => {
    const mixed = windowMenuGroups([by('a', '지수'), by('b', null)]);
    expect(mixed.map((group) => windowMenuGroupTitle(group, mixed))).toEqual([
      '지수',
      '디자이너 지정 없음',
    ]);
    const unnamed = windowMenuGroups([by('a', null)]);
    expect(windowMenuGroupTitle(unnamed[0], unnamed)).toBeNull();
  });
});
