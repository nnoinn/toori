// 조건 알림 저장·읽기 함수(C-604, 연결 26 #750). 고객 계정만, 검사한 조건만 저장하는지, 실패 코드를 본다.
// 로그인·DB는 가짜로 바꿔서 DB 없이 돈다. 실제 저장(개수 제한·남의 조건)은 alert-condition-store.db.test.ts가 본다.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { fail, ok } from '@/lib/result';

import type { AlertCondition, ParsedAlertCondition } from './alert-condition-rules';

const state = vi.hoisted(() => ({
  auth: null as unknown,
  rows: [] as unknown[],
  insert: null as unknown,
  update: null as unknown,
  deleted: true,
  calls: [] as unknown[][],
}));

vi.mock('@/db', () => ({
  getDb: () => ({ transaction: (run: (tx: string) => unknown) => run('tx') }),
}));
vi.mock('@/server/auth', () => ({
  AUTH_ERRORS: { NO_CUSTOMER_ACCOUNT: '약관 동의 후 이용할 수 있어요' },
  requireCustomer: async () => state.auth,
}));
vi.mock('./alert-condition-store', () => ({
  readAlertConditions: async (...args: unknown[]) => {
    state.calls.push(['read', ...args.slice(1)]);
    return state.rows;
  },
  insertAlertCondition: async (...args: unknown[]) => {
    state.calls.push(['insert', ...args]);
    return state.insert;
  },
  updateAlertConditionRow: async (...args: unknown[]) => {
    state.calls.push(['update', ...args]);
    return state.update;
  },
  deleteAlertConditionRow: async (...args: unknown[]) => {
    state.calls.push(['delete', ...args]);
    return state.deleted;
  },
}));

const { createAlertCondition, deleteAlertCondition, getAlertConditions, updateAlertCondition } =
  await import('./alert-conditions');

const ID = '0b7e4a52-6f0e-4b8e-9d55-3c1f2a9e8d10';
const INPUT: ParsedAlertCondition = {
  weekdays: [6, 0],
  timeRanges: ['evening'],
  minSalePrice: 10000,
  maxSalePrice: 30000,
  sigunguCode: '41271',
  category: 'hair',
  minDiscountRate: 30,
};
const SAVED_INPUT = { ...INPUT, weekdays: [0, 6] };
const CONDITION: AlertCondition = {
  ...SAVED_INPUT,
  id: ID,
  createdAt: new Date('2026-12-07T01:00:00Z'),
  updatedAt: new Date('2026-12-07T01:00:00Z'),
};
const NO_CUSTOMER = fail('NO_CUSTOMER_ACCOUNT', '약관 동의 후 이용할 수 있어요');
const NOT_FOUND = fail('CONDITION_NOT_FOUND', '조건을 찾을 수 없어요');

beforeEach(() => {
  state.auth = ok({ userId: 'user-1', customerId: 'customer-1' });
  state.rows = [CONDITION];
  state.insert = { ok: true, condition: CONDITION };
  state.update = CONDITION;
  state.deleted = true;
  state.calls = [];
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('getAlertConditions', () => {
  it('내 조건과 한 사람 최대 개수(5)를 돌려준다', async () => {
    expect(await getAlertConditions()).toEqual(ok({ conditions: [CONDITION], maxCount: 5 }));
    expect(state.calls).toEqual([['read', 'customer-1']]);
  });
});

describe('createAlertCondition', () => {
  it('정리한 조건을 내 고객 id로, 최대 5개로 저장하고 만든 조건을 돌려준다', async () => {
    expect(await createAlertCondition(INPUT)).toEqual(ok(CONDITION));
    expect(state.calls).toEqual([['insert', 'tx', 'customer-1', SAVED_INPUT, 5]]);
  });

  it('이미 5개면 TOO_MANY_CONDITIONS', async () => {
    state.insert = { ok: false, code: 'TOO_MANY_CONDITIONS' };
    expect(await createAlertCondition(INPUT)).toEqual(
      fail('TOO_MANY_CONDITIONS', '조건 알림은 5개까지 만들 수 있어요'),
    );
  });

  it('저장하는 사이 탈퇴했으면 고객 계정 없음', async () => {
    state.insert = { ok: false, code: 'NO_CUSTOMER_ACCOUNT' };
    expect(await createAlertCondition(INPUT)).toEqual(NO_CUSTOMER);
  });

  it('검사에 걸리면 저장하지 않는다', async () => {
    expect(await createAlertCondition({ ...INPUT, minDiscountRate: 15 as never })).toEqual(
      fail('INVALID_INPUT', '조건을 다시 골라 주세요'),
    );
    expect(
      await createAlertCondition({
        weekdays: [],
        timeRanges: [],
        maxSalePrice: null,
        sigunguCode: null,
        category: null,
        minDiscountRate: null,
      }),
    ).toEqual(fail('EMPTY_CONDITION', '조건을 하나 이상 골라 주세요'));
    expect(await createAlertCondition({ ...INPUT, minSalePrice: 30001 })).toEqual(
      fail('INVALID_PRICE_RANGE', '최저가는 최고가보다 클 수 없어요'),
    );
    expect(state.calls).toEqual([]);
  });
});

describe('updateAlertCondition', () => {
  it('정리한 조건으로 내 조건을 고치고 고친 조건을 돌려준다', async () => {
    expect(await updateAlertCondition(ID, INPUT)).toEqual(ok(CONDITION));
    expect(state.calls).toEqual([['update', 'tx', 'customer-1', ID, SAVED_INPUT]]);
  });

  it('없거나 남의 조건이면 CONDITION_NOT_FOUND', async () => {
    state.update = null;
    expect(await updateAlertCondition(ID, INPUT)).toEqual(NOT_FOUND);
  });

  it('id 모양이 아니면 DB에 묻지 않고 CONDITION_NOT_FOUND', async () => {
    expect(await updateAlertCondition('not-a-uuid', INPUT)).toEqual(NOT_FOUND);
    expect(state.calls).toEqual([]);
  });

  it('검사에 걸리면 고치지 않는다', async () => {
    expect(await updateAlertCondition(ID, { ...INPUT, sigunguCode: '99999' })).toEqual(
      fail('INVALID_REGION', '고를 수 없는 동네예요'),
    );
    expect(state.calls).toEqual([]);
  });
});

describe('deleteAlertCondition', () => {
  it('내 조건을 지우고 지운 id를 돌려준다', async () => {
    expect(await deleteAlertCondition(ID)).toEqual(ok({ conditionId: ID }));
    expect(state.calls).toEqual([['delete', 'tx', 'customer-1', ID]]);
  });

  it('없거나 남의 조건이면 CONDITION_NOT_FOUND', async () => {
    state.deleted = false;
    expect(await deleteAlertCondition(ID)).toEqual(NOT_FOUND);
  });

  it('id 모양이 아니면 DB에 묻지 않고 CONDITION_NOT_FOUND', async () => {
    expect(await deleteAlertCondition('')).toEqual(NOT_FOUND);
    expect(state.calls).toEqual([]);
  });
});

describe('권한(X-102)', () => {
  it('고객 계정이 아니면 권한 실패를 그대로 돌려주고 DB를 보지 않는다', async () => {
    state.auth = NO_CUSTOMER;
    expect(await getAlertConditions()).toEqual(NO_CUSTOMER);
    expect(await createAlertCondition(INPUT)).toEqual(NO_CUSTOMER);
    expect(await updateAlertCondition(ID, INPUT)).toEqual(NO_CUSTOMER);
    expect(await deleteAlertCondition(ID)).toEqual(NO_CUSTOMER);
    expect(state.calls).toEqual([]);
  });
});

describe('실패 흉내(DEV_FAKE_ALERT_CONDITIONS_FAILURE)', () => {
  it('로컬 개발에서 그 함수가 그 실패를 돌려주고 DB를 보지 않는다', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('DEV_FAKE_ALERT_CONDITIONS_FAILURE', 'createAlertCondition:TOO_MANY_CONDITIONS');
    expect(await createAlertCondition(INPUT)).toEqual(
      fail('TOO_MANY_CONDITIONS', '조건 알림은 5개까지 만들 수 있어요'),
    );
    // 다른 함수는 그대로 돈다
    expect(await deleteAlertCondition(ID)).toEqual(ok({ conditionId: ID }));
    expect(state.calls).toEqual([['delete', 'tx', 'customer-1', ID]]);
  });

  it('로그인하지 않았으면 흉내보다 권한 실패가 먼저다', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('DEV_FAKE_ALERT_CONDITIONS_FAILURE', 'deleteAlertCondition:CONDITION_NOT_FOUND');
    state.auth = NO_CUSTOMER;
    expect(await deleteAlertCondition(ID)).toEqual(NO_CUSTOMER);
  });

  it('로컬 개발이 아니거나 흉내 낼 수 없는 코드면 무시한다', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('DEV_FAKE_ALERT_CONDITIONS_FAILURE', 'deleteAlertCondition:CONDITION_NOT_FOUND');
    expect(await deleteAlertCondition(ID)).toEqual(ok({ conditionId: ID }));

    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('DEV_FAKE_ALERT_CONDITIONS_FAILURE', 'deleteAlertCondition:TOO_MANY_CONDITIONS');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(await deleteAlertCondition(ID)).toEqual(ok({ conditionId: ID }));
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });
});
