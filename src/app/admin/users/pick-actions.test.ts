// [나머지까지 모두 고르기](A-109 ③, 12/23 nnoinn). 운영자만 부를 수 있고, 회원 검색처럼 열람 기록을 남기는지 본다.
// 누구를 고르는지는 queries.db.test.ts가 실제 DB로 본다. DB와 로그인은 가짜로 바꾼다.

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { fail, ok } from '@/lib/result';

import type { UserSearch } from './format';
import { pickAllUsers } from './pick-actions';

const state = vi.hoisted(() => ({
  auth: null as unknown,
  logs: [] as unknown[],
  reads: [] as unknown[],
}));

vi.mock('@/server/auth', () => ({ requireAdmin: async () => state.auth }));
vi.mock('@/db', () => ({ getDb: () => 'db' }));
vi.mock('@/server/admin/access-log', () => ({
  recordAdminAccess: async (adminId: string, access: unknown) => {
    state.logs.push({ adminId, access });
  },
}));
vi.mock('./queries', () => ({
  selectUserPicks: async (...args: unknown[]) => {
    state.reads.push(args);
    return [{ id: 'c1', name: '김고객' }];
  },
}));

beforeEach(() => {
  state.auth = ok({ userId: 'admin-1' });
  state.logs = [];
  state.reads = [];
});

const NONE = { from: null, to: null, account: null, shop: null, region: null };
const search = (patch: Partial<UserSearch>): UserSearch => ({ query: '', ...NONE, ...patch });

describe('회원 모두 고르기', () => {
  it('운영자가 아니면 읽지도 않고 null을 준다', async () => {
    state.auth = fail('NOT_ADMIN', '운영자만 할 수 있어요');
    expect(await pickAllUsers('customer', search({}))).toBeNull();
    expect(state.reads).toEqual([]);
    expect(state.logs).toEqual([]);
  });

  it('목록과 같은 검색으로 모두 찾고, 검색한 것으로 열람 기록을 남긴다', async () => {
    const found = await pickAllUsers('owner', search({ query: ' 샘플 헤어 ' }));
    expect(found).toEqual([{ id: 'c1', name: '김고객' }]);
    expect(state.reads).toEqual([['db', 'owner', search({ query: '샘플 헤어' })]]);
    expect(state.logs).toEqual([
      {
        adminId: 'admin-1',
        access: {
          action: 'search',
          targetType: 'list',
          path: '/admin/users?tab=owners',
          query: '샘플 헤어',
        },
      },
    ]);
  });

  it('목록에서 고른 거르기를 모두 그대로 넘기고, 열람 기록의 주소에도 남긴다(#1075)', async () => {
    const filters = {
      from: '2026-10-01',
      to: '2026-10-31',
      account: 'active',
      shop: 'approved',
      region: '41273',
    } as const;
    await pickAllUsers('owner', search(filters));
    expect(state.reads).toEqual([['db', 'owner', search(filters)]]);
    expect(state.logs).toMatchObject([
      {
        access: {
          path: '/admin/users?tab=owners&from=2026-10-01&to=2026-10-31&account=active&shop=approved&region=41273',
        },
      },
    ]);
  });

  it('브라우저가 보낸 값을 다시 확인한다. 모양이 틀린 값과 고객에게 없는 거르기는 쓰지 않는다', async () => {
    const broken = { query: 1, from: '10월', to: {}, account: 'admin', shop: 'approved' };
    await pickAllUsers('customer', { ...broken, region: '41273' } as unknown as UserSearch);
    await pickAllUsers('customer', undefined as unknown as UserSearch);
    expect(state.reads).toEqual([
      ['db', 'customer', search({})],
      ['db', 'customer', search({})],
    ]);
    expect(state.logs).toMatchObject([
      { access: { path: '/admin/users?tab=customers', query: '' } },
      { access: { path: '/admin/users?tab=customers', query: '' } },
    ]);
  });
});
