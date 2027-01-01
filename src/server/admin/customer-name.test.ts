// 운영자의 고객 이름 고치기 서버 함수 (#1248, OPS-63). 권한, 이름 규칙, 사유, 저장에 넘기는 값을 본다.
// 저장과 처리 기록은 가짜로 바꿔서 DB 없이 돈다. 진짜 저장은 customer-name-store.db.test.ts가 본다.
// 기댓값의 근거: #1248(개명 같은 일은 문의로 받고 운영자가 바꾼다, 고친 기록을 남긴다), #373 공통 규칙(사유 필수), AUTH-12(이름 규칙)

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { fail, ok } from '@/lib/result';
import { ADMIN_REASON_LIMIT } from '@/server/policy/admin';

import { CUSTOMER_NAME_ERRORS } from './customer-name-errors';

const DB = { db: 'fake' };
const ADMIN_ID = '5e6f7a8b-9c0d-4e1f-9a2b-3c4d5e6f7a8b';
const CUSTOMER_ID = '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d';
const INPUT = {
  customerId: CUSTOMER_ID,
  seenName: '김하나',
  name: '김두리',
  reason: '개명했다고 문의로 요청함',
};
/** 가입할 때 쓸 수 있는 이름은 30자까지(AUTH-12) */
const LONG_NAME = '가'.repeat(31);
const LONG_REASON = '가'.repeat(ADMIN_REASON_LIMIT + 1);

const state = vi.hoisted(() => ({
  admin: null as unknown,
  saved: 'saved' as string,
  calls: [] as unknown[],
}));

vi.mock('@/db', () => ({ getDb: () => DB }));
vi.mock('@/server/auth', () => ({ requireAdmin: async () => state.admin }));
vi.mock('./customer-name-store', () => ({
  saveCustomerName: async (db: unknown, input: unknown) => {
    state.calls.push({ db, input });
    return state.saved;
  },
}));

const { changeCustomerName } = await import('./customer-name');

beforeEach(() => {
  state.admin = ok({ userId: ADMIN_ID });
  state.saved = 'saved';
  state.calls = [];
});

describe('운영자의 고객 이름 고치기', () => {
  it('운영자가 아니면 아무것도 고치지 않고 권한 실패를 그대로 돌려준다', async () => {
    state.admin = fail('FORBIDDEN', '운영자만 볼 수 있어요');
    expect(await changeCustomerName(INPUT)).toEqual(state.admin);
    expect(state.calls).toEqual([]);
  });

  it('이름과 사유를 다듬어, 화면에서 본 이름과 로그인한 운영자와 함께 저장한다', async () => {
    const input = {
      ...INPUT,
      name: ' \u200b김두리\u3164 ',
      reason: '  개명했다고 문의로 요청함\n',
    };
    expect(await changeCustomerName(input)).toEqual(ok(null));
    expect(state.calls).toEqual([
      {
        db: DB,
        input: {
          adminId: ADMIN_ID,
          customerId: CUSTOMER_ID,
          seenName: '김하나',
          name: '김두리',
          reason: '개명했다고 문의로 요청함',
        },
      },
    ]);
  });

  it.each([
    ['고객 번호가 아님', { customerId: '김하나' }, 'CUSTOMER_NOT_FOUND'],
    ['본 이름을 보내지 않음', { seenName: undefined }, 'CUSTOMER_NOT_FOUND'],
    ['빈 이름', { name: '  ' }, 'INVALID_NAME'],
    ['보이지 않는 글자뿐인 이름', { name: '\u3164' }, 'INVALID_NAME'],
    ['31자 이름', { name: LONG_NAME }, 'INVALID_NAME'],
    ['지금 이름과 같음', { name: ' 김하나 ' }, 'SAME_NAME'],
    ['빈 사유', { reason: ' \n ' }, 'REASON_REQUIRED'],
    ['너무 긴 사유', { reason: LONG_REASON }, 'REASON_TOO_LONG'],
    ['옛 이름이 든 사유', { reason: '김하나 님이 개명함' }, 'NAME_IN_REASON'],
    ['새 이름이 든 사유', { reason: '김두리로 개명함' }, 'NAME_IN_REASON'],
  ])('고칠 수 없는 값이면 저장하지 않는다: %s', async (_what, change, code) => {
    const result = await changeCustomerName({ ...INPUT, ...change } as typeof INPUT);
    expect(result).toMatchObject({ ok: false, error: { code } });
    expect(state.calls).toEqual([]);
  });

  it.each(['CUSTOMER_NOT_FOUND', 'WITHDRAWN', 'NAME_CHANGED'] as const)(
    '저장하지 못하면 이유를 알려 준다: %s',
    async (code) => {
      state.saved = code;
      expect(await changeCustomerName(INPUT)).toEqual(fail(code, CUSTOMER_NAME_ERRORS[code]));
    },
  );
});
