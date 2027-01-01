// 운영자 예약 상세 "방문·노쇼" 칸 (#373 ③, 11/16).

import { describe, expect, it } from 'vitest';

import { visitPanel } from './visit-panel';

const START = new Date('2026-11-16T06:00:00.000Z');
const RECORDED = new Date('2026-11-16T07:30:00.000Z');
const base = {
  status: 'confirmed' as const,
  visitResult: null,
  visitRecordedAt: null,
  visitAuto: false,
  startAt: START,
  disputeOpen: false,
  settlementBundled: false,
};

describe('방문·노쇼 칸', () => {
  it('시작 전이면 시작 시각부터, 딱 시작 시각부터 대신 처리할 수 있다', () => {
    expect(visitPanel(base, new Date(START.getTime() - 1))).toEqual({
      kind: 'before_start',
      startAt: START,
    });
    // 처리 전이면 시작 24시간 뒤 자동 처리 시각을 같이 준다(#829)
    expect(visitPanel(base, START)).toEqual({
      kind: 'can_record',
      autoAt: new Date('2026-11-17T06:00:00.000Z'),
    });
    // 그사이 점검이 2시간 있으면 그만큼 늦어진다(A-117, 12/23)
    const pause = {
      startsAt: new Date(START.getTime() + 60 * 60 * 1000),
      endsAt: new Date(START.getTime() + 3 * 60 * 60 * 1000),
    };
    expect(visitPanel(base, START, [pause])).toEqual({
      kind: 'can_record',
      autoAt: new Date('2026-11-17T08:00:00.000Z'),
    });
  });

  it('취소된 예약은 처리하지 않는다', () => {
    expect(visitPanel({ ...base, status: 'cancelled' }, RECORDED)).toEqual({
      kind: 'cancelled',
      before: null,
    });
  });

  it('방문·노쇼로 처리한 뒤 원장님 사정 취소로 바꾼 예약은 되돌리기 없이 그 기록만 보여 준다(A-104)', () => {
    for (const result of ['visited', 'no_show'] as const) {
      expect(
        visitPanel(
          { ...base, status: 'cancelled', visitResult: result, visitRecordedAt: RECORDED },
          RECORDED,
        ),
        result,
      ).toEqual({ kind: 'cancelled', before: { result, recordedAt: RECORDED } });
    }
  });

  it('방문 결과 없이 이용 완료로 남은 예전 예약은 다시 처리하지 않는다', () => {
    expect(visitPanel({ ...base, status: 'completed' }, RECORDED)).toEqual({
      kind: 'cancelled',
      before: null,
    });
  });

  it('방문 완료는 처리 시각과 자동 처리인지를 보여 준다(#829)', () => {
    const visited = {
      ...base,
      status: 'completed' as const,
      visitResult: 'visited' as const,
      visitRecordedAt: RECORDED,
    };
    expect(visitPanel(visited, RECORDED)).toEqual({
      kind: 'visited',
      recordedAt: RECORDED,
      auto: false,
    });
    expect(visitPanel({ ...visited, visitAuto: true }, RECORDED)).toEqual({
      kind: 'visited',
      recordedAt: RECORDED,
      auto: true,
    });
  });

  it('노쇼는 되돌릴 수 있고, 이의제기가 확인 중이면(먼저) 또는 정산에 묶였으면 막는다', () => {
    const noShow = {
      ...base,
      status: 'completed' as const,
      visitResult: 'no_show' as const,
      visitRecordedAt: RECORDED,
    };
    expect(visitPanel(noShow, RECORDED)).toEqual({
      kind: 'no_show',
      recordedAt: RECORDED,
      reverseBlock: null,
    });
    expect(visitPanel({ ...noShow, settlementBundled: true }, RECORDED)).toMatchObject({
      reverseBlock: 'SETTLEMENT_BUNDLED',
    });
    expect(
      visitPanel({ ...noShow, disputeOpen: true, settlementBundled: true }, RECORDED),
    ).toMatchObject({ reverseBlock: 'DISPUTE_OPEN' });
  });
});
