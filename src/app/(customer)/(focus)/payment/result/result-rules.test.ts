import { describe, expect, it } from 'vitest';

import { AUTO_CANCEL_ERRORS, PAYMENT_ERRORS, UNCONFIRMED_ERRORS } from '@/server/payments/errors';

import {
  canRecheck,
  CONFIRM_FAILED,
  confirmFailure,
  failureAction,
  reopenedResultPath,
} from './result-rules';

const SLOT = '11111111-1111-4111-8111-111111111111';

describe('결제 실패 뒤 다음 행동 (C-406, D12)', () => {
  it('결제창을 닫았고 홀딩이 남았으면 예약 확인으로 돌아간다', () => {
    expect(
      failureAction({
        code: 'PAYMENT_CANCELLED',
        message: PAYMENT_ERRORS.PAYMENT_CANCELLED,
        slotId: SLOT,
        holdActive: true,
      }),
    ).toEqual({ label: '예약 확인으로 돌아가기', href: `/checkout/${SLOT}` });
  });

  it('홀딩이 끝났으면 매물 상세로', () => {
    expect(
      failureAction({
        code: 'PAYMENT_FAILED',
        message: PAYMENT_ERRORS.PAYMENT_FAILED,
        slotId: SLOT,
        holdActive: false,
      }),
    ).toEqual({ label: '매물 다시 보기', href: `/slots/${SLOT}` });
  });

  it('자동 취소(환불)했거나 결제 정보를 못 찾으면 고객 홈', () => {
    expect(
      failureAction({
        code: 'SLOT_SOLD',
        message: AUTO_CANCEL_ERRORS.SLOT_SOLD,
        autoCancelled: true,
      }),
    ).toEqual({ label: '홈으로', href: '/home' });
    expect(
      failureAction({ code: 'PAYMENT_NOT_FOUND', message: PAYMENT_ERRORS.PAYMENT_NOT_FOUND }),
    ).toEqual({ label: '홈으로', href: '/home' });
  });

  it('매물을 모르는 결제 취소·실패는 고객 홈(빈 매물 주소로 보내지 않는다)', () => {
    expect(
      failureAction({ code: 'PAYMENT_CANCELLED', message: PAYMENT_ERRORS.PAYMENT_CANCELLED }),
    ).toEqual({ label: '홈으로', href: '/home' });
  });

  it('이미 예약한 매물이라 이번 결제를 취소했으면(두 탭에서 결제, #1073) 내 예약으로. 환불을 아직 끝내지 못했어도 같다', () => {
    expect(
      failureAction({
        code: 'ALREADY_RESERVED',
        message: AUTO_CANCEL_ERRORS.ALREADY_RESERVED,
        autoCancelled: true,
        slotId: SLOT,
      }),
    ).toEqual({ label: '내 예약 보기', href: '/reservations' });
    expect(
      failureAction({
        code: 'ALREADY_RESERVED',
        message: UNCONFIRMED_ERRORS.ALREADY_RESERVED,
        autoCancelled: false,
        slotId: SLOT,
      }),
    ).toEqual({ label: '내 예약 보기', href: '/reservations' });
  });

  it('예약을 확정하지 못했고 결제 취소를 기다리는 중이면 매물이 있어도 고객 홈(곧 모두 환불)', () => {
    expect(
      failureAction({
        code: 'HOLD_EXPIRED',
        message: UNCONFIRMED_ERRORS.HOLD_EXPIRED,
        autoCancelled: false,
        slotId: SLOT,
      }),
    ).toEqual({ label: '홈으로', href: '/home' });
  });
});

describe('결제 결과 주소를 나중에 다시 열 때 (#1012 40번)', () => {
  const RESERVATION = '22222222-2222-4222-8222-222222222222';

  it('예정인 예약이면 결과 화면 그대로(결제 직후와 같다)', () => {
    expect(reopenedResultPath(RESERVATION, 'confirmed')).toBeNull();
  });

  it('그 사이 취소됐거나(손님·원장님 사정·합의 후·운영자 취소, 예정이던 예약의 무효) 이용을 마쳤으면(노쇼, 이용 뒤 무효 포함) 예약 상세로', () => {
    expect(reopenedResultPath(RESERVATION, 'cancelled')).toBe(`/reservations/${RESERVATION}`);
    expect(reopenedResultPath(RESERVATION, 'completed')).toBe(`/reservations/${RESERVATION}`);
  });
});

describe("결제 결과를 아직 모를 때 '다시 확인' (#155)", () => {
  it('결제사가 처리 중이거나 포트원에 묻지 못했거나 요청이 닿지 않았으면 다시 확인한다', () => {
    expect(canRecheck({ code: 'PAYMENT_PENDING', message: PAYMENT_ERRORS.PAYMENT_PENDING })).toBe(
      true,
    );
    expect(
      canRecheck({
        code: 'PAYMENT_CHECK_UNAVAILABLE',
        message: PAYMENT_ERRORS.PAYMENT_CHECK_UNAVAILABLE,
      }),
    ).toBe(true);
    expect(canRecheck(CONFIRM_FAILED)).toBe(true);
  });

  it('결제 확인 요청이 서버에 닿지 않은 실패(화면이 만든다)는 CONFIRM_FAILED 코드로 다시 확인하고, 빈 안내를 보여 주지 않는다', () => {
    expect(CONFIRM_FAILED.code).toBe('CONFIRM_FAILED');
    expect(canRecheck({ code: 'CONFIRM_FAILED', message: '' })).toBe(true);
    expect(CONFIRM_FAILED.message).not.toBe('');
  });

  it('전체 점검에 막힌 결제 확인은 문구만 점검 문구로 바뀌고 다시 확인할 수 있다. 인터넷이 끊긴 것 등은 원래 안내 그대로다', () => {
    const message = '서비스 점검 중이에요. 04:00 뒤에 다시 시도해 주세요.';
    const blocked = confirmFailure(new Error(message));
    expect(blocked).toEqual({ code: 'CONFIRM_FAILED', message });
    expect(canRecheck(blocked)).toBe(true);
    expect(confirmFailure(new TypeError('Failed to fetch'))).toEqual(CONFIRM_FAILED);
    expect(confirmFailure(undefined)).toEqual(CONFIRM_FAILED);
  });

  it('결과가 정해진 실패는 다시 확인하지 않는다', () => {
    expect(
      canRecheck({
        code: 'PAYMENT_CANCELLED',
        message: PAYMENT_ERRORS.PAYMENT_CANCELLED,
        slotId: SLOT,
        holdActive: true,
      }),
    ).toBe(false);
    expect(
      canRecheck({ code: 'PAYMENT_NOT_FOUND', message: PAYMENT_ERRORS.PAYMENT_NOT_FOUND }),
    ).toBe(false);
    expect(
      canRecheck({
        code: 'HOLD_EXPIRED',
        message: UNCONFIRMED_ERRORS.HOLD_EXPIRED,
        autoCancelled: false,
      }),
    ).toBe(false);
  });
});
