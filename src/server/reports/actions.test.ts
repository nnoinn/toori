// 고객 신고하기 (C-311, 연결 23 #684). 권한, 입력 검사, 세션 고객으로 저장, 실패 종류를 본다.
// DB는 가짜로 바꿔서 DB 없이 돈다. 볼 수 있는 대상과 한 번만 신고는 store.db.test.ts가 본다.

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { fail, ok } from '@/lib/result';

const CUSTOMER_ID = '5e6f7a8b-9c0d-4e1f-9a2b-3c4d5e6f7a8b';
const OTHER_CUSTOMER_ID = '7a8b9c0d-1e2f-4a3b-8c4d-5e6f7a8b9c0d';
const SLOT_ID = '4d5e6f7a-8b9c-4d0e-8f1a-2b3c4d5e6f7a';
const SHOP_ID = '6f7a8b9c-0d1e-4f2a-8b3c-4d5e6f7a8b9c';
const REPORT_ID = '8b9c0d1e-2f3a-4b4c-9d5e-6f7a8b9c0d1e';
const NOW = new Date('2026-12-01T03:00:00Z');
const CREATED_AT = new Date('2026-12-01T03:00:01Z');

const state = vi.hoisted(() => ({
  auth: null as unknown,
  target: null as unknown,
  saved: null as unknown,
  throwOnInsert: false,
  calls: [] as [string, unknown][],
}));

vi.mock('@/db', () => ({ getDb: () => 'db' }));
vi.mock('@/lib/request-time', () => ({ getRequestNow: async () => NOW }));
vi.mock('@/server/auth', () => ({ requireCustomer: async () => state.auth }));
vi.mock('./store', () => ({
  readReportableTarget: async (db: unknown, input: unknown) => {
    state.calls.push(['target', { db, input }]);
    return state.target;
  },
  insertReport: async (db: unknown, input: unknown) => {
    state.calls.push(['insert', { db, input }]);
    if (state.throwOnInsert) throw new Error('연결 끊김');
    return state.saved;
  },
}));

const { submitReport } = await import('./actions');

const INPUT = {
  target: { kind: 'slot', id: SLOT_ID },
  reason: 'undisclosed_extra_charge',
  memo: ' 기장 추가 1만 원 ',
  // 입력에 다른 고객 id를 넣어도 쓰지 않는다
  customerId: OTHER_CUSTOMER_ID,
};

beforeEach(() => {
  state.auth = ok({ userId: 'u', customerId: CUSTOMER_ID });
  state.target = { shopId: SHOP_ID, slotId: SLOT_ID, windowId: null };
  state.saved = { reportId: REPORT_ID, createdAt: CREATED_AT };
  state.throwOnInsert = false;
  state.calls = [];
});

describe('신고하기', () => {
  it('고객 로그인이 아니면 그 실패를 그대로 돌려주고 DB를 부르지 않는다', async () => {
    state.auth = fail('WRONG_MODE', '고객으로 들어와 주세요');
    expect(await submitReport(INPUT)).toEqual({
      ok: false,
      error: { code: 'WRONG_MODE', message: '고객으로 들어와 주세요' },
    });
    expect(state.calls).toEqual([]);
  });

  it('대상 모양이 틀리면 TARGET_NOT_FOUND, 사유·메모가 틀리면 INVALID_INPUT(무엇이 틀렸는지 문구)이고 DB를 부르지 않는다', async () => {
    expect(await submitReport({ ...INPUT, target: { kind: 'reservation', id: SLOT_ID } })).toEqual({
      ok: false,
      error: { code: 'TARGET_NOT_FOUND', message: '지금은 신고할 수 없는 매물이에요' },
    });
    expect(await submitReport({ ...INPUT, reason: 'spam' })).toEqual({
      ok: false,
      error: { code: 'INVALID_INPUT', message: '신고 사유를 골라 주세요' },
    });
    expect(await submitReport({ ...INPUT, reason: 'other', memo: ' ' })).toEqual({
      ok: false,
      error: { code: 'INVALID_INPUT', message: '기타는 내용을 적어 주세요' },
    });
    expect(await submitReport({ ...INPUT, memo: '가'.repeat(1001) })).toEqual({
      ok: false,
      error: { code: 'INVALID_INPUT', message: '1,000자까지 쓸 수 있어요' },
    });
    expect(state.calls).toEqual([]);
  });

  it('세션 고객·서버 시각으로 대상을 확인하고, 다듬은 메모와 그 샵으로 저장한다', async () => {
    expect(await submitReport(INPUT)).toEqual({
      ok: true,
      data: { reportId: REPORT_ID, createdAt: CREATED_AT },
    });
    expect(state.calls).toEqual([
      [
        'target',
        {
          db: 'db',
          input: { target: { kind: 'slot', id: SLOT_ID }, customerId: CUSTOMER_ID, now: NOW },
        },
      ],
      [
        'insert',
        {
          db: 'db',
          input: {
            shopId: SHOP_ID,
            slotId: SLOT_ID,
            windowId: null,
            customerId: CUSTOMER_ID,
            reason: 'undisclosed_extra_charge',
            memo: '기장 추가 1만 원',
          },
        },
      ],
    ]);
  });

  it('볼 수 없는 대상이면 TARGET_NOT_FOUND(샵은 샵 문구)이고 저장하지 않는다', async () => {
    state.target = null;
    expect(await submitReport(INPUT)).toMatchObject({
      ok: false,
      error: { code: 'TARGET_NOT_FOUND', message: '지금은 신고할 수 없는 매물이에요' },
    });
    expect(
      await submitReport({ ...INPUT, target: { kind: 'shop', id: SHOP_ID } }),
    ).toMatchObject({
      ok: false,
      error: { code: 'TARGET_NOT_FOUND', message: '지금은 신고할 수 없는 샵이에요' },
    });
    expect(state.calls.map(([name]) => name)).toEqual(['target', 'target']);
  });

  it('이미 신고했으면 ALREADY_REPORTED, 저장 중 오류면 SAVE_FAILED', async () => {
    state.saved = null;
    expect(await submitReport(INPUT)).toMatchObject({
      ok: false,
      error: { code: 'ALREADY_REPORTED', message: '이미 신고했어요. 투리가 확인하고 있어요' },
    });
    state.throwOnInsert = true;
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await submitReport(INPUT)).toMatchObject({
      ok: false,
      error: { code: 'SAVE_FAILED' },
    });
  });
});
