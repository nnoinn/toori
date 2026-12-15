// 활동이 줄어든 샵(A-112)의 [알림 보내기]·[연락함] 서버 함수. 권한, 샵·원장님 확인, 보내는 알림, 처리 기록을 본다.
// DB는 가짜로 바꿔서 DB 없이 돈다. 샵 읽기는 inactive-shops-store.db.test.ts, 받을 사람 고르기는 target-notify/store.db.test.ts가 본다.
// 기댓값의 근거: docs/stage3-spec.md A-112, 12/14 계획(A-109와 같은 길로 원장님 한 명에게 정보성, 메모 선택)

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { fail, ok } from '@/lib/result';

import { INACTIVE_SHOP_ERRORS } from './inactive-shops-errors';
import { inactiveShopNoticeInput } from './inactive-shops-rules';

const ADMIN_ID = '5e6f7a8b-9c0d-4e1f-9a2b-3c4d5e6f7a8b';
const SHOP_ID = '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d';
const OWNER_ID = '3c4d5e6f-7a8b-4c9d-8e0f-1a2b3c4d5e6f';
const OWNER_USER_ID = '2b3c4d5e-6f7a-4b8c-9d0e-1f2a3b4c5d6e';
const DB = { db: 'fake' };

const state = vi.hoisted(() => ({
  admin: null as unknown,
  shop: null as { ownerId: string } | null,
  userIds: [] as string[],
  pushCount: 0,
  calls: [] as [string, unknown][],
}));

vi.mock('@/db', () => ({ getDb: () => DB }));
vi.mock('@/server/auth', () => ({ requireAdmin: async () => state.admin }));
vi.mock('./inactive-shops-store', () => ({
  readApprovedShopOwner: async (db: unknown, shopId: string) => {
    state.calls.push(['shop', { db, shopId }]);
    return state.shop;
  },
}));
vi.mock('@/server/target-notify/store', () => ({
  selectTargetRecipients: async (db: unknown, filter: unknown, limit: number) => {
    state.calls.push(['select', { db, filter, limit }]);
    return state.userIds.slice(0, limit);
  },
}));
vi.mock('@/server/target-notify/deliver', () => ({
  deliverTargetNotification: async (db: unknown, input: unknown) => {
    state.calls.push(['deliver', { db, input }]);
    return { sendId: 'send-1', count: 1, pushCount: state.pushCount };
  },
}));
vi.mock('@/server/admin/action-store', () => ({
  recordAdminAction: async (db: unknown, row: unknown) => {
    state.calls.push(['action', { db, row }]);
  },
}));

const { markShopContacted, sendInactiveShopNotice } = await import('./inactive-shops');

beforeEach(() => {
  state.admin = ok({ userId: ADMIN_ID });
  state.shop = { ownerId: OWNER_ID };
  state.userIds = [OWNER_USER_ID];
  state.pushCount = 0;
  state.calls = [];
});

function callNames() {
  return state.calls.map(([name]) => name);
}

describe('sendInactiveShopNotice: 활동이 줄어든 샵에 알림 보내기 (A-112)', () => {
  it('운영자가 아니면 아무것도 읽지 않고 권한 실패를 그대로 돌려준다', async () => {
    state.admin = fail('FORBIDDEN', '권한이 없어요');
    expect(await sendInactiveShopNotice({ shopId: SHOP_ID })).toEqual(
      fail('FORBIDDEN', '권한이 없어요'),
    );
    expect(state.calls).toEqual([]);
  });

  it('샵 id가 uuid가 아니거나 승인된 샵이 아니면 SHOP_NOT_FOUND이고 보내지 않는다', async () => {
    const notFound = fail('SHOP_NOT_FOUND', INACTIVE_SHOP_ERRORS.SHOP_NOT_FOUND);
    expect(await sendInactiveShopNotice({ shopId: 'nope' })).toEqual(notFound);
    expect(await sendInactiveShopNotice(null)).toEqual(notFound);
    expect(state.calls).toEqual([]);

    state.shop = null;
    expect(await sendInactiveShopNotice({ shopId: SHOP_ID })).toEqual(notFound);
    expect(callNames()).toEqual(['shop']);
  });

  it('원장님 계정이 없으면(탈퇴) OWNER_NOT_FOUND이고 보내지 않는다', async () => {
    state.userIds = [];
    expect(await sendInactiveShopNotice({ shopId: SHOP_ID })).toEqual(
      fail('OWNER_NOT_FOUND', INACTIVE_SHOP_ERRORS.OWNER_NOT_FOUND),
    );
    expect(callNames()).toEqual(['shop', 'select']);
  });

  it('그 샵 원장님 한 명을 골라 대상 알림과 같은 길로 보내고, 푸시까지 갔는지 돌려준다', async () => {
    state.pushCount = 1;
    expect(await sendInactiveShopNotice({ shopId: SHOP_ID })).toEqual(ok({ pushed: true }));
    const notice = inactiveShopNoticeInput(OWNER_ID);
    expect(state.calls).toEqual([
      ['shop', { db: DB, shopId: SHOP_ID }],
      ['select', { db: DB, filter: notice, limit: 1 }],
      ['deliver', { db: DB, input: { adminId: ADMIN_ID, notice, userIds: [OWNER_USER_ID] } }],
    ]);

    state.pushCount = 0;
    expect(await sendInactiveShopNotice({ shopId: SHOP_ID })).toEqual(ok({ pushed: false }));
  });
});

describe('markShopContacted: [연락함] 남기기 (A-112)', () => {
  it('운영자가 아니면 아무것도 남기지 않는다', async () => {
    state.admin = fail('FORBIDDEN', '권한이 없어요');
    expect(await markShopContacted({ shopId: SHOP_ID, memo: '전화' })).toEqual(
      fail('FORBIDDEN', '권한이 없어요'),
    );
    expect(state.calls).toEqual([]);
  });

  it('샵 id가 틀리거나 승인된 샵이 아니면 SHOP_NOT_FOUND, 메모가 너무 길면 MEMO_TOO_LONG이고 남기지 않는다', async () => {
    expect(await markShopContacted({ shopId: 'nope' })).toEqual(
      fail('SHOP_NOT_FOUND', INACTIVE_SHOP_ERRORS.SHOP_NOT_FOUND),
    );
    expect(await markShopContacted({ shopId: SHOP_ID, memo: '가'.repeat(1001) })).toEqual(
      fail('MEMO_TOO_LONG', INACTIVE_SHOP_ERRORS.MEMO_TOO_LONG),
    );
    state.shop = null;
    expect(await markShopContacted({ shopId: SHOP_ID })).toEqual(
      fail('SHOP_NOT_FOUND', INACTIVE_SHOP_ERRORS.SHOP_NOT_FOUND),
    );
    expect(callNames()).toEqual(['shop']);
  });

  it('운영자 처리 기록에 shop.contacted로 그 샵과 메모(앞뒤 공백 뺌, 없으면 null)를 남긴다', async () => {
    expect(await markShopContacted({ shopId: SHOP_ID, memo: '  전화로 안내  ' })).toEqual(ok(null));
    expect(await markShopContacted({ shopId: SHOP_ID })).toEqual(ok(null));
    expect(state.calls.filter(([name]) => name === 'action')).toEqual([
      [
        'action',
        {
          db: DB,
          row: {
            adminId: ADMIN_ID,
            action: 'shop.contacted',
            targetType: 'shop',
            targetId: SHOP_ID,
            memo: '전화로 안내',
          },
        },
      ],
      [
        'action',
        {
          db: DB,
          row: {
            adminId: ADMIN_ID,
            action: 'shop.contacted',
            targetType: 'shop',
            targetId: SHOP_ID,
            memo: null,
          },
        },
      ],
    ]);
  });
});
