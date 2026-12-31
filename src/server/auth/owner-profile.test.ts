// 원장님 쪽 이름·번호 읽기 (S-415, 연결 34 ④). 본인 것만 읽고, 로그인하지 않았거나 고객 모드면 DB를 읽지 않는지 본다.

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { fail, ok } from '@/lib/result';

import type { CurrentAccount } from './current-account';
import { readOwnerProfile } from './owner-profile';

const state = vi.hoisted(() => ({
  account: null as unknown,
  rows: [] as { name: string; phone: string | null }[],
  reads: 0,
}));

// 원장님으로 들어왔다가 로그인이 풀려도 account_mode 쿠키는 남는다(AUTH-35)
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => ({ value: 'owner' }) }) }));
vi.mock('./current-account', () => ({
  checkCurrentAccount: async () => ({ account: state.account, unchecked: false }),
}));
vi.mock('@/db', () => ({
  getDb: () => ({
    select: () => ({
      from: () => ({
        where: async () => {
          state.reads += 1;
          return state.rows;
        },
      }),
    }),
  }),
}));

const signedIn = (account: Partial<CurrentAccount>) => {
  state.account = { userId: 'user-1', mode: 'owner', ownerId: 'owner-1', shopId: null, ...account };
};

beforeEach(() => {
  state.account = null;
  state.rows = [{ name: '박서연', phone: '010-0000-0000' }];
  state.reads = 0;
});

describe('readOwnerProfile', () => {
  it('샵 없는 원장님 쪽 계정의 이름과 번호를 돌려준다', async () => {
    signedIn({});
    expect(await readOwnerProfile()).toEqual(ok({ name: '박서연', phone: '010-0000-0000' }));
  });

  it('원장님 쪽 계정이 아직 없으면 null', async () => {
    signedIn({ ownerId: null });
    expect(await readOwnerProfile()).toEqual(ok(null));
    expect(state.reads).toBe(0);
  });

  it('로그인하지 않았거나 고객 모드면 막고 아무것도 읽지 않는다', async () => {
    expect(await readOwnerProfile()).toEqual(fail('UNAUTHENTICATED', '다시 로그인해 주세요'));
    signedIn({ mode: 'customer' });
    expect(await readOwnerProfile()).toEqual(fail('WRONG_MODE', '원장님 계정으로 로그인해 주세요'));
    expect(state.reads).toBe(0);
  });
});
