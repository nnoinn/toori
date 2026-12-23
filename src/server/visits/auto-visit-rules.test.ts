// 방문 처리를 하지 않은 예약 자동 처리·처리 알림 규칙 (S-405 ②, #829 12/10 nnoinn).

import { describe, expect, it } from 'vitest';

import { AUTO_VISIT_AFTER_HOURS } from '@/server/policy';

import {
  autoVisitAt,
  autoVisitStartCutoff,
  isAutoVisitDue,
  visitPromptDedupeKey,
  visitPromptMessage,
} from './auto-visit-rules';

// 한국 시간 11/1(일) 10:00 시작
const START = new Date('2026-11-01T10:00:00+09:00');
const RESERVATION = '00000000-0000-4000-8000-000000000001';

describe('자동 방문 처리 시각', () => {
  it('서비스 시작 24시간 뒤에 자동 처리한다(🟡 12/10 nnoinn, #829)', () => {
    expect(AUTO_VISIT_AFTER_HOURS).toBe(24);
    expect(autoVisitAt(START)).toEqual(new Date('2026-11-02T10:00:00+09:00'));
  });

  it('시작 + 24시간과 같은 시각부터 차례다(1ms 전은 아직)', () => {
    const due = new Date('2026-11-02T10:00:00+09:00');
    expect(isAutoVisitDue(START, due)).toBe(true);
    expect(isAutoVisitDue(START, new Date(due.getTime() - 1))).toBe(false);
    expect(autoVisitStartCutoff(due)).toEqual(START);
  });

  it('점검으로 원장님이 처리할 수 없던 시간만큼 늦춘다(A-117, OPS-33, 12/23 nnoinn)', () => {
    const periods = [
      {
        startsAt: new Date('2026-11-02T02:00:00+09:00'),
        endsAt: new Date('2026-11-02T04:00:00+09:00'),
      },
    ];
    const due = new Date('2026-11-02T12:00:00+09:00');
    expect(autoVisitAt(START, periods)).toEqual(due);
    expect(autoVisitStartCutoff(due, periods)).toEqual(START);
    expect(autoVisitStartCutoff(new Date(due.getTime() - 1), periods) < START).toBe(true);
  });
});

describe('방문 처리 알림', () => {
  it('예약마다 한 번만 보낸다', () => {
    expect(visitPromptDedupeKey(RESERVATION)).toBe(
      'reservation.visit_prompt:owner:00000000-0000-4000-8000-000000000001',
    );
  });

  it('문구에 서비스와 시작 시각, 자동 처리 시각을 적고 누르면 원장님 예약 상세가 열린다(🟡)', () => {
    expect(
      visitPromptMessage({ reservationId: RESERVATION, menuName: '여성 커트', startAt: START }),
    ).toEqual({
      title: '방문 처리해 주세요',
      body: '여성 커트 · 11/1(일) 10:00 예약이에요. 11/2(월) 10:00에 방문 완료로 처리돼요',
      url: '/owner/reservations/00000000-0000-4000-8000-000000000001',
    });
  });
});
