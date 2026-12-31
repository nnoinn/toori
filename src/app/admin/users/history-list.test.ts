// 운영자 [이력 보기] 목록: 샵이 없는 원장님 쪽 계정은 오류가 아니라 까닭을 보여 준다(3-1 점검 72번, #1023)
// 누가 무엇을 읽는지는 src/server/accounts/history.test.ts가 본다

import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { fail, ok } from '@/lib/result';
import { NO_OWN_SHOP } from '@/server/accounts/history-types';

const state = vi.hoisted(() => ({ result: null as unknown }));

vi.mock('@/lib/request-time', () => ({
  getRequestNow: async () => new Date('2026-12-31T03:00:00.000Z'),
}));
vi.mock('@/server/accounts/history', () => ({ getAdminAccountHistory: async () => state.result }));

const { AdminHistoryList } = await import('./history-list');

const render = async () =>
  renderToStaticMarkup(
    await AdminHistoryList({
      accountType: 'owner',
      accountId: 'o-1',
      query: {},
      path: '/admin/users/owners/o-1/history',
    }),
  );

beforeEach(() => {
  state.result = ok({ events: [], page: 1, pageCount: 1, total: 0 });
});

describe('운영자 [이력 보기] 목록', () => {
  it('자기 샵이 없는 계정은 빨간 오류와 기간·종류 고르기 없이, 이력이 없는 까닭을 보여 준다', async () => {
    state.result = fail(NO_OWN_SHOP, '이 계정이 원장님인 샵이 없어서 이력이 없어요');
    const html = await render();
    expect(html).toContain('이 계정이 원장님인 샵이 없어서 이력이 없어요');
    expect(html).toContain('연결된 샵의 원장님 이력에 남아요');
    expect(html).not.toContain('이력을 불러오지 못했어요');
    expect(html).not.toContain('최근 7일');
  });

  it('다른 실패는 오류로 보여 준다', async () => {
    state.result = fail('ACCOUNT_NOT_FOUND', '계정을 찾을 수 없어요');
    const html = await render();
    expect(html).toContain('이력을 불러오지 못했어요');
    expect(html).toContain('계정을 찾을 수 없어요');
  });

  it('이력이 아직 없는 계정은 기간·종류 고르기와 함께 비어 있다고 보여 준다', async () => {
    const html = await render();
    expect(html).toContain('아직 이력이 없어요');
    expect(html).toContain('최근 7일');
  });
});
