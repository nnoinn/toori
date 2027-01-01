// 운영자 이의제기 화면의 이름표와 받은 시각 칸 변환 (A-104, W19 ②).

import { describe, expect, it } from 'vitest';

import { DISPUTE_OUTCOMES } from '@/db/schema';

import {
  DISPUTE_CHANNEL_DETAIL_LABELS,
  DISPUTE_OUTCOME_LABELS,
  fromKstInputValue,
  labelDisputeStatus,
  outcomeOptions,
  toKstInputValue,
} from './format';

describe('상태 이름', () => {
  it('확인 중이면 "확인 중", 결론이 났으면 결론 종류', () => {
    expect(labelDisputeStatus('open', null)).toBe('확인 중');
    // 결론이 났다고 표시된 예약만 결론 이름. 확인 중이면 결론 값이 있어도, 결론이 났는데 값이 없으면 "확인 중"
    expect(labelDisputeStatus('open', 'no_show_reversed')).toBe('확인 중');
    expect(labelDisputeStatus('resolved', null)).toBe('확인 중');
    expect(labelDisputeStatus('resolved', 'no_show_reversed')).toBe('노쇼 취소(방문으로 바꿈)');
  });

  it('결론 종류 6개 모두 이름이 있다', () => {
    for (const outcome of DISPUTE_OUTCOMES) {
      expect(DISPUTE_OUTCOME_LABELS[outcome], outcome).toBeTruthy();
    }
  });

  it('상세의 경로는 누가 어떻게 남겼는지 풀어서 쓴다(이의제기는 손님만 신청, 11/13 nnoinn)', () => {
    expect(DISPUTE_CHANNEL_DETAIL_LABELS).toEqual({
      app: '앱에서 손님이 직접 접수',
      kakao: '카카오톡 채널로 받아 운영자가 등록',
    });
  });
});

describe('결론 고르기 칸', () => {
  const notes = (...input: Parameters<typeof outcomeOptions>) =>
    Object.fromEntries(outcomeOptions(...input).map(({ value, note }) => [value, note]));
  const VOIDED = '예약 상세의 [예약 무효]로 처리하면 저절로 기록돼요';

  it('노쇼 예약은 무효만 빼고 모두 고를 수 있다. 환불 예외는 보이지 않는다(12/29 nnoinn)', () => {
    expect(outcomeOptions({ visitResult: 'no_show' }, null)).toEqual([
      { value: 'no_show_confirmed', label: '노쇼 확정', note: null },
      { value: 'no_show_reversed', label: '노쇼 취소(방문으로 바꿈)', note: null },
      { value: 'voided', label: '무효', note: VOIDED },
      { value: 'owner_fault_cancel', label: '원장님 사정 취소로 바꿈', note: null },
      { value: 'no_change', label: '바꿀 것 없음', note: null },
    ]);
  });

  it('노쇼가 아니면 노쇼 결론을, 바꿀 수 없는 예약이면 원장님 사정 취소를 이유와 함께 막는다', () => {
    for (const visitResult of ['visited', null] as const) {
      expect(notes({ visitResult }, '손님이 취소한 예약'), String(visitResult)).toEqual({
        no_show_confirmed: '노쇼 예약만',
        no_show_reversed: '노쇼 예약만',
        voided: VOIDED,
        owner_fault_cancel: '손님이 취소한 예약',
        no_change: null,
      });
    }
  });
});

describe('받은 시각 칸(한국 시간)', () => {
  it('지금 시각을 한국 시간 "YYYY-MM-DDTHH:mm"으로 채우고, 서버에는 +09:00을 붙여 넘긴다', () => {
    const at = new Date('2026-11-13T05:07:30.000Z'); // 한국 시간 14:07
    expect(toKstInputValue(at)).toBe('2026-11-13T14:07');
    expect(fromKstInputValue('2026-11-13T14:07')).toBe('2026-11-13T14:07:00+09:00');
    expect(new Date(fromKstInputValue(toKstInputValue(at))!).getTime()).toBe(
      new Date('2026-11-13T05:07:00.000Z').getTime(),
    );
  });

  it('모양이 틀리면 null', () => {
    for (const value of [
      '',
      '2026-11-13',
      '2026-11-13 14:07',
      '2026-11-13T14:07:00',
      'x2026-11-13T14:07',
      '2026-11-13T14:07x',
    ]) {
      expect(fromKstInputValue(value), value).toBeNull();
    }
  });
});
