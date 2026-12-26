import { beforeEach, describe, expect, it, vi } from 'vitest';

import { getRequestNow } from '@/lib/request-time';
import { getCurrentAccount } from '@/server/auth';

import { checkWindowHolds } from './actions';
import { selectBlockingSlots } from './queries';

// 시간대 상세가 빠져 있는 시각이 풀렸는지 보려고 부르는 서버 함수(#1012, SHOW-41). 무엇이 시각을 막는지는 queries.db.test.ts에서 실제 DB로 본다
vi.mock('@/db', () => ({ getDb: vi.fn(() => 'db') }));
vi.mock('@/lib/request-time', () => ({ getRequestNow: vi.fn() }));
vi.mock('@/server/auth', () => ({ getCurrentAccount: vi.fn() }));
vi.mock('./queries', () => ({ selectBlockingSlots: vi.fn() }));

const NOW = new Date('2026-12-26T06:00:00Z');
const WINDOW = '00000000-0000-4000-8000-000000000001';
const A = '00000000-0000-4000-8000-00000000000a';
const B = '00000000-0000-4000-8000-00000000000b';

const accountMock = vi.mocked(getCurrentAccount);
const blockingMock = vi.mocked(selectBlockingSlots);

const paying = (slotId: string) => ({ slotId, paying: true });
const sold = (slotId: string) => ({ slotId, paying: false });
const check = (payingSlotIds: string[]) => checkWindowHolds({ windowId: WINDOW, payingSlotIds });

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getRequestNow).mockResolvedValue(NOW);
  accountMock.mockResolvedValue(null);
  blockingMock.mockResolvedValue([]);
});

describe('checkWindowHolds', () => {
  it('화면을 그릴 때 결제 중이던 시각이 하나라도 풀렸으면 changed', async () => {
    expect(await check([A])).toEqual({ ok: true, data: 'changed' });
    blockingMock.mockResolvedValue([paying(B)]);
    expect(await check([A, B])).toEqual({ ok: true, data: 'changed' });
  });

  it('아직 결제 중이면 waiting. 그사이 새로 결제를 시작한 시각은 보지 않는다', async () => {
    blockingMock.mockResolvedValue([paying(A), paying(B)]);
    expect(await check([A])).toEqual({ ok: true, data: 'waiting' });
    blockingMock.mockResolvedValue([paying(A), sold(B)]);
    expect(await check([A, B])).toEqual({ ok: true, data: 'waiting' });
  });

  it('모두 예약됐으면 이 화면에서 바뀔 것이 없어서 over', async () => {
    blockingMock.mockResolvedValue([sold(A), paying(B)]);
    expect(await check([A])).toEqual({ ok: true, data: 'over' });
  });

  it('고객으로 로그인했을 때만 그 고객으로 묻는다', async () => {
    const account = (mode: 'customer' | 'owner') =>
      ({ mode, customerId: 'me' }) as Awaited<ReturnType<typeof getCurrentAccount>>;
    await check([A]);
    accountMock.mockResolvedValue(account('owner'));
    await check([A]);
    accountMock.mockResolvedValue(account('customer'));
    await check([A]);
    expect(blockingMock.mock.calls.map(([, query]) => query)).toEqual([
      { windowId: WINDOW, customerId: null, now: NOW },
      { windowId: WINDOW, customerId: null, now: NOW },
      { windowId: WINDOW, customerId: 'me', now: NOW },
    ]);
  });

  it('모양이 틀린 값이면 DB에 묻지 않고, 읽지 못하면 실패를 돌려준다(화면은 그대로 둔다)', async () => {
    expect(await checkWindowHolds(null)).toMatchObject({ ok: false });
    expect(await checkWindowHolds({ windowId: '아무 글', payingSlotIds: [A] })).toMatchObject({
      ok: false,
    });
    expect(await check(['아무 글'])).toMatchObject({ ok: false });
    expect(blockingMock).not.toHaveBeenCalled();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    blockingMock.mockRejectedValue(new Error('DB 연결 끊김'));
    expect(await check([A])).toMatchObject({ ok: false });
  });
});
