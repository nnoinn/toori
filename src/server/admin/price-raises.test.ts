// 정가 부풀리기 의심 목록의 [확인함](A-113) 서버 함수. 권한, 입력, 그 사이 더 올라온 매물, 처리 기록을 본다.
// DB는 가짜로 바꿔서 DB 없이 돈다. 의심 조회는 price-raises-store.db.test.ts가 본다.
// 기댓값의 근거: docs/stage3-spec.md A-113, 12/22 강규민 승인 계획([확인함]은 운영자 기록에 남고 메모는 선택)

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { fail, ok } from '@/lib/result';

import { PRICE_RAISE_ERRORS } from './price-raises-rules';

const ADMIN_ID = '5e6f7a8b-9c0d-4e1f-9a2b-3c4d5e6f7a8b';
const MENU_ID = '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d';
const DB = { db: 'fake' };
const SEEN_AT = '2026-12-20T05:00:00.123Z';

const state = vi.hoisted(() => ({
  admin: null as unknown,
  /** 지금 이 메뉴의 마지막 의심 매물 시각. null이면 의심 목록에 없다 */
  currentAt: null as string | null,
  /** 그 매물을 아직 확인하지 않았는지 */
  needsCheck: true,
  calls: [] as [string, unknown][],
}));

vi.mock('@/db', () => ({ getDb: () => DB }));
vi.mock('@/server/auth', () => ({ requireAdmin: async () => state.admin }));
vi.mock('./price-raises-store', () => ({
  selectPriceRaises: async (db: unknown, now: unknown, options: unknown) => {
    state.calls.push(['select', { db, options }]);
    const { currentAt, needsCheck } = state;
    return { rows: currentAt ? [{ at: new Date(currentAt), needsCheck }] : [] };
  },
}));
vi.mock('@/server/admin/action-store', () => ({
  recordAdminAction: async (db: unknown, row: unknown) => {
    state.calls.push(['action', { db, row }]);
  },
}));

const { markPriceRaiseChecked } = await import('./price-raises');

const callNames = () => state.calls.map(([name]) => name);

beforeEach(() => {
  state.admin = ok({ userId: ADMIN_ID });
  state.currentAt = SEEN_AT;
  state.needsCheck = true;
  state.calls = [];
});

describe('markPriceRaiseChecked: 정가 확인함 (A-113)', () => {
  it('운영자가 아니면 아무것도 읽거나 남기지 않고 권한 실패를 그대로 돌려준다', async () => {
    state.admin = fail('FORBIDDEN', '권한이 없어요');
    expect(await markPriceRaiseChecked({ menuId: MENU_ID, seenAt: SEEN_AT })).toEqual(
      fail('FORBIDDEN', '권한이 없어요'),
    );
    expect(state.calls).toEqual([]);
  });

  it('본 뒤로 바뀐 것이 없으면 그 메뉴로 처리 기록을 남기고, 메모는 앞뒤 공백을 빼고 비면 null이다', async () => {
    expect(
      await markPriceRaiseChecked({ menuId: MENU_ID, seenAt: SEEN_AT, memo: ' 재료값이 오름 ' }),
    ).toEqual(ok(null));
    expect(state.calls).toEqual([
      ['select', { db: DB, options: { limit: 1, menuId: MENU_ID } }],
      [
        'action',
        {
          db: DB,
          row: {
            adminId: ADMIN_ID,
            action: 'menu.price_raise_check',
            targetType: 'menu',
            targetId: MENU_ID,
            memo: '재료값이 오름',
          },
        },
      ],
    ]);

    state.calls = [];
    expect(await markPriceRaiseChecked({ menuId: MENU_ID, seenAt: SEEN_AT, memo: '  ' })).toEqual(
      ok(null),
    );
    expect(state.calls[1][1]).toMatchObject({ row: { memo: null } });
  });

  it('본 뒤에 의심 매물이 더 올라왔으면 CHANGED이고 남기지 않는다', async () => {
    state.currentAt = '2026-12-20T05:00:00.124Z';
    expect(await markPriceRaiseChecked({ menuId: MENU_ID, seenAt: SEEN_AT })).toEqual(
      fail('CHANGED', PRICE_RAISE_ERRORS.CHANGED),
    );
    expect(callNames()).toEqual(['select']);
  });

  it('이미 확인한 메뉴를 다시 누르면 ALREADY_CHECKED이고 기록을 한 줄 더 남기지 않는다', async () => {
    state.needsCheck = false;
    const input = { menuId: MENU_ID, seenAt: SEEN_AT };
    expect(await markPriceRaiseChecked(input)).toEqual(
      fail('ALREADY_CHECKED', PRICE_RAISE_ERRORS.ALREADY_CHECKED),
    );
    expect(callNames()).toEqual(['select']);
    // 그 사이 의심 매물이 또 올라왔으면 이미 확인했다는 안내가 아니라 새 매물을 보라고 한다
    state.currentAt = '2026-12-20T05:00:00.124Z';
    expect(await markPriceRaiseChecked(input)).toEqual(fail('CHANGED', PRICE_RAISE_ERRORS.CHANGED));
  });

  it('지금 의심 목록에 없거나 입력이 틀리면 NOT_FOUND이고 남기지 않는다', async () => {
    const notFound = fail('NOT_FOUND', PRICE_RAISE_ERRORS.NOT_FOUND);
    for (const input of [
      null,
      { menuId: 'nope', seenAt: SEEN_AT },
      { menuId: MENU_ID },
      { menuId: MENU_ID, seenAt: '어제' },
    ]) {
      expect(await markPriceRaiseChecked(input)).toEqual(notFound);
    }
    expect(state.calls).toEqual([]);

    state.currentAt = null;
    expect(await markPriceRaiseChecked({ menuId: MENU_ID, seenAt: SEEN_AT })).toEqual(notFound);
    expect(callNames()).toEqual(['select']);
  });

  it('메모가 1,000자를 넘으면 MEMO_TOO_LONG이고 남기지 않는다', async () => {
    const input = { menuId: MENU_ID, seenAt: SEEN_AT };
    expect(await markPriceRaiseChecked({ ...input, memo: '가'.repeat(1001) })).toEqual(
      fail('MEMO_TOO_LONG', '메모는 1,000자까지 쓸 수 있어요'),
    );
    expect(state.calls).toEqual([]);
    expect(await markPriceRaiseChecked({ ...input, memo: '가'.repeat(1000) })).toEqual(ok(null));
  });
});
