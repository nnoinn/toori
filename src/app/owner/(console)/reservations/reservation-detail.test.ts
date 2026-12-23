import { describe, expect, it } from 'vitest';

import {
  bookerName,
  chosenOptionLines,
  reservationView,
  serviceAmount,
  showsFullPhone,
  skippedOptionsNotice,
  toChosenOptions,
  toggleSkippedOption,
  VISIT_ACTIONS,
  visitFailShowsNewState,
  visitPauseNote,
  visitSummary,
} from './reservation-detail';

const startAt = new Date('2026-11-01T14:00:00+09:00');
const before = new Date('2026-11-01T13:59:00+09:00');
const after = new Date('2026-11-01T14:00:00+09:00');

describe('원장님 예약 상세 (O11, S-403)', () => {
  it('예약 상태: 시작 전 예정, 시작부터 방문 처리 필요, 처리·취소 뒤에는 그 결과', () => {
    const confirmed = { status: 'confirmed', visitResult: null, startAt } as const;
    expect(reservationView(confirmed, before)).toBe('upcoming');
    // 시작 시각부터 처리할 수 있다(canRecordVisit과 같은 경계)
    expect(reservationView(confirmed, after)).toBe('needsVisit');
    expect(reservationView({ status: 'completed', visitResult: 'visited', startAt }, after)).toBe(
      'visited',
    );
    expect(reservationView({ status: 'completed', visitResult: 'no_show', startAt }, after)).toBe(
      'noShow',
    );
    expect(reservationView({ status: 'cancelled', visitResult: null, startAt }, before)).toBe(
      'cancelled',
    );
  });

  it('연락처는 처리 전 예약만 다 보여주고, 처리했거나 취소됐으면 가린다(#21 Q11)', () => {
    expect(showsFullPhone({ status: 'confirmed', visitResult: null, startAt })).toBe(true);
    expect(showsFullPhone({ status: 'completed', visitResult: 'visited', startAt })).toBe(false);
    expect(showsFullPhone({ status: 'completed', visitResult: 'no_show', startAt })).toBe(false);
    expect(showsFullPhone({ status: 'cancelled', visitResult: null, startAt })).toBe(false);
  });

  it('예약자 이름은 앞뒤 공백을 빼고, 비어 있으면 없음(null)이다(#375)', () => {
    expect(bookerName('김투리')).toBe('김투리');
    expect(bookerName('  김투리  ')).toBe('김투리');
    expect(bookerName('')).toBeNull();
    expect(bookerName('   ')).toBeNull();
  });
});

describe('방문 완료·노쇼 처리 (O14, S-405·S-406)', () => {
  it('노쇼 확인 창만 결제 금액이 환불되지 않는다고 알린다', () => {
    expect(VISIT_ACTIONS.no_show.consequence).toContain('환불되지 않고');
    expect(VISIT_ACTIONS.visited.consequence).toBeNull();
  });

  it('그 사이 처리됐거나 취소됐으면 화면을 다시 받고, 다른 실패는 문구만 보여준다', () => {
    expect(visitFailShowsNewState('ALREADY_RECORDED')).toBe(true);
    expect(visitFailShowsNewState('NOT_RESERVED')).toBe(true);
    expect(visitFailShowsNewState('TOO_EARLY')).toBe(false);
    expect(visitFailShowsNewState('RESERVATION_NOT_FOUND')).toBe(false);
    expect(visitFailShowsNewState('UNAUTHENTICATED')).toBe(false);
  });

  it('확인 창의 예약 한 줄: 한국 시각·메뉴·예약번호(대시보드와 같은 문구)', () => {
    expect(
      visitSummary({
        startAt: new Date('2026-11-01T14:00:00+09:00'),
        menuName: '커트',
        code: 'AXLPLPSG',
      }),
    ).toBe('11/1(일) 14:00 커트 · 예약번호 AXLPLPSG');
  });
});

describe('손님이 고른 추가 요금 옵션 (S-111 ②)', () => {
  const options = [
    { id: 'long', name: '어깨 아래 기장', amount: 5000 },
    { id: 'clinic', name: '클리닉', amount: 10000 },
    { id: 'scalp', name: '두피 케어', amount: 7000 },
  ];

  it('주문에 복사된 옵션 줄은 순서를 지키고 묶음 이름만 뺀다', () => {
    expect(
      toChosenOptions([
        { id: 'long', name: '어깨 아래 기장', amount: 5000, group: '기장' },
        { id: 'clinic', name: '클리닉', amount: 10000 },
      ]),
    ).toEqual([
      { id: 'long', name: '어깨 아래 기장', amount: 5000 },
      { id: 'clinic', name: '클리닉', amount: 10000 },
    ]);
  });

  it('서비스 카드 줄: 방문 처리 때 뺀 옵션만 하지 않음으로 표시한다', () => {
    expect(chosenOptionLines(options, ['clinic'])).toEqual([
      { id: 'long', name: '어깨 아래 기장', amount: 5000, skipped: false },
      { id: 'clinic', name: '클리닉', amount: 10000, skipped: true },
      { id: 'scalp', name: '두피 케어', amount: 7000, skipped: false },
    ]);
    expect(chosenOptionLines(options, []).every((line) => !line.skipped)).toBe(true);
  });

  it('하지 않은 옵션 목록: 체크를 풀고 다시 체크해도 늘 옵션 순서대로이고 같은 옵션이 두 번 들어가지 않는다', () => {
    let skipped = toggleSkippedOption(options, [], 'scalp', true);
    skipped = toggleSkippedOption(options, skipped, 'long', true);
    expect(skipped).toEqual(['long', 'scalp']);
    expect(toggleSkippedOption(options, skipped, 'long', true)).toEqual(['long', 'scalp']);
    expect(toggleSkippedOption(options, skipped, 'long', false)).toEqual(['scalp']);
    // 손님이 고르지 않은 id는 들어가지 않는다
    expect(toggleSkippedOption(options, skipped, 'other', true)).toEqual(['long', 'scalp']);
  });

  it('창 안내: 체크를 푼 옵션 금액을 더해 돌려주고 정산에서 빠진다고 알리고, 모두 체크돼 있으면 없다', () => {
    expect(skippedOptionsNotice(options, [])).toBeNull();
    expect(skippedOptionsNotice(options, ['long', 'scalp'])).toBe(
      '체크를 푼 옵션 12,000원은 처리하면 손님에게 돌려주고, 정산에서도 빠져요.',
    );
  });

  it('금액 칸: 옵션이 없으면 지금처럼 결제 금액 = 판매가, 있으면 예약 금액(판매가 + 옵션 − 뺀 옵션)', () => {
    const coupon = '고객이 쿠폰을 써도 정산은 이 금액을 기준으로 계산해요.';
    expect(serviceAmount({ salePrice: 21000, optionsAmount: 0, skippedOptionsAmount: 0 })).toEqual({
      label: '결제 금액',
      amount: 21000,
      note: `판매가 기준이에요. ${coupon}`,
    });
    expect(
      serviceAmount({ salePrice: 21000, optionsAmount: 15000, skippedOptionsAmount: 0 }),
    ).toEqual({
      label: '예약 금액',
      amount: 36000,
      note: `판매가와 고른 옵션(할인 없이 정가)을 더한 금액이에요. ${coupon}`,
    });
    expect(
      serviceAmount({ salePrice: 21000, optionsAmount: 15000, skippedOptionsAmount: 10000 }),
    ).toEqual({
      label: '예약 금액',
      amount: 26000,
      note: `판매가와 고른 옵션을 더하고, 하지 않은 옵션 10,000원을 뺀 금액이에요. 뺀 옵션 금액은 손님에게 돌려줘요. ${coupon}`,
    });
  });
});

// 결제 점검(A-117) 중 막힌 버튼 자리 문구(연결 36, #920). 하지 않은 옵션을 빼서 돌려줄 돈이 생기는 방문 완료만 막는다
describe('결제 점검 중 방문 처리 잠그기 (A-117, #920)', () => {
  const PAUSE = '결제 점검 중이에요 · 04:00까지';

  it('결제 점검 중에 옵션 체크를 풀어 방문 완료하면 확인 버튼을 잠그고 그 자리에 점검 문구를 보여 준다', () => {
    expect(
      visitPauseNote({ result: 'visited', skippedOptionIds: ['clinic'], paymentPause: PAUSE }),
    ).toBe(PAUSE);
  });

  it('결제 점검 중이어도 옵션을 그대로 두는 방문 완료와 노쇼는 막지 않는다', () => {
    expect(
      visitPauseNote({ result: 'visited', skippedOptionIds: [], paymentPause: PAUSE }),
    ).toBeNull();
    expect(
      visitPauseNote({ result: 'no_show', skippedOptionIds: ['clinic'], paymentPause: PAUSE }),
    ).toBeNull();
  });

  it('점검이 아니면 옵션을 빼도 막지 않는다', () => {
    expect(
      visitPauseNote({ result: 'visited', skippedOptionIds: ['clinic'], paymentPause: null }),
    ).toBeNull();
  });
});
