// 시간대 매물 서버 함수 (#308). 원장님 함수(등록·지난 설정·마감, 진짜 버전 ①)는 권한·확인·저장에 넘기는 값·실패 코드를,
// 고객 [예약하기](아직 홀딩하지 않음)는 고른 서비스·시각 확인과 실패 코드를 본다. 로그인·DB·시각은 가짜로 바꿔서 DB 없이 돈다
// (실제 DB 읽기·저장과 고객 목록·상세는 store.db.test.ts, owner-store.db.test.ts, queries.db.test.ts, 계산은 view.test.ts).

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { fail, ok } from '@/lib/result';
import { kstToUtc } from '@/lib/time';
import { PUBLISH_PAUSED_MESSAGE } from '@/server/shops/publish-pause-message';

import type { BusyWindow, ShopMenu } from './rules';
import type { BusyRange } from './starts';
import { SLOT_WINDOW_ERRORS } from './errors';
import type { WindowHoldOutcome } from './hold-store';

const SHOP = '5d6e7f80-9a1b-4c2d-8e3f-405162738495';
const WINDOW_ID = '6e7f8091-a2b3-4c4d-9e5f-60718293a4b5';
/** 2026-11-12(목) 한국 시간 'HH:MM', day로 날짜를 바꾼다 */
const at = (hm: string, day = 12) => {
  const [hour, minute] = hm.split(':').map(Number);
  return kstToUtc({ year: 2026, month: 11, day, hour, minute });
};
const NOW = at('12:00');

const CUT: ShopMenu = {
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
};
const PERM: ShopMenu = {
  id: '22222222-2222-4222-8222-222222222222',
  serviceType: 'perm',
  name: '펌',
  description: null,
  listPrice: 80_000,
  durationMinutes: 180,
  designerName: null,
  designerId: null,
  extraOptions: [],
  hidden: false,
};

const OWNER = {
  userId: 'owner-user',
  ownerId: 'owner-1',
  shopId: SHOP,
  role: 'owner',
  designerId: null,
};
/** 디자이너 민지의 계정(S-415) */
const DESIGNER = { ...OWNER, role: 'designer', designerId: 'minji' };

const state = vi.hoisted(() => ({
  owner: null as unknown,
  customer: null as unknown,
  approved: null as unknown,
  publishable: null as unknown,
  now: new Date(),
  menus: [] as ShopMenu[],
  busy: [] as BusyWindow[],
  occupied: [] as BusyRange[],
  holdCalls: [] as unknown[],
  holdOutcome: null as WindowHoldOutcome | null,
  holdError: null as unknown,
  inserted: [] as unknown[],
  insertError: null as unknown,
  closed: [] as unknown[],
  closeOutcome: null as unknown,
  windowDesigners: [] as (string | null)[],
  settingsCalls: [] as unknown[],
  queued: [] as unknown[],
  recorded: [] as unknown[],
  recordError: null as unknown,
}));

vi.mock('@/lib/request-time', () => ({ getRequestNow: async () => state.now }));
vi.mock('@/server/auth', async () => ({
  canHandleDesigner: (await import('@/server/auth/designer-scope')).canHandleDesigner,
  requireShopMember: async () => state.owner,
  requireCustomer: async () => state.customer,
}));
vi.mock('@/server/shops', () => ({
  assertShopApproved: async () => state.approved,
  assertShopCanPublish: async () => state.publishable,
}));
vi.mock('@/db', () => ({
  getDb: () => ({ transaction: (run: (tx: string) => unknown) => run('tx') }),
}));
// 점검이 없는 평소 상태(A-117). 점검 중은 actions.test.ts가 본다
vi.mock('@/server/maintenance/store', () => ({ readOpenMaintenance: async () => null }));
vi.mock('./store', () => ({
  readWindowShop: async () => ({ businessHours: [], menus: state.menus }),
  readShopBusyWindows: async () => state.busy,
  readWindowDesignerIds: async () => state.windowDesigners,
  readLastWindowSettings: async (...args: unknown[]) => {
    state.settingsCalls.push(args.slice(1));
    return null;
  },
  readOccupiedRanges: async () => state.occupied,
  // 목록·상세 읽기는 queries.db.test.ts가 실제 DB로 본다
  readAreaWindows: async () => [],
  readOccupiedRangesByShop: async () => new Map(),
  readWindowShopProfile: async () => null,
  insertSlotWindows: async (
    tx: unknown,
    input: { windows: { start: Date; end: Date; publishAt: Date; status: string }[] },
  ) => {
    if (state.insertError) throw state.insertError;
    state.inserted.push({ tx, ...input });
    return input.windows.map((window, index) => ({
      id: `window-${index + 1}`,
      startAt: window.start,
      endAt: window.end,
      publishAt: window.publishAt,
      status: window.status,
    }));
  },
  closeWindow: async (db: unknown, input: object) => {
    state.closed.push({ db, ...input });
    return state.closeOutcome;
  },
}));

// 샵 작업 기록(S-415 MEMBER-18). 저장과 같은 트랜잭션에서 누가 무엇을 했다고 넘기는지만 본다(실제 저장은 shop-actions의 DB 테스트)
vi.mock('@/server/shop-actions', () => ({
  recordShopActions: async (tx: unknown, actor: unknown, entries: unknown) => {
    if (state.recordError) throw state.recordError;
    state.recorded.push({ tx, actor, entries });
  },
}));

// 조건 알림(C-604) 맞추기·보내기는 condition-alerts.test.ts가 본다. 여기서는 저장한 시간대로 불렀는지만
vi.mock('@/server/notifications/condition-alerts', () => ({
  queueConditionAlerts: (input: unknown) => state.queued.push(input),
}));

vi.mock('./hold-store', () => ({
  // 홀딩 저장(칸 만들기·한 사람 한 개·결제 없이 끝난 칸 닫기)은 hold-store.db.test.ts가 실제 DB로 본다
  acquireWindowHold: async (tx: unknown, input: unknown) => {
    state.holdCalls.push({ tx, input });
    if (state.holdError) throw state.holdError;
    return state.holdOutcome;
  },
}));

const { closeSlotWindow, createSlotWindows, getLastWindowSettings, holdWindowSlot } =
  await import('./actions');

beforeEach(() => {
  state.owner = ok(OWNER);
  state.windowDesigners = [];
  state.settingsCalls = [];
  state.customer = ok({ userId: 'customer-user', customerId: 'customer-1' });
  state.approved = ok(null);
  state.publishable = ok(null);
  state.inserted = [];
  state.insertError = null;
  state.queued = [];
  state.recorded = [];
  state.recordError = null;
  state.closed = [];
  state.closeOutcome = { ok: true, closedAt: NOW, keptSlots: [] };
  state.now = NOW;
  state.menus = [CUT, PERM];
  state.busy = [];
  state.occupied = [];
  state.holdCalls = [];
  state.holdOutcome = { ok: true, slotId: 'slot-1', holdExpiresAt: at('12:10') };
  state.holdError = null;
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('createSlotWindows (원장님)', () => {
  const input = {
    ranges: [
      { startAt: at('10:00', 13).toISOString(), endAt: at('12:00', 13).toISOString() },
      { startAt: at('13:00', 13).toISOString(), endAt: at('18:00', 13).toISOString() },
    ],
    menus: [
      { menuId: CUT.id, discountRate: 30 },
      { menuId: PERM.id, discountRate: 20 },
    ],
    newCustomerOnly: false,
  };

  it('확인을 통과하면 합친 묶음·서비스 값·만든 원장님을 한 트랜잭션으로 저장하고 저장한 시간대를 돌려준다. 저장한 시간대로 조건 알림을 예약한다', async () => {
    const result = await createSlotWindows(SHOP, { ...input, newCustomerOnly: true });
    expect(result).toEqual({
      ok: true,
      data: {
        windows: [
          {
            windowId: 'window-1',
            startAt: at('10:00', 13).toISOString(),
            endAt: at('12:00', 13).toISOString(),
            publishAt: NOW.toISOString(),
            status: 'published',
          },
          {
            windowId: 'window-2',
            startAt: at('13:00', 13).toISOString(),
            endAt: at('18:00', 13).toISOString(),
            publishAt: NOW.toISOString(),
            status: 'published',
          },
        ],
      },
    });
    expect(state.inserted).toEqual([
      {
        tx: 'tx',
        shopId: SHOP,
        createdBy: 'owner-user',
        newCustomerOnly: true,
        windows: [
          expect.objectContaining({ start: at('10:00', 13), end: at('12:00', 13) }),
          expect.objectContaining({ start: at('13:00', 13), end: at('18:00', 13) }),
        ],
        menus: [
          expect.objectContaining({ menuId: CUT.id, discountRate: 30, salePrice: 14_000 }),
          expect.objectContaining({ menuId: PERM.id, discountRate: 20, salePrice: 64_000 }),
        ],
      },
    ]);
    expect(state.queued).toEqual([{ windowIds: ['window-1', 'window-2'] }]);
  });

  it('올린 시간대마다 샵 작업 기록을 같은 트랜잭션에서 한 줄씩 남긴다(MEMBER-18)', async () => {
    state.owner = ok({ ...OWNER, role: 'manager' });
    await createSlotWindows(SHOP, input);
    expect(state.recorded).toEqual([
      {
        tx: 'tx',
        actor: { ...OWNER, role: 'manager' },
        entries: [
          {
            action: 'window.create',
            targetId: 'window-1',
            detail: {
              startAt: at('10:00', 13).toISOString(),
              endAt: at('12:00', 13).toISOString(),
              menuCount: 2,
            },
          },
          {
            action: 'window.create',
            targetId: 'window-2',
            detail: {
              startAt: at('13:00', 13).toISOString(),
              endAt: at('18:00', 13).toISOString(),
              menuCount: 2,
            },
          },
        ],
      },
    ]);
  });

  it('샵 작업 기록을 남기지 못하면 성공으로 끝내지 않고 조건 알림도 예약하지 않는다(MEMBER-18)', async () => {
    state.recordError = new Error('기록 실패');
    await expect(createSlotWindows(SHOP, input)).rejects.toThrow('기록 실패');
    expect(state.queued).toEqual([]);
  });

  it('확인 뒤 다른 요청이 같은 시간을 먼저 저장해서 DB가 막으면 WINDOW_OVERLAP, 다른 DB 오류는 그대로 던진다', async () => {
    state.insertError = Object.assign(new Error('exclusion'), {
      constraint_name: 'slot_windows_no_overlap',
    });
    expect(await createSlotWindows(SHOP, input)).toEqual({
      ok: false,
      error: {
        code: 'WINDOW_OVERLAP',
        message: '같은 디자이너의 서비스가 든 시간대와 시간이 겹쳐요',
      },
    });
    state.insertError = new Error('connection lost');
    await expect(createSlotWindows(SHOP, input)).rejects.toThrow('connection lost');
    // 저장하지 못했으면 조건 알림을 예약하지 않는다
    expect(state.queued).toEqual([]);
  });

  it('확인에 실패하면 저장하지 않고 코드와 문구로: 겹침, 긴 메뉴, 모양이 틀린 입력', async () => {
    // 이름이 빈 서비스가 든 시간대와 겹치면 무엇과 겹쳤는지 알린다(S-110 2-2)
    state.busy = [
      { start: at('17:00', 13), end: at('19:00', 13), designers: [{ id: null, name: null }] },
    ];
    expect(await createSlotWindows(SHOP, input)).toEqual({
      ok: false,
      error: {
        code: 'WINDOW_OVERLAP',
        message:
          '디자이너 이름이 빈 서비스는 모든 디자이너와 묶여서, 이미 올린 시간대(11/13(금) 17:00~19:00)와 겹쳐요',
      },
    });
    state.busy = [];
    expect(
      await createSlotWindows(SHOP, {
        ...input,
        ranges: [input.ranges[0]],
        menus: [{ menuId: PERM.id, discountRate: 30 }],
      }),
    ).toMatchObject({ ok: false, error: { code: 'MENU_TOO_LONG' } });
    expect(
      await createSlotWindows(SHOP, { ...input, ranges: [{ startAt: 'x', endAt: 'y' }] }),
    ).toMatchObject({ ok: false, error: { code: 'INVALID_INPUT' } });
    expect(state.inserted).toEqual([]);
    expect(state.queued).toEqual([]);
  });

  it('내 샵이 아니거나 입점 승인 전이면 그 실패', async () => {
    state.owner = fail('FORBIDDEN', '권한이 없어요');
    expect(await createSlotWindows(SHOP, input)).toEqual(fail('FORBIDDEN', '권한이 없어요'));
    state.owner = ok(OWNER);
    state.approved = fail('SHOP_NOT_APPROVED', '입점 승인 뒤에 올릴 수 있어요');
    expect(await createSlotWindows(SHOP, input)).toEqual(
      fail('SHOP_NOT_APPROVED', '입점 승인 뒤에 올릴 수 있어요'),
    );
  });

  it('디자이너는 자기 디자이너의 메뉴만 담는다. 다른 디자이너·정하지 않음 메뉴가 하나라도 있으면 MENU_NOT_FOUND이고, 매니저는 모두 담는다(MEMBER-06)', async () => {
    const create = async (menus: ShopMenu[]) => {
      const result = await createSlotWindows(SHOP, {
        ranges: [{ startAt: at('13:00', 13).toISOString(), endAt: at('18:00', 13).toISOString() }],
        menus: menus.map((menu) => ({ menuId: menu.id, discountRate: 30 })),
        newCustomerOnly: false,
      });
      return result.ok ? 'ok' : result.error.code;
    };
    const [mine, other] = [
      { ...CUT, designerName: '민지', designerId: 'minji' },
      { ...PERM, designerName: '서연', designerId: 'seoyeon' },
    ];
    state.menus = [mine, other];
    state.owner = ok(DESIGNER);
    expect(await create([mine, other])).toBe('MENU_NOT_FOUND');
    expect(await create([other])).toBe('MENU_NOT_FOUND');
    state.menus = [CUT];
    expect(await create([CUT])).toBe('MENU_NOT_FOUND');
    expect(state.inserted).toEqual([]);

    state.menus = [mine, other];
    expect(await create([mine])).toBe('ok');
    state.owner = ok({ ...DESIGNER, role: 'manager' });
    expect(await create([mine, other])).toBe('ok');
  });

  it('운영자가 새 매물 게시를 멈춘 샵이면(#373 ④) 그 실패이고 저장하지 않는다', async () => {
    state.publishable = fail('PUBLISH_PAUSED', PUBLISH_PAUSED_MESSAGE);
    expect(await createSlotWindows(SHOP, input)).toEqual(
      fail('PUBLISH_PAUSED', PUBLISH_PAUSED_MESSAGE),
    );
    expect(state.inserted).toEqual([]);
    expect(state.queued).toEqual([]);
    expect(SLOT_WINDOW_ERRORS.PUBLISH_PAUSED).toBe(PUBLISH_PAUSED_MESSAGE);
  });

  it('실패 흉내 스위치', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('DEV_FAKE_SLOT_WINDOWS_FAILURE', 'createSlotWindows:OUTSIDE_HOURS');
    expect(await createSlotWindows(SHOP, input)).toMatchObject({
      ok: false,
      error: { code: 'OUTSIDE_HOURS' },
    });
  });
});

describe('getLastWindowSettings·closeSlotWindow (원장님)', () => {
  const windowId = '99999999-9999-4999-8999-999999999999';

  it('지난 설정: 내 샵이 아니면 그 실패', async () => {
    state.owner = fail('FORBIDDEN', '권한이 없어요');
    expect(await getLastWindowSettings(SHOP)).toEqual(fail('FORBIDDEN', '권한이 없어요'));
  });

  it('마감: 내 샵·시간대·고른 사유·서버 시각으로 한 트랜잭션에서 마감하고 마감 시각을 돌려준다', async () => {
    expect(await closeSlotWindow(SHOP, { windowId, reason: 'mistake' })).toEqual(
      ok({ closedAt: NOW.toISOString(), keptSlots: [] }),
    );
    expect(state.closed).toEqual([
      { db: 'tx', shopId: SHOP, windowId, reason: 'mistake', now: NOW },
    ]);
  });

  it('마감: 손님이 결제 중이라 남긴 칸을 시각·서비스·홀딩 끝 시각과 함께 돌려준다(#308 ③-2)', async () => {
    state.closeOutcome = {
      ok: true,
      closedAt: NOW,
      keptSlots: [
        {
          slotId: 'slot-1',
          startAt: at('14:00', 13),
          endAt: at('15:00', 13),
          menuName: '커트',
          holdExpiresAt: at('12:07'),
        },
      ],
    };
    expect(await closeSlotWindow(SHOP, { windowId, reason: 'other_channel' })).toEqual(
      ok({
        closedAt: NOW.toISOString(),
        keptSlots: [
          {
            slotId: 'slot-1',
            startAt: at('14:00', 13).toISOString(),
            endAt: at('15:00', 13).toISOString(),
            menuName: '커트',
            holdExpiresAt: at('12:07').toISOString(),
          },
        ],
      }),
    );
  });

  it('마감: 사유와 남긴 칸 수로 샵 작업 기록을 같은 트랜잭션에서 한 줄 남긴다. 막히면 남기지 않는다(MEMBER-18)', async () => {
    state.owner = ok(DESIGNER);
    state.windowDesigners = ['seoyeon'];
    await closeSlotWindow(SHOP, { windowId, reason: 'mistake' });
    state.windowDesigners = ['minji'];
    state.closeOutcome = { ok: false, code: 'WINDOW_CLOSED' };
    await closeSlotWindow(SHOP, { windowId, reason: 'mistake' });
    expect(state.recorded).toEqual([]);

    const kept = {
      slotId: 'slot-1',
      startAt: at('14:00', 13),
      endAt: at('15:00', 13),
      menuName: '커트',
      holdExpiresAt: at('12:07'),
    };
    state.closeOutcome = { ok: true, closedAt: NOW, keptSlots: [kept] };
    await closeSlotWindow(SHOP, { windowId, reason: 'mistake' });
    expect(state.recorded).toEqual([
      {
        tx: 'tx',
        actor: DESIGNER,
        entries: [
          {
            action: 'window.close',
            targetId: windowId,
            detail: { reason: 'mistake', keptSlotCount: 1 },
          },
        ],
      },
    ]);
  });

  it('지난 설정: 부른 계정을 넘겨서 디자이너면 자기 서비스만 읽는다', async () => {
    state.owner = ok(DESIGNER);
    expect(await getLastWindowSettings(SHOP)).toEqual(ok(null));
    expect(state.settingsCalls).toEqual([[SHOP, DESIGNER]]);
  });

  it('마감: 디자이너는 자기 서비스만 든 시간대만 마감한다. 다른 서비스가 같이 들었으면 WINDOW_SHARED, 자기 서비스가 없으면 WINDOW_NOT_FOUND(MEMBER-06)', async () => {
    const close = async (designerIds: (string | null)[]) => {
      state.windowDesigners = designerIds;
      const result = await closeSlotWindow(SHOP, { windowId, reason: 'mistake' });
      return result.ok ? 'ok' : result.error.code;
    };
    state.owner = ok(DESIGNER);
    expect(await close(['minji', 'seoyeon'])).toBe('WINDOW_SHARED');
    expect(await close(['minji', null])).toBe('WINDOW_SHARED');
    expect(await close(['seoyeon'])).toBe('WINDOW_NOT_FOUND');
    expect(await close([])).toBe('WINDOW_NOT_FOUND');
    expect(state.closed).toEqual([]);
    expect(await close(['minji', 'minji'])).toBe('ok');
    state.owner = ok({ ...DESIGNER, role: 'manager' });
    expect(await close(['minji', 'seoyeon'])).toBe('ok');
    expect(state.closed).toHaveLength(2);
  });

  it('마감: 없는·남의 시간대, 이미 마감·끝난 시간대는 그 코드와 문구로', async () => {
    state.closeOutcome = { ok: false, code: 'WINDOW_NOT_FOUND' };
    expect(await closeSlotWindow(SHOP, { windowId, reason: 'mistake' })).toEqual({
      ok: false,
      error: { code: 'WINDOW_NOT_FOUND', message: '시간대 매물을 찾을 수 없어요' },
    });
    state.closeOutcome = { ok: false, code: 'WINDOW_CLOSED' };
    expect(await closeSlotWindow(SHOP, { windowId, reason: 'mistake' })).toEqual({
      ok: false,
      error: { code: 'WINDOW_CLOSED', message: '이미 마감한 시간대예요' },
    });
  });

  it('마감: 원장님이 고르지 않는 사유(hold_released)나 모양이 틀린 id는 받지 않는다', async () => {
    expect(await closeSlotWindow(SHOP, { windowId, reason: 'hold_released' })).toMatchObject({
      ok: false,
      error: { code: 'INVALID_INPUT' },
    });
    expect(await closeSlotWindow(SHOP, { windowId: 'x', reason: 'mistake' })).toMatchObject({
      ok: false,
      error: { code: 'INVALID_INPUT' },
    });
    expect(state.closed).toEqual([]);
  });
});

describe('holdWindowSlot (고객)', () => {
  const hold = (startAt = at('14:00', 13).toISOString(), menuId = CUT.id) =>
    holdWindowSlot({ windowId: WINDOW_ID, menuId, startAt });

  it('그 고객 계정·서버 시각으로 한 트랜잭션에서 홀딩하고, 매물 id·만료 시각·서버 시각을 준다', async () => {
    expect(await hold()).toEqual(
      ok({
        slotId: 'slot-1',
        holdExpiresAt: at('12:10').toISOString(),
        serverNow: NOW.toISOString(),
      }),
    );
    expect(state.holdCalls).toEqual([
      {
        tx: 'tx',
        input: {
          windowId: WINDOW_ID,
          menuId: CUT.id,
          startAt: at('14:00', 13),
          customerId: 'customer-1',
          now: NOW,
        },
      },
    ]);
  });

  it('홀딩하지 못한 이유를 실패 코드로: 한 사람 한 개는 홀딩 중인 매물 id를 같이 준다', async () => {
    state.holdOutcome = { ok: false, code: 'ALREADY_HOLDING', heldSlotId: 'slot-9' };
    expect(await hold()).toMatchObject({
      ok: false,
      error: { code: 'ALREADY_HOLDING', heldSlotId: 'slot-9' },
    });
    for (const code of ['SLOT_NOT_AVAILABLE', 'NEW_CUSTOMER_ONLY', 'TIME_TAKEN'] as const) {
      state.holdOutcome = { ok: false, code };
      expect(await hold(), code).toMatchObject({ ok: false, error: { code } });
    }
  });

  it('그 사이 같은 묶음에 예약이 생겨 DB가 막으면(slots_same_time_reserved) TIME_TAKEN, 다른 오류는 그대로 던진다', async () => {
    state.holdError = Object.assign(new Error('겹침'), {
      constraint_name: 'slots_same_time_reserved',
    });
    expect(await hold()).toMatchObject({
      ok: false,
      error: {
        code: 'TIME_TAKEN',
        message: '그 시간은 방금 찼어요. 다른 시각을 골라 주세요',
      },
    });
    state.holdError = new Error('연결 끊김');
    await expect(hold()).rejects.toThrow('연결 끊김');
  });

  it('입력 모양이 틀리면 홀딩하지 않고 SLOT_NOT_AVAILABLE, 로그인 실패는 그대로', async () => {
    expect(await hold('어제')).toMatchObject({ ok: false, error: { code: 'SLOT_NOT_AVAILABLE' } });
    expect(await hold(undefined, 'menu')).toMatchObject({
      ok: false,
      error: { code: 'SLOT_NOT_AVAILABLE' },
    });
    state.customer = fail('WRONG_MODE', '고객 계정으로 바꿔서 이용해 주세요');
    expect(await hold()).toMatchObject({ ok: false, error: { code: 'WRONG_MODE' } });
    expect(state.holdCalls).toEqual([]);
  });

  it('실패 흉내 스위치: ALREADY_HOLDING', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('DEV_FAKE_SLOT_WINDOWS_FAILURE', 'holdWindowSlot:ALREADY_HOLDING');
    expect(await hold()).toMatchObject({ ok: false, error: { code: 'ALREADY_HOLDING' } });
    expect(state.holdCalls).toEqual([]);
  });
});
