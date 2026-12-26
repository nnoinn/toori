import { beforeEach, describe, expect, it, vi } from 'vitest';

import { getRequestNow } from '@/lib/request-time';
import { getCurrentAccount } from '@/server/auth';

import { checkSlotHold } from './actions';
import { selectSlotAvailability } from './queries';

// 매물 상세가 결제 중인 동안 부르는 서버 함수(#1012, SHOW-41). 지금 예약할 수 있는지는 queries.db.test.ts에서 실제 DB로 본다
vi.mock('@/db', () => ({ getDb: vi.fn(() => 'db') }));
vi.mock('@/lib/request-time', () => ({ getRequestNow: vi.fn() }));
vi.mock('@/server/auth', () => ({ getCurrentAccount: vi.fn() }));
vi.mock('./queries', () => ({ selectSlotAvailability: vi.fn() }));

const NOW = new Date('2026-12-26T06:00:00Z');
const SLOT = '00000000-0000-4000-8000-000000000001';

const accountMock = vi.mocked(getCurrentAccount);
const availabilityMock = vi.mocked(selectSlotAvailability);

/** 계정에서 이 함수가 보는 값만 */
const account = (mode: 'customer' | 'owner') =>
  ({ mode, customerId: 'me' }) as Awaited<ReturnType<typeof getCurrentAccount>>;

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getRequestNow).mockResolvedValue(NOW);
  accountMock.mockResolvedValue(account('customer'));
  availabilityMock.mockResolvedValue('onHold');
});

describe('checkSlotHold', () => {
  it('다른 손님이 아직 결제 중이면 waiting. 로그인한 고객으로 묻는다', async () => {
    expect(await checkSlotHold(SLOT)).toEqual({ ok: true, data: 'waiting' });
    expect(availabilityMock).toHaveBeenCalledExactlyOnceWith('db', {
      slotId: SLOT,
      customerId: 'me',
      now: NOW,
    });
  });

  it.each(['available', 'closed', 'tooSoon', 'mine', null] as const)(
    '풀렸거나 예약할 수 없게 됐거나 볼 수 없게 됐으면(%s) changed',
    async (availability) => {
      availabilityMock.mockResolvedValue(availability);
      expect(await checkSlotHold(SLOT)).toEqual({ ok: true, data: 'changed' });
    },
  );

  it('로그인하지 않았거나 원장님 모드로 둘러보면 고객 없이 묻는다', async () => {
    accountMock.mockResolvedValue(null);
    await checkSlotHold(SLOT);
    accountMock.mockResolvedValue(account('owner'));
    await checkSlotHold(SLOT);
    expect(availabilityMock.mock.calls.map(([, query]) => query.customerId)).toEqual([null, null]);
  });

  it('매물 번호 모양이 아니면 DB에 묻지 않고, 읽지 못하면 실패를 돌려준다(화면은 그대로 둔다)', async () => {
    expect(await checkSlotHold('아무 글')).toMatchObject({ ok: false });
    expect(await checkSlotHold({ slotId: SLOT })).toMatchObject({ ok: false });
    expect(availabilityMock).not.toHaveBeenCalled();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    availabilityMock.mockRejectedValue(new Error('DB 연결 끊김'));
    expect(await checkSlotHold(SLOT)).toMatchObject({ ok: false });
  });
});
