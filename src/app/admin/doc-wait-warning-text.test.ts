// 운영자 화면 위 등록증 한도 경고(A-115 '가리기 대기', #907): 운영자 모드의 관리자에게만, 한도 때문에 기다리는 등록증이 있을 때만 보인다.

import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  account: null as unknown,
  counts: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('@/db', () => ({ getDb: () => 'db' }));
vi.mock('@/server/auth', () => ({ getCurrentAccount: async () => state.account }));
vi.mock('./shops/doc-wait-queries', () => ({ countDocWaits: state.counts }));

const { readDocWaitWarning } = await import('./doc-wait-warning-text');
const { docWaitLimitWarning } = await import('./shops/doc-wait-format');

const admin = { mode: 'admin', isAdmin: true };

beforeEach(() => {
  state.account = admin;
  state.counts.mockReset();
  state.counts.mockResolvedValue({ ai_limit: 2, ai_unavailable: 5 });
});

describe('readDocWaitWarning 등록증 한도 경고', () => {
  it('운영자 모드의 관리자이고 한도 때문에 기다리는 등록증이 있으면 그 수로 경고한다(AI 오류는 세지 않는다)', async () => {
    expect(await readDocWaitWarning()).toBe(docWaitLimitWarning(2));
    expect(state.counts).toHaveBeenCalledExactlyOnceWith('db');
  });

  it('한도 때문에 기다리는 등록증이 없으면 경고하지 않는다', async () => {
    state.counts.mockResolvedValue({ ai_limit: 0, ai_unavailable: 3 });
    expect(await readDocWaitWarning()).toBeNull();
  });

  it.each([
    ['로그인하지 않음', null],
    ['고객 모드의 관리자', { mode: 'customer', isAdmin: true }],
    ['운영자 모드인데 관리자가 아님', { mode: 'admin', isAdmin: false }],
  ])('%s → 경고하지 않고 DB도 읽지 않는다', async (_, account) => {
    state.account = account;
    expect(await readDocWaitWarning()).toBeNull();
    expect(state.counts).not.toHaveBeenCalled();
  });

  it('조회가 실패하면 운영자 화면을 깨지 않게 경고 없이 넘어가고, 기록에는 오류 이름만 남긴다', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    state.counts.mockRejectedValue(new TypeError('비밀 내용'));
    expect(await readDocWaitWarning()).toBeNull();
    expect(log).toHaveBeenCalledExactlyOnceWith('[admin] 등록증 한도 경고 조회 실패:', 'TypeError');
  });
});
