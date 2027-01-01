// 운영자 공지 쓰기·띠 내리기 (A-107). 권한, 입력 검사, 한 트랜잭션 안의 저장·처리 기록, 실패 종류를 본다.
// DB는 가짜로 바꿔서 DB 없이 돈다. 알림함에 실제로 들어가는 계정은 store.db.test.ts가 본다.

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { fail, ok } from '@/lib/result';

const ADMIN_ID = '5e6f7a8b-9c0d-4e1f-9a2b-3c4d5e6f7a8b';
const NOTICE_ID = '4d5e6f7a-8b9c-4d0e-8f1a-2b3c4d5e6f7a';
const NOW = new Date('2026-12-01T03:00:00Z');

const state = vi.hoisted(() => ({
  admin: null as unknown,
  alreadyPosted: false,
  ended: 'ended' as 'ended' | 'already_ended' | 'not_found',
  calls: [] as [string, unknown][],
}));

vi.mock('@/db', () => ({
  getDb: () => ({
    transaction: async (fn: (tx: string) => Promise<unknown>) => fn('tx'),
  }),
}));
vi.mock('@/lib/request-time', () => ({ getRequestNow: async () => NOW }));
vi.mock('@/server/auth', () => ({ requireAdmin: async () => state.admin }));
vi.mock('./store', () => ({
  insertNoticeWithInbox: async (db: unknown, input: unknown) => {
    state.calls.push(['insert', { db, input }]);
    return state.alreadyPosted ? null : { noticeId: NOTICE_ID, inboxCount: 1234 };
  },
  endNoticeBanner: async (db: unknown, input: unknown) => {
    state.calls.push(['end', { db, input }]);
    return state.ended;
  },
}));
vi.mock('@/server/admin/action-store', () => ({
  recordAdminAction: async (db: unknown, row: unknown) => {
    state.calls.push(['action', { db, row }]);
  },
}));

const { createNotice, endNotice } = await import('./admin');

const INPUT = {
  noticeId: NOTICE_ID,
  title: ' 점검 안내 ',
  body: '12월 6일 새벽에 점검해요',
  audience: 'owner',
  bannerDays: 3,
};

beforeEach(() => {
  state.admin = ok({ userId: ADMIN_ID });
  state.alreadyPosted = false;
  state.ended = 'ended';
  state.calls = [];
});

describe('공지 쓰기', () => {
  it('운영자가 아니면 막고 아무것도 저장하지 않는다', async () => {
    state.admin = fail('FORBIDDEN', '운영자만 할 수 있어요');
    expect(await createNotice(INPUT)).toEqual({
      ok: false,
      error: { code: 'FORBIDDEN', message: '운영자만 할 수 있어요' },
    });
    expect(state.calls).toEqual([]);
  });

  it('입력이 틀리면 그 실패 문구를 돌려주고 저장하지 않는다', async () => {
    const result = await createNotice({ ...INPUT, title: '  ' });
    expect(result).toEqual({
      ok: false,
      error: { code: 'TITLE_REQUIRED', message: '제목을 적어 주세요' },
    });
    expect(state.calls).toEqual([]);
  });

  it('화면이 정한 번호가 없거나 모양이 틀리면 새로 고치라고 알리고 저장하지 않는다', async () => {
    for (const noticeId of [undefined, '', '1234']) {
      const result = await createNotice({ ...INPUT, noticeId: noticeId as string });
      expect(result).toMatchObject({ ok: false, error: { code: 'NOTICE_ID_INVALID' } });
    }
    expect(state.calls).toEqual([]);
  });

  it('같은 번호로 이미 올린 공지면 알리기만 하고 처리 기록을 또 남기지 않는다', async () => {
    state.alreadyPosted = true;
    expect(await createNotice(INPUT)).toEqual({
      ok: false,
      error: { code: 'ALREADY_POSTED', message: '이미 올린 공지예요. 다시 올리지 않았어요' },
    });
    expect(state.calls.map(([name]) => name)).toEqual(['insert']);
  });

  it('다듬은 입력과 쓴 운영자·서버 시각으로 저장하고, 같은 트랜잭션에서 처리 기록을 남긴다', async () => {
    expect(await createNotice(INPUT)).toEqual({
      ok: true,
      data: { noticeId: NOTICE_ID, inboxCount: 1234 },
    });
    expect(state.calls).toEqual([
      [
        'insert',
        {
          db: 'tx',
          input: {
            noticeId: NOTICE_ID,
            title: '점검 안내',
            body: '12월 6일 새벽에 점검해요',
            audience: 'owner',
            bannerDays: 3,
            createdBy: ADMIN_ID,
            now: NOW,
          },
        },
      ],
      [
        'action',
        {
          db: 'tx',
          row: {
            adminId: ADMIN_ID,
            action: 'notice.create',
            targetType: 'notice',
            targetId: NOTICE_ID,
            memo: '원장님만, 띠 3일, 알림함 1,234명',
          },
        },
      ],
    ]);
  });
});

describe('띠 내리기', () => {
  it('운영자가 아니면 막는다', async () => {
    state.admin = fail('FORBIDDEN', '운영자만 할 수 있어요');
    expect((await endNotice({ noticeId: NOTICE_ID })).ok).toBe(false);
    expect(state.calls).toEqual([]);
  });

  it('번호 모양이 틀리면 공지를 찾을 수 없다고 하고 DB를 부르지 않는다', async () => {
    expect(await endNotice({ noticeId: 'x' })).toMatchObject({
      ok: false,
      error: { code: 'NOTICE_NOT_FOUND' },
    });
    expect(state.calls).toEqual([]);
  });

  it('서버 시각으로 내리고 같은 트랜잭션에서 처리 기록을 남긴다', async () => {
    expect(await endNotice({ noticeId: NOTICE_ID })).toEqual({
      ok: true,
      data: { noticeId: NOTICE_ID },
    });
    expect(state.calls).toEqual([
      ['end', { db: 'tx', input: { noticeId: NOTICE_ID, now: NOW } }],
      [
        'action',
        {
          db: 'tx',
          row: {
            adminId: ADMIN_ID,
            action: 'notice.end',
            targetType: 'notice',
            targetId: NOTICE_ID,
            memo: null,
          },
        },
      ],
    ]);
  });

  it('이미 끝났거나 없는 공지면 실패를 돌려주고 처리 기록을 남기지 않는다', async () => {
    state.ended = 'already_ended';
    expect(await endNotice({ noticeId: NOTICE_ID })).toMatchObject({
      ok: false,
      error: { code: 'ALREADY_ENDED' },
    });
    state.ended = 'not_found';
    expect(await endNotice({ noticeId: NOTICE_ID })).toMatchObject({
      ok: false,
      error: { code: 'NOTICE_NOT_FOUND' },
    });
    expect(state.calls.map(([name]) => name)).toEqual(['end', 'end']);
  });
});
