// 활동이 줄어든 샵(A-112)의 [알림 보내기]·[선택한 샵에 알림 보내기]·[연락함] 서버 함수. 권한, 샵·원장님 확인, 보내는 알림, 처리 기록을 본다.
// DB는 가짜로 바꿔서 DB 없이 돈다. 샵 읽기는 inactive-shops-store.db.test.ts, 받을 사람 고르기는 target-notify/store.db.test.ts가 본다.
// 기댓값의 근거: docs/stage3-spec.md A-112, 12/14 계획(A-109와 같은 길로 원장님 한 명에게 정보성, 메모 선택),
// 12/15 nnoinn(체크 칸으로 고른 샵에 한꺼번에, 샵마다 기록, 알림은 양식을 고르거나 직접 쓴다)

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { fail, ok } from '@/lib/result';

import { INACTIVE_SHOP_ERRORS } from './inactive-shops-errors';
import { inactiveShopNoticeInput } from './inactive-shops-rules';

const ADMIN_ID = '5e6f7a8b-9c0d-4e1f-9a2b-3c4d5e6f7a8b';
const SHOP_ID = '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d';
const OWNER_ID = '3c4d5e6f-7a8b-4c9d-8e0f-1a2b3c4d5e6f';
const OWNER_USER_ID = '2b3c4d5e-6f7a-4b8c-9d0e-1f2a3b4c5d6e';
const DB = { db: 'fake' };
const SEND_ID = '7a8b9c0d-1e2f-4a3b-8c4d-5e6f7a8b9c0d';
/** 화면이 넘기는 알림 고르기: 첫 양식(빈 시간 올리기) */
const NOTICE = { template: 'post_slots' };
/** 그 양식으로 보내는 문구(stage3-spec A-112 🟡 문구) */
const POST_SLOTS = {
  title: '이번 주 빈 시간을 올려 보세요',
  body: '빈 시간을 할인 매물로 올리면 근처 손님에게 바로 보여요.',
  url: '/owner/slots/new',
};

const state = vi.hoisted(() => ({
  admin: null as unknown,
  shop: null as { ownerId: string } | null,
  userIds: [] as string[],
  pushCount: 0,
  calls: [] as [string, unknown][],
  // 한꺼번에 보내기 시험용: 샵마다 원장님(없으면 승인된 샵이 아님), 원장님마다 받을 계정, 저장이 실패하는 원장님, 푸시까지 가는 원장님
  shops: null as Record<string, { ownerId: string } | null> | null,
  userByOwner: null as Record<string, string[]> | null,
  failOwners: [] as string[],
  pushOwners: [] as string[],
  // 같은 번호로 이미 받은 원장님
  sentOwners: [] as string[],
}));

vi.mock('@/db', () => ({ getDb: () => DB }));
vi.mock('@/server/auth', () => ({ requireAdmin: async () => state.admin }));
vi.mock('./inactive-shops-store', () => ({
  readApprovedShopOwner: async (db: unknown, shopId: string) => {
    state.calls.push(['shop', { db, shopId }]);
    return state.shops ? (state.shops[shopId] ?? null) : state.shop;
  },
}));
vi.mock('@/server/target-notify/store', () => ({
  selectTargetRecipients: async (db: unknown, filter: unknown, limit: number) => {
    state.calls.push(['select', { db, filter, limit }]);
    const ownerId = (filter as { accountIds: string[] }).accountIds[0];
    return (state.userByOwner ? (state.userByOwner[ownerId] ?? []) : state.userIds).slice(0, limit);
  },
}));
vi.mock('@/server/target-notify/deliver', () => ({
  deliverTargetNotification: async (db: unknown, input: unknown) => {
    state.calls.push(['deliver', { db, input }]);
    const ownerId = (input as { notice: { accountIds: string[] } }).notice.accountIds[0];
    if (state.failOwners.includes(ownerId)) throw new Error('저장 실패');
    if (state.sentOwners.includes(ownerId)) return null;
    const pushCount = state.pushOwners.includes(ownerId) ? 1 : state.pushCount;
    return { sendId: 'send-1', count: 1, pushCount };
  },
}));
vi.mock('@/server/admin/action-store', () => ({
  recordAdminAction: async (db: unknown, row: unknown) => {
    state.calls.push(['action', { db, row }]);
  },
}));

const { markShopContacted, sendInactiveShopNotice, sendInactiveShopNotices } =
  await import('./inactive-shops');

beforeEach(() => {
  state.admin = ok({ userId: ADMIN_ID });
  state.shop = { ownerId: OWNER_ID };
  state.userIds = [OWNER_USER_ID];
  state.pushCount = 0;
  state.calls = [];
  state.shops = null;
  state.userByOwner = null;
  state.failOwners = [];
  state.pushOwners = [];
  state.sentOwners = [];
});

function callNames() {
  return state.calls.map(([name]) => name);
}

describe('sendInactiveShopNotice: 활동이 줄어든 샵에 알림 보내기 (A-112)', () => {
  it('운영자가 아니면 아무것도 읽지 않고 권한 실패를 그대로 돌려준다', async () => {
    state.admin = fail('FORBIDDEN', '권한이 없어요');
    expect(
      await sendInactiveShopNotice({ shopId: SHOP_ID, notice: NOTICE, sendId: SEND_ID }),
    ).toEqual(fail('FORBIDDEN', '권한이 없어요'));
    expect(state.calls).toEqual([]);
  });

  it('샵 id가 uuid가 아니거나 승인된 샵이 아니면 SHOP_NOT_FOUND이고 보내지 않는다', async () => {
    const notFound = fail('SHOP_NOT_FOUND', INACTIVE_SHOP_ERRORS.SHOP_NOT_FOUND);
    expect(
      await sendInactiveShopNotice({ shopId: 'nope', notice: NOTICE, sendId: SEND_ID }),
    ).toEqual(notFound);
    expect(await sendInactiveShopNotice(null)).toEqual(notFound);
    expect(state.calls).toEqual([]);

    state.shop = null;
    expect(
      await sendInactiveShopNotice({ shopId: SHOP_ID, notice: NOTICE, sendId: SEND_ID }),
    ).toEqual(notFound);
    expect(callNames()).toEqual(['shop']);
  });

  it('원장님 계정이 없으면(탈퇴) OWNER_NOT_FOUND이고 보내지 않는다', async () => {
    state.userIds = [];
    expect(
      await sendInactiveShopNotice({ shopId: SHOP_ID, notice: NOTICE, sendId: SEND_ID }),
    ).toEqual(fail('OWNER_NOT_FOUND', INACTIVE_SHOP_ERRORS.OWNER_NOT_FOUND));
    expect(callNames()).toEqual(['shop', 'select']);
  });

  it('그 샵 원장님 한 명을 골라 대상 알림과 같은 길로 보내고, 푸시까지 갔는지 돌려준다', async () => {
    state.pushCount = 1;
    expect(
      await sendInactiveShopNotice({ shopId: SHOP_ID, notice: NOTICE, sendId: SEND_ID }),
    ).toEqual(ok({ pushed: true }));
    const notice = inactiveShopNoticeInput(OWNER_ID, POST_SLOTS);
    expect(state.calls).toEqual([
      ['shop', { db: DB, shopId: SHOP_ID }],
      ['select', { db: DB, filter: notice, limit: 1 }],
      [
        'deliver',
        { db: DB, input: { adminId: ADMIN_ID, notice, userIds: [OWNER_USER_ID], sendId: SEND_ID } },
      ],
    ]);

    state.pushCount = 0;
    expect(
      await sendInactiveShopNotice({ shopId: SHOP_ID, notice: NOTICE, sendId: SEND_ID }),
    ).toEqual(ok({ pushed: false }));
  });

  it('양식을 고르면 그 양식 문구로 보내고, 화면이 같이 보낸 제목·본문은 쓰지 않는다', async () => {
    const result = await sendInactiveShopNotice({
      shopId: SHOP_ID,
      notice: { template: 'help', title: '다른 제목', body: '다른 본문', url: '/admin' },
      sendId: SEND_ID,
    });
    expect(result).toEqual(ok({ pushed: false }));
    expect(state.calls.at(-1)).toEqual([
      'deliver',
      {
        db: DB,
        input: {
          adminId: ADMIN_ID,
          notice: inactiveShopNoticeInput(OWNER_ID, {
            title: '매물 올리기가 어려우신가요?',
            body: '궁금한 점을 문의로 남겨 주시면 투리가 도와드릴게요.',
            url: '/owner/inquiries/new',
          }),
          userIds: [OWNER_USER_ID],
          sendId: SEND_ID,
        },
      },
    ]);
  });

  it('직접 쓰기면 쓴 제목·본문(앞뒤 공백 뺌)과 고른 화면으로 보내고, 화면을 비우면 알림함이 열린다', async () => {
    const custom = {
      template: 'custom',
      title: '  12월 안내  ',
      body: ' 연말 빈 시간을 미리 올려 보세요 ',
    };
    await sendInactiveShopNotice({
      shopId: SHOP_ID,
      notice: { ...custom, url: '/owner/settings/menu' },
      sendId: SEND_ID,
    });
    await sendInactiveShopNotice({
      shopId: SHOP_ID,
      notice: { ...custom, url: '' },
      sendId: SEND_ID,
    });
    const sent = state.calls
      .filter(([name]) => name === 'deliver')
      .map(([, call]) => (call as { input: { notice: unknown } }).input.notice);
    const text = { title: '12월 안내', body: '연말 빈 시간을 미리 올려 보세요' };
    expect(sent).toEqual([
      inactiveShopNoticeInput(OWNER_ID, { ...text, url: '/owner/settings/menu' }),
      inactiveShopNoticeInput(OWNER_ID, { ...text, url: null }),
    ]);
  });

  it('보내기 번호가 없거나 틀리면 SEND_ID_INVALID, 같은 번호로 이미 보냈으면 ALREADY_SENT', async () => {
    for (const sendId of [undefined, 'send-1']) {
      expect(await sendInactiveShopNotice({ shopId: SHOP_ID, notice: NOTICE, sendId })).toEqual(
        fail('SEND_ID_INVALID', INACTIVE_SHOP_ERRORS.SEND_ID_INVALID),
      );
    }
    expect(state.calls).toEqual([]);
    state.sentOwners = [OWNER_ID];
    expect(
      await sendInactiveShopNotice({ shopId: SHOP_ID, notice: NOTICE, sendId: SEND_ID }),
    ).toEqual(fail('ALREADY_SENT', INACTIVE_SHOP_ERRORS.ALREADY_SENT));
  });

  it('알림 고르기가 틀리면(양식 없음, 직접 쓰기 제목·본문 없음·너무 김, 정해 두지 않은 화면) 그 이유로 실패하고 보내지 않는다', async () => {
    const cases: [unknown, keyof typeof INACTIVE_SHOP_ERRORS][] = [
      [undefined, 'NOTICE_INVALID'],
      [{ template: 'ad' }, 'NOTICE_INVALID'],
      [{ template: 'custom', title: ' ', body: '본문' }, 'TITLE_REQUIRED'],
      [{ template: 'custom', title: '가'.repeat(41), body: '본문' }, 'TITLE_TOO_LONG'],
      [{ template: 'custom', title: '제목', body: '' }, 'BODY_REQUIRED'],
      [{ template: 'custom', title: '제목', body: '가'.repeat(201) }, 'BODY_TOO_LONG'],
      [{ template: 'custom', title: '제목', body: '본문', url: '/admin' }, 'LINK_INVALID'],
      [
        { template: 'custom', title: '제목', body: '본문', url: 'https://example.com' },
        'LINK_INVALID',
      ],
    ];
    for (const [notice, code] of cases) {
      expect(await sendInactiveShopNotice({ shopId: SHOP_ID, notice, sendId: SEND_ID })).toEqual(
        fail(code, INACTIVE_SHOP_ERRORS[code]),
      );
    }
    expect(callNames()).toEqual([]);
  });
});

describe('sendInactiveShopNotices: 고른 샵에 한꺼번에 알림 보내기 (A-112, 12/15)', () => {
  const SHOP_B = '6f7a8b9c-0d1e-4f2a-8b3c-4d5e6f7a8b9c';
  const SHOP_C = '7a8b9c0d-1e2f-4a3b-9c4d-5e6f7a8b9c0d';
  const SHOP_D = '8b9c0d1e-2f3a-4b4c-8d5e-6f7a8b9c0d1e';
  const OWNER_B = '9c0d1e2f-3a4b-4c5d-9e6f-7a8b9c0d1e2f';
  const OWNER_C = '0d1e2f3a-4b5c-4d6e-8f7a-8b9c0d1e2f3a';
  const invalid = fail('INVALID_SHOPS', INACTIVE_SHOP_ERRORS.INVALID_SHOPS);

  function delivered() {
    return state.calls
      .filter(([name]) => name === 'deliver')
      .map(
        ([, call]) =>
          (call as { input: { notice: { accountIds: string[] } } }).input.notice.accountIds[0],
      );
  }

  it('운영자가 아니면 아무것도 읽지 않고 권한 실패를 그대로 돌려준다', async () => {
    state.admin = fail('FORBIDDEN', '권한이 없어요');
    expect(
      await sendInactiveShopNotices({ shopIds: [SHOP_ID], notice: NOTICE, sendId: SEND_ID }),
    ).toEqual(fail('FORBIDDEN', '권한이 없어요'));
    expect(state.calls).toEqual([]);
  });

  it('고른 샵이 없거나, 샵 id가 아니거나, 200곳을 넘으면 INVALID_SHOPS이고 아무것도 보내지 않는다', async () => {
    expect(await sendInactiveShopNotices({ shopIds: [], notice: NOTICE, sendId: SEND_ID })).toEqual(
      invalid,
    );
    expect(
      await sendInactiveShopNotices({
        shopIds: [SHOP_ID, 'nope'],
        notice: NOTICE,
        sendId: SEND_ID,
      }),
    ).toEqual(invalid);
    expect(
      await sendInactiveShopNotices({ shopIds: SHOP_ID, notice: NOTICE, sendId: SEND_ID }),
    ).toEqual(invalid);
    expect(await sendInactiveShopNotices(null)).toEqual(invalid);
    const many = Array.from({ length: 201 }, () => SHOP_ID);
    expect(
      await sendInactiveShopNotices({ shopIds: many, notice: NOTICE, sendId: SEND_ID }),
    ).toEqual(invalid);
    expect(state.calls).toEqual([]);
    // 200곳까지는 받는다(같은 샵은 한 번만 보낸다)
    expect(
      await sendInactiveShopNotices({
        shopIds: many.slice(0, 200),
        notice: NOTICE,
        sendId: SEND_ID,
      }),
    ).toEqual(ok({ sent: 1, failed: 0, already: 0, pushed: 0 }));
  });

  it('고른 샵마다 그 샵 원장님 한 명에게 [알림 보내기]와 같은 알림을 한 번씩 보낸다(같은 샵을 두 번 골라도 한 번)', async () => {
    state.shops = { [SHOP_ID]: { ownerId: OWNER_ID }, [SHOP_B]: { ownerId: OWNER_B } };
    state.userByOwner = { [OWNER_ID]: [OWNER_USER_ID], [OWNER_B]: ['user-b'] };
    state.pushOwners = [OWNER_B];
    expect(
      await sendInactiveShopNotices({
        shopIds: [SHOP_ID, SHOP_B, SHOP_ID],
        notice: NOTICE,
        sendId: SEND_ID,
      }),
    ).toEqual(ok({ sent: 2, failed: 0, already: 0, pushed: 1 }));
    expect(state.calls.filter(([name]) => name === 'deliver')).toEqual([
      [
        'deliver',
        {
          db: DB,
          input: {
            adminId: ADMIN_ID,
            notice: inactiveShopNoticeInput(OWNER_ID, POST_SLOTS),
            userIds: [OWNER_USER_ID],
            sendId: SEND_ID,
          },
        },
      ],
      [
        'deliver',
        {
          db: DB,
          input: {
            adminId: ADMIN_ID,
            notice: inactiveShopNoticeInput(OWNER_B, POST_SLOTS),
            userIds: ['user-b'],
            sendId: SEND_ID,
          },
        },
      ],
    ]);
  });

  it('결과를 못 받고 같은 번호로 다시 보내면 이미 받은 샵은 already로 세고 나머지에만 보낸다', async () => {
    state.shops = { [SHOP_ID]: { ownerId: OWNER_ID }, [SHOP_B]: { ownerId: OWNER_B } };
    state.userByOwner = { [OWNER_ID]: [OWNER_USER_ID], [OWNER_B]: ['user-b'] };
    state.sentOwners = [OWNER_ID];
    const input = { shopIds: [SHOP_ID, SHOP_B], notice: NOTICE };
    expect(await sendInactiveShopNotices({ ...input, sendId: SEND_ID })).toEqual(
      ok({ sent: 1, failed: 0, already: 1, pushed: 0 }),
    );
    state.calls = [];
    expect(await sendInactiveShopNotices(input)).toEqual(
      fail('SEND_ID_INVALID', INACTIVE_SHOP_ERRORS.SEND_ID_INVALID),
    );
    expect(state.calls).toEqual([]);
  });

  it('알림 고르기가 틀리면 아무 샵에도 보내지 않는다', async () => {
    expect(
      await sendInactiveShopNotices({
        shopIds: [SHOP_ID, SHOP_B],
        notice: { template: 'custom', title: '', body: '본문' },
      }),
    ).toEqual(fail('TITLE_REQUIRED', INACTIVE_SHOP_ERRORS.TITLE_REQUIRED));
    expect(callNames()).toEqual([]);
  });

  it('승인된 샵이 아니거나 원장님이 탈퇴했거나 저장이 실패한 샵은 건너뛰고 세며, 나머지는 계속 보낸다', async () => {
    state.shops = {
      [SHOP_ID]: { ownerId: OWNER_ID },
      [SHOP_B]: { ownerId: OWNER_B },
      [SHOP_C]: { ownerId: OWNER_C },
      [SHOP_D]: null,
    };
    // 원장님 B는 탈퇴해서 받을 계정이 없고, 원장님 A는 저장이 실패한다
    state.userByOwner = { [OWNER_ID]: [OWNER_USER_ID], [OWNER_C]: ['user-c'] };
    state.failOwners = [OWNER_ID];
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(
      await sendInactiveShopNotices({
        shopIds: [SHOP_ID, SHOP_B, SHOP_D, SHOP_C],
        notice: NOTICE,
        sendId: SEND_ID,
      }),
    ).toEqual(ok({ sent: 1, failed: 3, already: 0, pushed: 0 }));
    // 저장이 실패한 A 다음의 C까지 보낸다(B는 받을 계정이 없어 보내지 않고, D는 샵을 찾지 못한다)
    expect(delivered()).toEqual([OWNER_ID, OWNER_C]);
    // 개인정보 없이 샵 id와 오류 이름만 남긴다
    expect(error).toHaveBeenCalledWith('[inactive-shops] 알림 보내기 실패:', SHOP_ID, 'Error');
    error.mockRestore();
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
