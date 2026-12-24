// 매장 설정 > 디자이너 서버 함수 (S-414, DESIGNER-01~03). 권한 점검표(docs/security-review.md)의 디자이너 줄.
// 원장님이 아니면 막고(숨기기·다시 보이게는 매니저까지), 사진은 그 샵 폴더 경로이고 동의 확인(동의 문구 9-3)이 있을 때만 저장한다.
// 저장하지 못하면 새로 올린 사진을 지우고(그 샵 폴더로 확인한 것만), 바꾸거나 뺀 예전 사진도 지운다.
// DB 저장은 designer-store.db.test.ts와 server/designers/hide-store.db.test.ts가 본다. 여기서는 DB·Storage·로그인을 가짜로 바꾼다

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { fail, ok } from '@/lib/result';

import {
  hideDesigner,
  importMenusToDesigner,
  moveUnassignedMenus,
  previewHideDesigner,
  reorderDesigners,
  saveDesigner,
  showDesigner,
} from './actions';

const SHOP = 'shop-a';
const DESIGNER_ID = '11111111-1111-4111-8111-111111111111';
const OWN_PHOTO = `${SHOP}/22222222-2222-4222-8222-222222222222.jpg`;
const NOW = new Date('2026-11-01T12:00:00+09:00');
const OTHER_PHOTO = 'shop-b/33333333-3333-4333-8333-333333333333.jpg';

const state = vi.hoisted(() => ({
  /** 원장님 확인(requireShopOwner) 결과 */
  auth: null as unknown,
  /** 원장님·매니저 확인(requireShopManager) 결과 */
  managerAuth: null as unknown,
  inserted: [] as unknown[],
  updated: [] as unknown[],
  ordered: [] as unknown[],
  removed: [] as string[][],
  insertError: null as unknown,
  updateResult: null as unknown,
  previewed: [] as unknown[],
  hidden: [] as unknown[],
  hideResult: null as unknown,
  /** 숨긴 디자이너에 연결돼 있던 계정의 연결 id */
  connectedMember: null as string | null,
  /** 매니저가 숨겨도 되는지(checkManagerCanHide) 결과와 부른 순서 */
  managerCanHide: null as unknown,
  managerChecks: [] as unknown[],
  ended: [] as unknown[],
  removedAlerts: [] as unknown[],
  shown: [] as unknown[],
  showError: null as unknown,
  /** 트랜잭션 안에서 불렸는지 */
  inTransaction: false,
  /** 더하기 흐름(가져오기·옮기기) 저장에 넘어간 값과 돌려줄 답 */
  imported: [] as unknown[],
  importResult: null as unknown,
  moved: [] as unknown[],
  moveResult: null as unknown,
}));

vi.mock('@/server/auth', () => ({
  requireShopOwner: async () => state.auth,
  requireShopManager: async () => state.managerAuth,
}));
vi.mock('../menu/menu-store', () => ({ selectShopCategory: async () => 'hair' }));
vi.mock('./add-flow-store', () => ({
  importMenusInDb: async (
    _tx: unknown,
    shopId: string,
    category: string,
    designerId: string,
    items: unknown,
  ) => {
    state.imported.push({
      shopId,
      category,
      designerId,
      items,
      inTransaction: state.inTransaction,
    });
    return state.importResult;
  },
  moveUnassignedMenusInDb: async (_tx: unknown, shopId: string, moves: unknown) => {
    state.moved.push({ shopId, moves, inTransaction: state.inTransaction });
    return state.moveResult;
  },
}));
vi.mock('next/cache', () => ({ refresh: () => {} }));
vi.mock('@/lib/request-time', () => ({ getRequestNow: async () => NOW }));
vi.mock('@/db', () => ({
  getDb: () => ({
    transaction: async (run: (tx: string) => Promise<unknown>) => {
      state.inTransaction = true;
      try {
        return await run('tx');
      } finally {
        state.inTransaction = false;
      }
    },
  }),
}));
vi.mock('@/server/storage', async () => {
  const { fail: failed, ok: done } = await import('@/lib/result');
  return {
    STORAGE_BUCKETS: { shopImages: 'shop-images' },
    // 진짜 함수처럼 그 샵 폴더 경로만 받는다
    assertShopImagePath: async (shopId: string, path: string) =>
      path.startsWith(`${shopId}/`)
        ? done(null)
        : failed('INVALID_PATH', '올린 파일을 다시 올려 주세요'),
  };
});
vi.mock('@/server/supabase/admin', () => ({
  createSupabaseAdminClient: () => ({
    storage: {
      from: () => ({
        remove: async (paths: string[]) => {
          state.removed.push(paths);
          return { error: null };
        },
      }),
    },
  }),
}));
vi.mock('@/server/designers/hide-store', () => ({
  previewHideInDb: async (_db: unknown, target: unknown, now: unknown) => {
    state.previewed.push({ target, now });
    return state.hideResult;
  },
  hideDesignerInDb: async (tx: unknown, hide: unknown) => {
    state.hidden.push({ tx, inTransaction: state.inTransaction, hide });
    return state.hideResult;
  },
  showDesignerInDb: async (tx: unknown, target: unknown) => {
    if (state.showError) throw state.showError;
    state.shown.push({ tx, inTransaction: state.inTransaction, target });
    const { ok: done } = await import('@/lib/result');
    return done(null);
  },
  showDesignerFailure: (error: unknown) => {
    if (error === 'NAME_UNIQUE') return { code: 'NAME_TAKEN', message: '같은 이름이 있어요' };
    throw error;
  },
}));
vi.mock('@/server/slots/same-time', () => ({
  lockShopRow: async (tx: unknown, shopId: string) => {
    state.managerChecks.push(['lock', tx, shopId]);
  },
}));
vi.mock('@/server/members/end-store', () => ({
  checkManagerCanHide: async (db: unknown, target: unknown) => {
    state.managerChecks.push([state.inTransaction ? 'check in tx' : 'check', target]);
    return state.managerCanHide;
  },
  endDesignerMemberInDb: async (tx: unknown, end: unknown) => {
    state.ended.push({ tx, inTransaction: state.inTransaction, end });
    return state.connectedMember;
  },
}));
vi.mock('@/server/notifications/alerts', () => ({
  notifyMemberRemoved: (_db: unknown, memberId: string) => state.removedAlerts.push(memberId),
}));
vi.mock('./designer-store', () => ({
  insertDesigner: async (_db: unknown, shopId: string, values: unknown, photoPath: unknown) => {
    if (state.insertError) throw state.insertError;
    state.inserted.push({ shopId, values, photoPath });
    return 'new-id';
  },
  updateDesigner: async (
    tx: unknown,
    shopId: string,
    designerId: string,
    values: unknown,
    photo: unknown,
    now: unknown,
  ) => {
    state.updated.push({
      tx,
      inTransaction: state.inTransaction,
      shopId,
      designerId,
      values,
      photo,
      now,
    });
    return state.updateResult;
  },
  saveDesignerOrder: async (tx: unknown, shopId: string, ids: unknown) => {
    state.ordered.push({ tx, inTransaction: state.inTransaction, shopId, ids });
    return true;
  },
  // 진짜 함수처럼 이름 겹침 오류만 NAME_TAKEN으로 바꾼다
  designerNameFailure: (error: unknown) => {
    if (error === 'NAME_UNIQUE')
      return { code: 'NAME_TAKEN', message: '이미 있는 디자이너 이름이에요' };
    throw error;
  },
}));

const input = { name: ' 민지 ', title: '실장', intro: '' };
const values = { name: '민지', title: '실장', intro: null };

beforeEach(() => {
  state.auth = ok({ userId: 'owner-user', ownerId: 'owner-a', shopId: SHOP });
  state.managerAuth = ok({
    userId: 'owner-user',
    ownerId: 'owner-a',
    shopId: SHOP,
    role: 'owner',
    designerId: null,
  });
  state.managerCanHide = ok(null);
  state.managerChecks = [];
  state.inserted = [];
  state.imported = [];
  state.importResult = { ok: true, ids: ['m1', 'm2'] };
  state.moved = [];
  state.moveResult = { ok: true, count: 1 };
  state.updated = [];
  state.ordered = [];
  state.removed = [];
  state.insertError = null;
  state.updateResult = ok({ replacedPhotoPath: null });
  state.previewed = [];
  state.hidden = [];
  state.hideResult = null;
  state.connectedMember = null;
  state.ended = [];
  state.removedAlerts = [];
  state.shown = [];
  state.showError = null;
});

describe('saveDesigner: 디자이너 더하기', () => {
  it('원장님이 아니면 막고, 저장하지도 사진을 지우지도 않는다', async () => {
    state.auth = fail('FORBIDDEN', '내 샵이 아니에요');
    const result = await saveDesigner(SHOP, null, input, {
      kind: 'set',
      path: OWN_PHOTO,
      consent: true,
    });
    expect(result).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    expect(state.inserted).toEqual([]);
    expect(state.removed).toEqual([]);
  });

  it('앞뒤 공백을 뺀 값과 그 샵 폴더 사진으로 저장하고, 더하기 흐름을 이어 가게 새 디자이너 id를 돌려준다', async () => {
    const result = await saveDesigner(SHOP, null, input, {
      kind: 'set',
      path: OWN_PHOTO,
      consent: true,
    });
    expect(result).toEqual({ ok: true, designerId: 'new-id' });
    expect(state.inserted).toEqual([{ shopId: SHOP, values, photoPath: OWN_PHOTO }]);
    expect(state.removed).toEqual([]);
  });

  it('사진 없이도 더한다', async () => {
    expect(await saveDesigner(SHOP, null, input, { kind: 'keep' })).toEqual({
      ok: true,
      designerId: 'new-id',
    });
    expect(state.inserted).toEqual([{ shopId: SHOP, values, photoPath: null }]);
  });

  it('동의 확인 없이 올린 사진은 저장하지 않고 Storage에서 지운다(동의 문구 9-3)', async () => {
    const result = await saveDesigner(SHOP, null, input, {
      kind: 'set',
      path: OWN_PHOTO,
      consent: false,
    });
    expect(result).toMatchObject({ ok: false, error: { code: 'PHOTO_CONSENT' } });
    expect(state.inserted).toEqual([]);
    expect(state.removed).toEqual([[OWN_PHOTO]]);
  });

  it('다른 샵 폴더 사진은 저장하지 않고, 남의 사진일 수 있어서 지우지도 않는다', async () => {
    const result = await saveDesigner(SHOP, null, input, {
      kind: 'set',
      path: OTHER_PHOTO,
      consent: true,
    });
    expect(result).toMatchObject({ ok: false, error: { code: 'INVALID_PATH' } });
    expect(state.inserted).toEqual([]);
    expect(state.removed).toEqual([]);
  });

  it('이름이 겹치면 이름 칸에 알려 주고, 올린 사진은 지운다', async () => {
    state.insertError = 'NAME_UNIQUE';
    const result = await saveDesigner(SHOP, null, input, {
      kind: 'set',
      path: OWN_PHOTO,
      consent: true,
    });
    expect(result).toMatchObject({
      ok: false,
      error: { code: 'NAME_TAKEN', fieldErrors: { name: '이미 있는 디자이너 이름이에요' } },
    });
    expect(state.removed).toEqual([[OWN_PHOTO]]);
  });

  it('입력이 틀리면 칸마다 알려 주고 저장하지 않는다. 다른 DB 오류는 그대로 던진다', async () => {
    const result = await saveDesigner(
      SHOP,
      null,
      { name: '', title: '', intro: '' },
      {
        kind: 'keep',
      },
    );
    expect(result).toMatchObject({
      ok: false,
      error: { code: 'INVALID_INPUT', fieldErrors: { name: '이름을 적어 주세요' } },
    });
    expect(state.inserted).toEqual([]);

    state.insertError = new Error('DB 끊김');
    await expect(saveDesigner(SHOP, null, input, { kind: 'keep' })).rejects.toThrow('DB 끊김');
  });

  it('사진 바꾸기 값이 이상하거나 새 디자이너에 사진 빼기를 보내면 막는다', async () => {
    for (const photo of [null, { kind: 'set', path: OWN_PHOTO }, { kind: 'remove' }]) {
      const result = await saveDesigner(SHOP, null, input, photo);
      expect(result).toMatchObject({ ok: false, error: { code: 'INVALID_INPUT' } });
    }
    expect(state.inserted).toEqual([]);
  });
});

describe('saveDesigner: 디자이너 고치기', () => {
  it('트랜잭션 안에서 고치고, 바꾸거나 뺀 예전 사진을 지운다', async () => {
    state.updateResult = ok({ replacedPhotoPath: `${SHOP}/old.jpg` });
    const photo = { kind: 'set', path: OWN_PHOTO, consent: true };
    expect(await saveDesigner(SHOP, DESIGNER_ID, input, photo)).toEqual({
      ok: true,
      designerId: DESIGNER_ID,
    });
    expect(state.updated).toEqual([
      {
        tx: 'tx',
        inTransaction: true,
        shopId: SHOP,
        designerId: DESIGNER_ID,
        values,
        photo,
        now: NOW,
      },
    ]);
    expect(state.removed).toEqual([[`${SHOP}/old.jpg`]]);
  });

  it('그사이 숨긴 디자이너라 고치지 못하면 이름 칸이 아니라 창에 알려 주고 새로 올린 사진은 지운다', async () => {
    state.updateResult = fail('DESIGNER_NOT_FOUND', '디자이너를 찾을 수 없어요');
    const result = await saveDesigner(SHOP, DESIGNER_ID, input, {
      kind: 'set',
      path: OWN_PHOTO,
      consent: true,
    });
    expect(result).toEqual({
      ok: false,
      error: { code: 'DESIGNER_NOT_FOUND', message: '디자이너를 찾을 수 없어요' },
    });
    expect(state.removed).toEqual([[OWN_PHOTO]]);
  });

  it('id 모양이 아니면 찾지 않고 막는다', async () => {
    const result = await saveDesigner(SHOP, 'not-a-uuid', input, { kind: 'keep' });
    expect(result).toMatchObject({ ok: false, error: { code: 'DESIGNER_NOT_FOUND' } });
    expect(state.updated).toEqual([]);
  });
});

describe('reorderDesigners', () => {
  it('원장님이 아니면 막고, id 목록이 아니면 저장하지 않는다', async () => {
    state.auth = fail('FORBIDDEN', '내 샵이 아니에요');
    expect(await reorderDesigners(SHOP, [DESIGNER_ID])).toMatchObject({ ok: false });
    state.auth = ok({ userId: 'owner-user', ownerId: 'owner-a', shopId: SHOP });
    expect(await reorderDesigners(SHOP, 'a,b')).toMatchObject({
      ok: false,
      error: { code: 'DESIGNER_ORDER_CHANGED' },
    });
    expect(state.ordered).toEqual([]);
  });

  it('트랜잭션 안에서 순서를 저장한다', async () => {
    expect(await reorderDesigners(SHOP, [DESIGNER_ID])).toEqual(ok(null));
    expect(state.ordered).toEqual([
      { tx: 'tx', inTransaction: true, shopId: SHOP, ids: [DESIGNER_ID] },
    ]);
  });
});

describe('hideDesigner·previewHideDesigner·showDesigner', () => {
  const counts = {
    menus: 1,
    closedSlots: 2,
    closedWindows: 0,
    trimmedWindows: 1,
    holdingSlots: 0,
    reserved: 3,
  };
  const target = { shopId: SHOP, designerId: DESIGNER_ID };

  it('원장님·매니저가 아니거나 id 모양이 아니면 세 함수 모두 DB를 부르지 않고 막는다', async () => {
    const callAll = (designerId: string) =>
      Promise.all([
        previewHideDesigner(SHOP, designerId),
        hideDesigner(SHOP, designerId, 'close'),
        showDesigner(SHOP, designerId),
      ]);
    for (const result of await callAll('not-a-uuid')) {
      expect(result).toMatchObject({ ok: false, error: { code: 'DESIGNER_NOT_FOUND' } });
    }
    for (const code of ['FORBIDDEN', 'MANAGER_ONLY']) {
      state.managerAuth = fail(code, '막힘');
      for (const result of await callAll(DESIGNER_ID)) {
        expect(result).toMatchObject({ ok: false, error: { code } });
      }
    }
    expect([state.previewed, state.hidden, state.shown]).toEqual([[], [], []]);
  });

  it('매니저가 숨기면 숨긴 사람으로 매니저가 남는다. 더하기·고치기·순서는 아직 원장님만이다', async () => {
    state.auth = fail('OWNER_ONLY', '원장님만 할 수 있어요');
    state.managerAuth = ok({ userId: 'manager-user', shopId: SHOP, role: 'manager' });
    state.hideResult = ok({ ...counts, photoPath: null });
    expect(await hideDesigner(SHOP, DESIGNER_ID, 'close')).toEqual(ok(counts));
    expect(state.hidden).toMatchObject([{ hide: { ...target, hiddenBy: 'manager-user' } }]);
    expect(await reorderDesigners(SHOP, [DESIGNER_ID])).toEqual(state.auth);
    expect(state.ordered).toEqual([]);
  });

  it('매니저가 계정이 연결된 디자이너를 고르면 미리보기부터 OWNER_ONLY로 막고 아무것도 바꾸지 않는다. 샵을 잠근 뒤 확인하고 원장님은 확인하지 않는다', async () => {
    state.hideResult = ok({ ...counts, photoPath: OWN_PHOTO });
    state.managerCanHide = fail('OWNER_ONLY', '원장님만 할 수 있어요');
    // 원장님은 연결된 계정이 있어도 숨긴다(연결도 끝난다)
    expect(await hideDesigner(SHOP, DESIGNER_ID, 'close')).toEqual(ok(counts));
    expect(await previewHideDesigner(SHOP, DESIGNER_ID)).toMatchObject({ ok: true });
    expect(state.managerChecks).toEqual([]);
    Object.assign(state, { previewed: [], hidden: [], ended: [], removed: [] });

    state.managerAuth = ok({
      userId: 'manager-user',
      ownerId: 'manager-a',
      shopId: SHOP,
      role: 'manager',
    });
    expect(await previewHideDesigner(SHOP, DESIGNER_ID)).toEqual(state.managerCanHide);
    expect(await hideDesigner(SHOP, DESIGNER_ID, 'close')).toEqual(state.managerCanHide);
    expect(state.managerChecks).toEqual([
      ['check', target],
      ['lock', 'tx', SHOP],
      ['check in tx', target],
    ]);
    expect([state.previewed, state.hidden, state.ended, state.removed]).toEqual([[], [], [], []]);
    expect(state.removedAlerts).toEqual([]);
  });

  it('판매 전 매물을 어떻게 할지(close·keep)가 없으면 숨기지 않는다', async () => {
    for (const listings of [undefined, 'all']) {
      expect(await hideDesigner(SHOP, DESIGNER_ID, listings)).toMatchObject({
        ok: false,
        error: { code: 'INVALID_INPUT' },
      });
    }
    expect(state.hidden).toEqual([]);
  });

  it('트랜잭션 안에서 숨기고 사진 파일을 지운 뒤, 사진 경로를 뺀 수만 돌려준다', async () => {
    state.hideResult = ok({ ...counts, photoPath: OWN_PHOTO });
    expect(await hideDesigner(SHOP, DESIGNER_ID, 'keep')).toEqual(ok(counts));
    expect(state.hidden).toEqual([
      {
        tx: 'tx',
        inTransaction: true,
        hide: { ...target, listings: 'keep', hiddenBy: 'owner-user', now: NOW },
      },
    ]);
    expect(state.removed).toEqual([[OWN_PHOTO]]);
  });

  it('사진이 없거나 숨기지 못했으면 Storage를 부르지 않는다', async () => {
    state.hideResult = ok({ ...counts, photoPath: null });
    expect(await hideDesigner(SHOP, DESIGNER_ID, 'close')).toEqual(ok(counts));
    state.hideResult = fail('DESIGNER_NOT_FOUND', '디자이너를 찾을 수 없어요');
    expect(await hideDesigner(SHOP, DESIGNER_ID, 'close')).toEqual(state.hideResult);
    expect(state.removed).toEqual([]);
  });

  it('연결된 계정이 있으면 같은 트랜잭션에서 연결을 끝내고 그 사람에게 알린다. 숨기지 못했으면 연결도 그대로다', async () => {
    state.hideResult = ok({ ...counts, photoPath: null });
    expect(await hideDesigner(SHOP, DESIGNER_ID, 'close')).toEqual(ok(counts));
    expect(state.ended).toEqual([
      { tx: 'tx', inTransaction: true, end: { ...target, endedBy: 'owner-a', now: NOW } },
    ]);
    expect(state.removedAlerts).toEqual([]);

    state.connectedMember = 'member-1';
    expect(await hideDesigner(SHOP, DESIGNER_ID, 'close')).toEqual(ok(counts));
    expect(state.removedAlerts).toEqual(['member-1']);

    state.ended = [];
    state.hideResult = fail('DESIGNER_NOT_FOUND', '디자이너를 찾을 수 없어요');
    expect(await hideDesigner(SHOP, DESIGNER_ID, 'close')).toEqual(state.hideResult);
    expect(state.ended).toEqual([]);
    expect(state.removedAlerts).toEqual(['member-1']);
  });

  it('미리보기는 지금 시각으로 세고, 다시 보이게는 트랜잭션 안에서 하고 이름이 겹치면 NAME_TAKEN이다', async () => {
    state.hideResult = ok(counts);
    expect(await previewHideDesigner(SHOP, DESIGNER_ID)).toEqual(ok(counts));
    expect(state.previewed).toEqual([{ target, now: NOW }]);

    expect(await showDesigner(SHOP, DESIGNER_ID)).toEqual(ok(null));
    expect(state.shown).toEqual([{ tx: 'tx', inTransaction: true, target }]);
    state.showError = 'NAME_UNIQUE';
    expect(await showDesigner(SHOP, DESIGNER_ID)).toMatchObject({
      ok: false,
      error: { code: 'NAME_TAKEN' },
    });
  });
});

describe('디자이너 더하기 흐름: 메뉴 가져오기·정하지 않음 메뉴 옮기기 (S-414)', () => {
  const MENU_A = '44444444-4444-4444-8444-444444444444';
  const MENU_B = '55555555-5555-4555-8555-555555555555';
  const items = [
    { menuId: MENU_A, listPrice: '30,000', durationMinutes: 60 },
    { menuId: MENU_B, listPrice: '50,000', durationMinutes: 90 },
  ];

  it('원장님·매니저가 아니면(디자이너 계정·다른 샵) 가져오거나 옮기지 않는다', async () => {
    state.managerAuth = fail('MANAGER_ONLY', '원장님이나 매니저만 할 수 있어요');
    expect(await importMenusToDesigner(SHOP, DESIGNER_ID, items)).toMatchObject({
      ok: false,
      error: { code: 'MANAGER_ONLY' },
    });
    expect(
      await moveUnassignedMenus(SHOP, [{ menuId: MENU_A, designerId: DESIGNER_ID }]),
    ).toMatchObject({ ok: false, error: { code: 'MANAGER_ONLY' } });
    expect(state.imported).toEqual([]);
    expect(state.moved).toEqual([]);
  });

  it('고른 메뉴를 트랜잭션 안에서 이 디자이너의 새 메뉴로 가져오고 개수를 돌려준다', async () => {
    expect(await importMenusToDesigner(SHOP, DESIGNER_ID, items)).toEqual(ok({ count: 2 }));
    expect(state.imported).toEqual([
      { shopId: SHOP, category: 'hair', designerId: DESIGNER_ID, items, inTransaction: true },
    ]);
  });

  it('고른 메뉴가 없거나 같은 메뉴가 두 번이거나 id 모양이 아니면 저장하지 않는다', async () => {
    for (const bad of [
      [],
      [items[0], items[0]],
      [{ ...items[0], menuId: 'menu-a' }],
      'not-a-list',
    ]) {
      expect(await importMenusToDesigner(SHOP, DESIGNER_ID, bad)).toMatchObject({
        ok: false,
        error: { code: 'INVALID_INPUT' },
      });
    }
    expect(await importMenusToDesigner(SHOP, 'designer-a', items)).toMatchObject({
      ok: false,
      error: { code: 'DESIGNER_NOT_FOUND' },
    });
    expect(state.imported).toEqual([]);
  });

  it('고친 정가·소요 시간이 틀린 줄은 줄 오류로, 그사이 바뀐 메뉴·디자이너는 그 사유로 답한다', async () => {
    const rows = [null, { listPrice: '정가는 100원 이상이에요' }];
    state.importResult = { ok: false, code: 'INVALID_INPUT', rows };
    expect(await importMenusToDesigner(SHOP, DESIGNER_ID, items)).toMatchObject({
      ok: false,
      error: { code: 'INVALID_INPUT', rows },
    });
    state.importResult = { ok: false, code: 'MENU_CHANGED' };
    expect(await importMenusToDesigner(SHOP, DESIGNER_ID, items)).toMatchObject({
      ok: false,
      error: { code: 'MENU_CHANGED' },
    });
    state.importResult = { ok: false, code: 'DESIGNER_NOT_FOUND' };
    expect(await importMenusToDesigner(SHOP, DESIGNER_ID, items)).toMatchObject({
      ok: false,
      error: { code: 'DESIGNER_NOT_FOUND' },
    });
  });

  it('정하지 않음 메뉴를 트랜잭션 안에서 옮기고, 입력이 틀리면 옮기지 않는다', async () => {
    const moves = [{ menuId: MENU_A, designerId: DESIGNER_ID }];
    expect(await moveUnassignedMenus(SHOP, moves)).toEqual(ok({ count: 1 }));
    expect(state.moved).toEqual([{ shopId: SHOP, moves, inTransaction: true }]);

    state.moved = [];
    for (const bad of [[], [moves[0], moves[0]], [{ menuId: MENU_A, designerId: 'x' }]]) {
      expect(await moveUnassignedMenus(SHOP, bad)).toMatchObject({
        ok: false,
        error: { code: 'INVALID_INPUT' },
      });
    }
    expect(state.moved).toEqual([]);

    state.moveResult = { ok: false, code: 'MENU_CHANGED' };
    expect(await moveUnassignedMenus(SHOP, moves)).toMatchObject({
      ok: false,
      error: { code: 'MENU_CHANGED' },
    });
  });
});
