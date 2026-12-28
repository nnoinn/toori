import { describe, expect, it } from 'vitest';

import type { DesignerProfile } from '@/features/designer-profile/types';
import type { SlotWindowMenu } from '@/server/slot-windows';

import {
  closedPickNotice,
  firstOpenMenuId,
  groupDesignerProfile,
  openMenusAt,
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

describe('시간대 상세를 열어 둔 사이 시간이 지나면 (HOLD-15, #931, 손 점검 30번)', () => {
  const menus = [
    menu('a', [
      { startAt: kst(14, 14), endAt: kst(14, 15) },
      { startAt: kst(14, 14, 30), endAt: kst(14, 15, 30) },
    ]),
    menu('b', [{ startAt: kst(14, 14), endAt: kst(14, 16) }]),
  ];
  const startsAt = (now: string) =>
    openMenusAt(menus, new Date(now)).map((item) => item.starts.map((start) => start.startAt));
  const picked = { menuId: 'a', startAt: kst(14, 14) };

  it('시작까지 딱 20분 남은 시각부터 고르는 목록에서 빠지고, 서비스는 남는다', () => {
    expect(startsAt(kst(14, 13, 39))).toEqual([[kst(14, 14), kst(14, 14, 30)], [kst(14, 14)]]);
    expect(startsAt(kst(14, 13, 40))).toEqual([[kst(14, 14, 30)], []]);
    expect(startsAt(kst(14, 14, 10))).toEqual([[], []]);
  });

  it('골라 둔 시각이 그렇게 빠졌으면 이유를 알려 준다', () => {
    const notice = (now: string, pick: Parameters<typeof closedPickNotice>[2] = picked) =>
      closedPickNotice(menus, openMenusAt(menus, new Date(now)), pick);
    expect(notice(kst(14, 13, 39))).toBeNull();
    expect(notice(kst(14, 13, 40))).toBe('고른 시각은 시작 20분 전이 지나서 예약할 수 없어요');
    // 아직 고르지 않았으면 알릴 것이 없다
    expect(notice(kst(14, 13, 40), { menuId: 'a', startAt: null })).toBeNull();
    // 남은 시각을 고르면 사라진다
    expect(notice(kst(14, 13, 40), { menuId: 'a', startAt: kst(14, 14, 30) })).toBeNull();
  });

  it('화면을 저절로 새로 읽었는데 골라 둔 시각이 목록에 없으면(그사이 다른 손님이 고름) 왜 풀렸는지 알려 준다(SHOW-41)', () => {
    const now = new Date(kst(14, 13));
    const taken = { menuId: 'a', startAt: kst(14, 15) };
    expect(closedPickNotice(menus, openMenusAt(menus, now), taken)).toBe(
      '고른 시각은 지금 예약할 수 없어요. 다른 시각을 골라 주세요',
    );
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

describe('묶음 제목의 디자이너 프로필 (C-312)', () => {
  const by = (menuId: string, designerName: string | null, designerId: string | null) => ({
    ...menu(menuId, []),
    designerName,
    designerId,
  });
  const jisu: DesignerProfile = {
    designerId: 'd-jisu',
    name: '지수',
    title: '실장',
    intro: null,
    photoUrl: null,
  };

  it('샵의 보이는 디자이너면 그 프로필, 숨긴 디자이너(목록에 없다)와 이름 없는 묶음은 null(이름만 보인다)', () => {
    const groups = windowMenuGroups([
      by('a', '지수', 'd-jisu'),
      by('b', '도윤', 'd-hidden'),
      by('c', null, null),
    ]);
    expect(groups.map((group) => groupDesignerProfile(group, [jisu]))).toEqual([jisu, null, null]);
  });

  it('이름이 같은 다른 디자이너의 서비스가 한 묶음에 섞이면 누구의 창인지 알 수 없어 null', () => {
    const [group] = windowMenuGroups([by('a', '지수', 'd-jisu'), by('b', '지수', 'd-other')]);
    expect(groupDesignerProfile(group, [jisu])).toBeNull();
  });
});
