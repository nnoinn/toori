// 시간대 매물 등록 입력 확인 (#308). 묶음 합치기·겹침, 시작·영업시간, 이미 올린 시간, 메뉴·할인율을 본다.

import { describe, expect, it } from 'vitest';

import { kstToUtc } from '@/lib/time';

import { windowOverlapMessage } from './errors';
import { type BusyWindow, checkWindowDraft, mergeRanges, type ShopMenu } from './rules';

/** 2026-11-13(금) 한국 시간 'HH:MM' */
const at = (hm: string, day = 13) => {
  const [hour, minute] = hm.split(':').map(Number);
  return kstToUtc({ year: 2026, month: 11, day, hour, minute });
};
const range = (start: string, end: string) => ({ start: at(start), end: at(end) });

const NOW = at('09:00', 12);
const MENUS: ShopMenu[] = [
  {
    id: '11111111-1111-4111-8111-111111111111',
    serviceType: 'cut',
    name: '커트',
    description: null,
    listPrice: 20_000,
    durationMinutes: 60,
    designerName: null,
    designerId: null,
    extraOptions: [],
    hidden: false,
  },
  {
    id: '22222222-2222-4222-8222-222222222222',
    serviceType: 'perm',
    name: '펌',
    description: '디지털 펌',
    listPrice: 80_000,
    durationMinutes: 180,
    designerName: '지수',
    designerId: 'designer-jisu',
    extraOptions: [
      {
        id: '55555555-5555-4555-8555-555555555555',
        name: '어깨 아래 기장',
        amount: 10_000,
        group: '기장',
      },
    ],
    hidden: false,
  },
  {
    id: '33333333-3333-4333-8333-333333333333',
    serviceType: 'color',
    name: '숨긴 염색',
    description: null,
    listPrice: 60_000,
    durationMinutes: 120,
    designerName: null,
    designerId: null,
    extraOptions: [],
    hidden: true,
  },
];
const [CUT, PERM, HIDDEN] = MENUS;

const draft = (extra: Partial<Parameters<typeof checkWindowDraft>[0]> = {}) =>
  checkWindowDraft({
    ranges: [range('10:00', '12:00'), range('13:00', '18:00')],
    menus: [
      { menuId: CUT.id, discountRate: 30 },
      { menuId: PERM.id, discountRate: 20 },
    ],
    shopMenus: MENUS,
    businessHours: [],
    busy: [],
    now: NOW,
    ...extra,
  });

describe('mergeRanges', () => {
  it('맞닿은 묶음은 합치고 시작 순으로, 겹치면 null', () => {
    expect(
      mergeRanges([range('13:00', '15:00'), range('10:00', '12:00'), range('12:00', '13:00')]),
    ).toEqual([range('10:00', '15:00')]);
    expect(mergeRanges([range('10:00', '12:00'), range('11:30', '13:00')])).toBeNull();
  });
});

describe('checkWindowDraft', () => {
  it('묶음마다 시간대 하나, 게시 시각은 시작 48시간 전(지났으면 지금), 할인가는 서버가 계산', () => {
    const result = draft();
    expect(result).toEqual({
      ok: true,
      windows: [
        { ...range('10:00', '12:00'), status: 'published', publishAt: NOW },
        { ...range('13:00', '18:00'), status: 'published', publishAt: NOW },
      ],
      menus: [
        {
          menuId: CUT.id,
          serviceType: 'cut',
          menuName: '커트',
          menuDescription: null,
          listPrice: 20_000,
          durationMinutes: 60,
          discountRate: 30,
          salePrice: 14_000,
          designerName: null,
          designerId: null,
          extraOptions: [],
        },
        // 메뉴의 디자이너 이름·추가 요금 옵션을 그대로 복사한다(S-110·S-111 ①, #658)
        expect.objectContaining({
          menuId: PERM.id,
          discountRate: 20,
          salePrice: 64_000,
          designerName: '지수',
          designerId: 'designer-jisu',
          extraOptions: [
            {
              id: '55555555-5555-4555-8555-555555555555',
              name: '어깨 아래 기장',
              amount: 10_000,
              group: '기장',
            },
          ],
        }),
      ],
    });
  });

  it('48시간보다 먼 시간대는 게시예정으로 두고 48시간 전에 게시한다', () => {
    const result = draft({ ranges: [{ start: at('13:00', 20), end: at('18:00', 20) }] });
    expect(result).toMatchObject({
      ok: true,
      windows: [{ status: 'scheduled', publishAt: at('13:00', 18) }],
    });
  });

  it('입력 문제: 묶음·서비스 없음, 묶음끼리 겹침, 같은 메뉴 두 번, 선택지에 없는 할인율', () => {
    expect(draft({ ranges: [] })).toEqual({ ok: false, code: 'INVALID_INPUT' });
    expect(draft({ menus: [] })).toEqual({ ok: false, code: 'INVALID_INPUT' });
    expect(draft({ ranges: [range('10:00', '12:00'), range('11:00', '13:00')] })).toEqual({
      ok: false,
      code: 'INVALID_INPUT',
    });
    expect(
      draft({
        menus: [
          { menuId: CUT.id, discountRate: 30 },
          { menuId: CUT.id, discountRate: 20 },
        ],
      }),
    ).toEqual({ ok: false, code: 'INVALID_INPUT' });
    expect(draft({ menus: [{ menuId: CUT.id, discountRate: 25 }] })).toEqual({
      ok: false,
      code: 'INVALID_INPUT',
    });
  });

  it('시작·끝은 30분 단위, 시작은 지금 뒤·14일 안', () => {
    expect(draft({ ranges: [range('10:15', '12:00')] })).toEqual({
      ok: false,
      code: 'NOT_ON_STEP',
    });
    expect(draft({ ranges: [range('08:00', '12:00')], now: at('09:00') })).toEqual({
      ok: false,
      code: 'PAST',
    });
    expect(draft({ ranges: [{ start: at('10:00', 30), end: at('12:00', 30) }] })).toEqual({
      ok: false,
      code: 'TOO_FAR',
    });
  });

  it('끝이 시작과 같거나 빠른 묶음이 하나라도 있으면 INVALID_INPUT', () => {
    expect(draft({ ranges: [range('10:00', '10:00')] })).toEqual({
      ok: false,
      code: 'INVALID_INPUT',
    });
    expect(draft({ ranges: [range('13:00', '18:00'), range('10:00', '10:00')] })).toEqual({
      ok: false,
      code: 'INVALID_INPUT',
    });
  });

  it('끝만 30분 단위가 아니어도 NOT_ON_STEP이고, 여러 묶음 중 하나만 그래도 막는다', () => {
    expect(draft({ ranges: [range('10:00', '12:15')] })).toEqual({
      ok: false,
      code: 'NOT_ON_STEP',
    });
    expect(draft({ ranges: [range('13:00', '18:00'), range('10:00', '12:15')] })).toEqual({
      ok: false,
      code: 'NOT_ON_STEP',
    });
  });

  it('선택지에 없는 할인율이 서비스 하나에만 있어도 INVALID_INPUT', () => {
    expect(
      draft({
        menus: [
          { menuId: CUT.id, discountRate: 30 },
          { menuId: PERM.id, discountRate: 25 },
        ],
      }),
    ).toEqual({ ok: false, code: 'INVALID_INPUT' });
  });

  it('서비스 소요 시간이 가장 긴 묶음과 딱 같으면 고를 수 있다(펌 3시간, 10:00~13:00)', () => {
    expect(
      draft({ ranges: [range('10:00', '13:00')], menus: [{ menuId: PERM.id, discountRate: 30 }] })
        .ok,
    ).toBe(true);
  });

  it('영업시간 밖이거나 쉬는 날이면 막는다(영업시간을 입력하지 않은 요일은 막지 않는다)', () => {
    const hours = [{ weekday: 5, open: '11:00', close: '20:00' }];
    expect(draft({ businessHours: hours })).toEqual({ ok: false, code: 'OUTSIDE_HOURS' });
    expect(draft({ businessHours: [{ weekday: 5, closed: true }] })).toEqual({
      ok: false,
      code: 'CLOSED_DAY',
    });
    expect(draft({ businessHours: [{ weekday: 1, open: '11:00', close: '20:00' }] }).ok).toBe(true);
  });

  it('같은 묶음 디자이너가 든 시간대와 겹치면 WINDOW_OVERLAP과 무엇과 겹쳤는지 준다(다른 디자이너 시간대와는 겹쳐도 된다, S-110 2-2)', () => {
    const JISU = { id: 'designer-jisu', name: '지수' };
    const MINJI = { id: 'designer-minji', name: '민지' };
    const NOBODY = { id: null, name: null };
    const taken = (designers: BusyWindow['designers']) => ({
      ...range('17:00', '18:30'),
      designers,
    });
    const overlap = (designerName: string | null) => ({
      ok: false,
      code: 'WINDOW_OVERLAP',
      overlap: { ...range('17:00', '18:30'), designerName },
    });
    // 지수 펌만 고르면: 지수 시간대와는 막히고, 민지 시간대와는 된다
    const jisuOnly = { menus: [{ menuId: PERM.id, discountRate: 20 }] };
    expect(draft({ ...jisuOnly, busy: [taken([JISU])] })).toEqual(overlap('지수'));
    expect(draft({ ...jisuOnly, busy: [taken([MINJI])] }).ok).toBe(true);
    // 이미 올린 시간대에 디자이너를 정하지 않은 서비스가 있으면 모두와 묶인다
    expect(draft({ ...jisuOnly, busy: [taken([MINJI, NOBODY])] })).toEqual(overlap(null));
    // 고른 서비스에 디자이너를 정하지 않은 서비스(커트)가 있으면 모두와 묶이고, 같은 디자이너가 있으면 그 이름으로 알린다
    expect(draft({ busy: [taken([MINJI])] })).toEqual(overlap(null));
    expect(draft({ busy: [taken([MINJI, JISU])] })).toEqual(overlap('지수'));
    // 끝과 시작이 맞닿기만 하면 괜찮다
    expect(draft({ busy: [{ ...range('12:00', '13:00'), designers: [NOBODY] }] }).ok).toBe(true);
  });

  it('이름이 아니라 디자이너로 본다: 이름이 같아도 다른 디자이너면 겹쳐도 되고, 이름을 바꾼 같은 디자이너면 막힌다(S-414)', () => {
    const jisuOnly = { menus: [{ menuId: PERM.id, discountRate: 20 }] };
    const taken = (id: string, name: string) => ({
      ...range('17:00', '18:30'),
      designers: [{ id, name }],
    });
    expect(draft({ ...jisuOnly, busy: [taken('designer-other', '지수')] }).ok).toBe(true);
    expect(draft({ ...jisuOnly, busy: [taken('designer-jisu', '지수 원장')] })).toEqual({
      ok: false,
      code: 'WINDOW_OVERLAP',
      overlap: { ...range('17:00', '18:30'), designerName: '지수' },
    });
  });

  it('겹침 안내 문구는 겹친 시간대와 디자이너(이름이 빈 서비스면 묶이는 이유)를 알려 준다', () => {
    expect(windowOverlapMessage({ ...range('17:00', '18:30'), designerName: '김민지 실장' })).toBe(
      '김민지 실장의 서비스가 든 시간대(11/13(금) 17:00~18:30)와 시간이 겹쳐요',
    );
    expect(windowOverlapMessage({ ...range('17:00', '18:30'), designerName: null })).toBe(
      '디자이너 이름이 빈 서비스는 모든 디자이너와 묶여서, 이미 올린 시간대(11/13(금) 17:00~18:30)와 겹쳐요',
    );
  });

  it('숨긴 메뉴·남의 메뉴는 MENU_NOT_FOUND, 가장 긴 묶음보다 긴 메뉴는 MENU_TOO_LONG', () => {
    expect(draft({ menus: [{ menuId: HIDDEN.id, discountRate: 30 }] })).toEqual({
      ok: false,
      code: 'MENU_NOT_FOUND',
    });
    expect(
      draft({ menus: [{ menuId: '44444444-4444-4444-8444-444444444444', discountRate: 30 }] }),
    ).toEqual({ ok: false, code: 'MENU_NOT_FOUND' });
    expect(
      draft({
        ranges: [range('10:00', '12:00'), range('13:00', '15:00')],
        menus: [{ menuId: PERM.id, discountRate: 30 }],
      }),
    ).toEqual({ ok: false, code: 'MENU_TOO_LONG' });
  });
});
