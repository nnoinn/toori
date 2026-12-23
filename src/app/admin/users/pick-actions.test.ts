// [나머지까지 모두 고르기](A-109 ③, 12/23 nnoinn). 운영자만 부를 수 있고, 회원 검색처럼 열람 기록을 남기는지 본다.
// 누구를 고르는지는 queries.db.test.ts가 실제 DB로 본다. DB와 로그인은 가짜로 바꾼다.

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { fail, ok } from '@/lib/result';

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

describe('회원 모두 고르기', () => {
  it('운영자가 아니면 읽지도 않고 null을 준다', async () => {
    state.auth = fail('NOT_ADMIN', '운영자만 할 수 있어요');
    expect(await pickAllUsers('customer', '')).toBeNull();
    expect(state.reads).toEqual([]);
    expect(state.logs).toEqual([]);
  });

  it('목록과 같은 검색으로 모두 찾고, 검색한 것으로 열람 기록을 남긴다', async () => {
    expect(await pickAllUsers('owner', ' 샘플 헤어 ')).toEqual([{ id: 'c1', name: '김고객' }]);
    expect(state.reads).toEqual([['db', 'owner', '샘플 헤어']]);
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
});
