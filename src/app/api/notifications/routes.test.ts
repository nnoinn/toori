// 알림 종과 화면 안내가 묻는 두 주소(SHOW-56, #371). 로그인·DB는 가짜로 바꾸고 서버 함수(inbox.ts)는 진짜를 쓴다.
// 주소의 값이 그대로 넘어가는지, 지금 들어와 있는 계정의 알림만 주는지, 답을 기억해 두지 못하게 하는지 본다

import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { fail, ok } from '@/lib/result';

const USER_ID = '3c4d5e6f-7a8b-4c9d-8e0f-1a2b3c4d5e6f';
const NOW = '2026-12-29T03:00:00.000Z';

const state = vi.hoisted(() => ({
  customer: null as unknown,
  owner: null as unknown,
  calls: [] as unknown[],
}));

vi.mock('@/lib/request-time', () => ({
  getRequestNow: async () => new Date('2026-12-29T03:00:00.000Z'),
}));
vi.mock('@/db', () => ({ getDb: () => 'db' }));
vi.mock('@/server/auth', () => ({
  requireCustomer: async () => state.customer,
  requireMember: async () => state.owner,
}));
vi.mock('@/server/notifications/inbox-store', async (original) => ({
  ...(await original<typeof import('@/server/notifications/inbox-store')>()),
  countUnreadInbox: async (_db: unknown, inbox: { accountType: string }) => {
    state.calls.push(['count', inbox.accountType]);
    return 4;
  },
  selectInboxSince: async (
    _db: unknown,
    inbox: { accountType: string },
    input: { after: Date },
  ) => {
    state.calls.push(['since', inbox.accountType, input.after.toISOString()]);
    return [];
  },
}));

const unread = (await import('./unread/route')).GET;
const fresh = (await import('./new/route')).GET;

const ask = (query: string) => new NextRequest(`https://toori.kr/api/notifications${query}`);

beforeEach(() => {
  state.customer = ok({ userId: USER_ID, customerId: 'c-1' });
  state.owner = fail('WRONG_MODE', '원장님 계정으로 로그인해 주세요');
  state.calls = [];
});

describe('GET /api/notifications/unread', () => {
  it('지금 고객 계정의 안 읽은 수를 주고, 답을 기억해 두지 못하게 한다', async () => {
    const response = await unread(ask('/unread?account=customer'));
    expect(await response.json()).toEqual({ ok: true, data: 4 });
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(state.calls).toEqual([['count', 'customer']]);
  });

  it('고객으로 들어와 원장님 알림 수를 물으면 null이고 DB를 읽지 않는다', async () => {
    const response = await unread(ask('/unread?account=owner'));
    expect(await response.json()).toEqual({ ok: true, data: null });
    expect(state.calls).toEqual([]);
  });

  it('계정 종류가 없거나 틀리면 INVALID_INPUT이다', async () => {
    for (const query of ['/unread', '/unread?account=admin']) {
      const answer = await (await unread(ask(query))).json();
      expect(answer, query).toMatchObject({ ok: false, error: { code: 'INVALID_INPUT' } });
    }
    expect(state.calls).toEqual([]);
  });
});

describe('GET /api/notifications/new', () => {
  it('since와 계정 종류를 그대로 넘겨 새 알림과 다음에 쓸 서버 시각을 준다', async () => {
    state.owner = ok({ userId: USER_ID, ownerId: 'o-1', shopId: 's-1' });
    const response = await fresh(ask('/new?since=2026-12-29T02:59:00.000Z&account=owner'));
    expect(await response.json()).toEqual({ ok: true, data: { items: [], serverNow: NOW } });
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(state.calls).toEqual([['since', 'owner', '2026-12-29T02:58:30.000Z']]);
  });

  it('로그인하지 않았으면 알림을 주지 않는다', async () => {
    state.customer = fail('UNAUTHENTICATED', '로그인이 필요해요');
    const answer = await (await fresh(ask(`/new?since=${NOW}&account=customer`))).json();
    expect(answer).toMatchObject({ ok: false, error: { code: 'UNAUTHENTICATED' } });
    expect(state.calls).toEqual([]);
  });

  it('since나 계정 종류가 없거나 틀리면 INVALID_INPUT이다', async () => {
    for (const query of [
      '/new?account=customer',
      '/new?since=어제&account=customer',
      `/new?since=${NOW}`,
    ]) {
      const answer = await (await fresh(ask(query))).json();
      expect(answer, query).toMatchObject({ ok: false, error: { code: 'INVALID_INPUT' } });
    }
    expect(state.calls).toEqual([]);
  });
});
