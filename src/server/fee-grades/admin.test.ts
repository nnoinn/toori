// 운영자의 수수료 등급 바꾸기 (A-118, OPS-57). 권한, 받은 값 확인, 저장 함수에 넘기는 값, 성공했을 때만 원장님에게 알리는지 본다.
// 로그인·DB·시각·알림과 저장(admin-store.ts, admin-store.db.test.ts가 본다)은 가짜로 바꿔서 DB 없이 돈다.

import { beforeEach, expect, it, vi } from 'vitest';

import { fail, ok } from '@/lib/result';
import { ADMIN_REASON_LIMIT } from '@/server/policy/admin';

const SHOP = '6e7f8091-ab2c-4d3e-9f40-516273849506';
const RECORD = '7f8091a2-bc3d-4e4f-8051-627384950617';
/** 한국 시간 2028년 1월 24일 오후 1시 */
const NOW = new Date('2028-01-24T13:00:00+09:00');
const SAVED = {
  changeKey: 'given:new',
  change: { before: 'standard', after: 'partner', endsAt: null },
};

const state = vi.hoisted(() => ({
  auth: null as unknown,
  result: null as unknown,
  calls: [] as unknown[],
  notified: [] as unknown[],
}));

vi.mock('@/lib/request-time', () => ({ getRequestNow: async () => NOW }));
vi.mock('@/server/auth', () => ({ requireAdmin: async () => state.auth }));
vi.mock('@/db', () => ({
  getDb: () => ({ transaction: (run: (tx: string) => unknown) => run('tx') }),
}));
vi.mock('./admin-store', () => ({
  changeFeeGradeInTx: async (tx: unknown, input: unknown) => {
    state.calls.push([tx, input]);
    return state.result;
  },
}));
vi.mock('@/server/notifications/alerts', () => ({
  notifyFeeGradeChanged: (_db: unknown, input: unknown) => state.notified.push(input),
}));

const { changeShopFeeGrade } = await import('./admin');

type Input = Parameters<typeof changeShopFeeGrade>[0];
const INPUT: Input = {
  shopId: SHOP,
  seenGradeId: null,
  grade: 'partner',
  reason: ' 승인이 늦어짐 ',
};
const change = (input: Partial<Input> = {}) => changeShopFeeGrade({ ...INPUT, ...input });
const codeOf = async (input: Partial<Input>) => {
  const result = await change(input);
  return result.ok ? 'OK' : result.error.code;
};

beforeEach(() => {
  state.auth = ok({ userId: 'admin-1' });
  state.result = ok(SAVED);
  state.calls = [];
  state.notified = [];
});

it('파트너·우수·일반마다 필요한 값과 다듬은 사유, 운영자, 시각으로 저장하고 원장님에게 알린다', async () => {
  const common = { shopId: SHOP, adminId: 'admin-1', now: NOW, reason: '승인이 늦어짐' };
  expect(await change()).toEqual(ok({ shopId: SHOP }));
  expect(await codeOf({ grade: 'excellent', lastDay: '2028-01-31', code: 'other' })).toBe('OK');
  expect(await codeOf({ grade: 'standard', seenGradeId: RECORD, code: 'direct_deal' })).toBe('OK');
  expect(state.calls).toEqual([
    ['tx', { ...common, seenGradeId: null, target: { grade: 'partner' } }],
    [
      'tx',
      {
        ...common,
        seenGradeId: null,
        target: { grade: 'excellent', endsAt: new Date('2028-02-01T00:00:00+09:00') },
      },
    ],
    ['tx', { ...common, seenGradeId: RECORD, target: { grade: 'standard', code: 'direct_deal' } }],
  ]);
  // 사유 코드는 끝낼 때만 원장님에게 간다. 운영자가 쓴 사유는 넘기지 않는다
  const sent = { shopId: SHOP, ...SAVED, now: NOW };
  expect(state.notified).toEqual([
    { ...sent, code: null },
    { ...sent, code: null },
    { ...sent, code: 'direct_deal' },
  ]);
});

it('우수의 마지막 날은 오늘까지 받고, 지난 날과 없는 날은 받지 않는다', async () => {
  expect(await codeOf({ grade: 'excellent', lastDay: '2028-01-24' })).toBe('OK');
  expect(await codeOf({ grade: 'excellent', lastDay: '2028-01-23' })).toBe('LAST_DAY_PASSED');
  expect(await codeOf({ grade: 'excellent', lastDay: '2028-02-30' })).toBe('LAST_DAY_REQUIRED');
  expect(await codeOf({ grade: 'excellent' })).toBe('LAST_DAY_REQUIRED');
  expect(state.calls).toHaveLength(1);
});

it('사유나 등급, 끝내는 사유 코드가 없거나 틀리면 저장하지도 알리지도 않는다', async () => {
  expect(await codeOf({ reason: '  ' })).toBe('REASON_REQUIRED');
  expect(await codeOf({ reason: 'ㄱ'.repeat(ADMIN_REASON_LIMIT + 1) })).toBe('REASON_TOO_LONG');
  expect(await codeOf({ grade: '' })).toBe('GRADE_REQUIRED');
  expect(await codeOf({ grade: 'gold' as Input['grade'] })).toBe('GRADE_REQUIRED');
  expect(await codeOf({ grade: 'standard' })).toBe('CODE_REQUIRED');
  // 다른 곳에서 쓰는 사유 코드는 받지 않는다
  expect(await codeOf({ grade: 'standard', code: 'listing_mismatch' })).toBe('CODE_REQUIRED');
  expect(await codeOf({ shopId: 'shop' })).toBe('SHOP_NOT_FOUND');
  expect(await codeOf({ seenGradeId: 'grade' })).toBe('SHOP_NOT_FOUND');
  expect(state.calls).toEqual([]);
  expect(state.notified).toEqual([]);
});

it('운영자가 아니면 아무것도 하지 않고, 저장이 막히면 그 까닭을 돌려주고 알리지 않는다', async () => {
  state.auth = fail('FORBIDDEN', '권한이 없어요');
  expect(await codeOf({})).toBe('FORBIDDEN');
  expect(state.calls).toEqual([]);

  state.auth = ok({ userId: 'admin-1' });
  state.result = fail('GRADE_CHANGED', '그 사이 바뀜');
  expect(await codeOf({})).toBe('GRADE_CHANGED');
  expect(state.notified).toEqual([]);
});
