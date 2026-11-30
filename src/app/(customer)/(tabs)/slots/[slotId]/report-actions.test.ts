import { beforeEach, describe, expect, it, vi } from 'vitest';

import { refresh } from 'next/cache';
import { fail, ok } from '@/lib/result';
import { requireCustomer } from '@/server/auth';

import { submitReport } from './report-actions';
import { insertReport } from './report-store';

// 로그인 확인·DB 저장·화면 새로 그리기·지금 시각은 흉내 낸다. 여기서는 "본인 고객 계정으로만 남기고,
// 입력·실패를 어떻게 돌려주는지"를 본다. 실제 저장(report-store.ts)은 report-store.db.test.ts에서 본다
vi.mock('next/cache', () => ({ refresh: vi.fn() }));
vi.mock('@/db', () => ({ getDb: vi.fn(() => 'db') }));
vi.mock('@/server/auth', () => ({ requireCustomer: vi.fn() }));
vi.mock('@/lib/request-time', () => ({
  getRequestNow: vi.fn(async () => new Date('2026-11-30T12:00:00+09:00')),
}));
vi.mock('./report-store', () => ({ insertReport: vi.fn() }));

const SLOT_ID = '7a3d2e9f-4c5b-4d6e-8f9a-1b2c3d4e5f60';
const SHOP_ID = '6f2c1d8e-3b4a-4c5d-9e7f-0a1b2c3d4e5f';
const NOW = new Date('2026-11-30T12:00:00+09:00');
const CREATED_AT = new Date('2026-11-30T12:00:01+09:00');
const authMock = vi.mocked(requireCustomer);
const insertMock = vi.mocked(insertReport);

beforeEach(() => {
  vi.clearAllMocks();
  authMock.mockResolvedValue(ok({ userId: 'user-1', customerId: 'customer-1' }));
  insertMock.mockResolvedValue({ ok: true, reportId: 'report-1', createdAt: CREATED_AT });
});

describe('submitReport', () => {
  it('내 고객 계정으로 신고를 남기고 화면을 다시 그린다. 메모는 앞뒤 공백을 뺀다', async () => {
    const result = await submitReport({
      target: { kind: 'slot', id: SLOT_ID },
      reason: 'undisclosed_extra_charge',
      memo: '  기장 추가 5,000원을 받았어요 ',
    });
    expect(result).toEqual(ok({ reportId: 'report-1', createdAt: CREATED_AT.toISOString() }));
    expect(insertMock).toHaveBeenCalledWith('db', {
      customerId: 'customer-1',
      target: { kind: 'slot', id: SLOT_ID },
      reason: 'undisclosed_extra_charge',
      memo: '기장 추가 5,000원을 받았어요',
      now: NOW,
    });
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('메모를 비운 사유는 메모 없이(null) 남기고, 메모 칸이 없어도 된다', async () => {
    await submitReport({ target: { kind: 'shop', id: SHOP_ID }, reason: 'offensive' });
    expect(insertMock).toHaveBeenCalledWith('db', expect.objectContaining({ memo: null }));
  });

  it('입력에 다른 손님의 계정 id를 넣어도 쓰지 않고 로그인한 내 계정으로 남긴다', async () => {
    await submitReport({
      target: { kind: 'window', id: SLOT_ID },
      reason: 'fake_info',
      customerId: 'customer-2',
      userId: 'user-2',
    });
    expect(insertMock).toHaveBeenCalledWith(
      'db',
      expect.objectContaining({ customerId: 'customer-1' }),
    );
  });

  it('고객으로 로그인하지 않았으면 남기지 않고 그 이유를 그대로 돌려준다', async () => {
    authMock.mockResolvedValueOnce(fail('UNAUTHENTICATED', '로그인해 주세요'));
    const result = await submitReport({
      target: { kind: 'slot', id: SLOT_ID },
      reason: 'offensive',
    });
    expect(!result.ok && result.error.code).toBe('UNAUTHENTICATED');
    expect(insertMock).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
  });

  it('사유가 없거나 목록에 없으면 남기지 않는다', async () => {
    for (const input of [
      { target: { kind: 'slot', id: SLOT_ID } },
      { target: { kind: 'slot', id: SLOT_ID }, reason: 'spam' },
    ]) {
      expect(await submitReport(input)).toEqual(fail('INVALID_INPUT', '신고 사유를 골라 주세요'));
    }
    expect(insertMock).not.toHaveBeenCalled();
  });

  it('대상의 모양이 틀리면(종류·id) 남기지 않는다', async () => {
    for (const input of [
      { target: { kind: 'menu', id: SLOT_ID }, reason: 'offensive' },
      { target: { kind: 'slot', id: 'not-a-uuid' }, reason: 'offensive' },
      { reason: 'offensive' },
    ]) {
      expect(await submitReport(input)).toEqual(fail('INVALID_INPUT', '신고할 곳을 찾지 못했어요'));
    }
    expect(insertMock).not.toHaveBeenCalled();
  });

  it('기타는 메모가 비었으면, 모든 사유는 메모가 1,000자를 넘으면 남기지 않는다', async () => {
    expect(
      await submitReport({ target: { kind: 'slot', id: SLOT_ID }, reason: 'other', memo: '  ' }),
    ).toEqual(fail('INVALID_INPUT', '기타는 내용을 적어 주세요'));
    expect(
      await submitReport({
        target: { kind: 'slot', id: SLOT_ID },
        reason: 'fake_info',
        memo: '가'.repeat(1001),
      }),
    ).toEqual(fail('INVALID_INPUT', '1,000자까지 쓸 수 있어요'));
    expect(insertMock).not.toHaveBeenCalled();
  });

  it('같은 대상을 이미 신고했으면 ALREADY_REPORTED, 신고할 수 없는 대상이면 TARGET_NOT_FOUND(샵·매물 문구)', async () => {
    insertMock.mockResolvedValueOnce({ ok: false, code: 'ALREADY_REPORTED' });
    expect(
      await submitReport({ target: { kind: 'slot', id: SLOT_ID }, reason: 'offensive' }),
    ).toEqual(fail('ALREADY_REPORTED', '이미 신고했어요. 투리가 확인하고 있어요'));
    insertMock.mockResolvedValueOnce({ ok: false, code: 'TARGET_NOT_FOUND' });
    expect(
      await submitReport({ target: { kind: 'shop', id: SHOP_ID }, reason: 'offensive' }),
    ).toEqual(fail('TARGET_NOT_FOUND', '지금은 신고할 수 없는 샵이에요'));
    insertMock.mockResolvedValueOnce({ ok: false, code: 'TARGET_NOT_FOUND' });
    expect(
      await submitReport({ target: { kind: 'window', id: SLOT_ID }, reason: 'offensive' }),
    ).toEqual(fail('TARGET_NOT_FOUND', '지금은 신고할 수 없는 매물이에요'));
    expect(refresh).not.toHaveBeenCalled();
  });

  it('저장하다 오류가 나면 다시 시도 안내를 돌려준다', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    insertMock.mockRejectedValueOnce(new Error('connection lost'));
    expect(
      await submitReport({ target: { kind: 'slot', id: SLOT_ID }, reason: 'offensive' }),
    ).toEqual(fail('SAVE_FAILED', '신고를 저장하지 못했어요. 잠시 후 다시 시도해 주세요'));
    expect(refresh).not.toHaveBeenCalled();
    error.mockRestore();
  });
});
