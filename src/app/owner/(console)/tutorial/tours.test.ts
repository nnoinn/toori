import { describe, expect, it } from 'vitest';

import { PUBLISH_WINDOW_HOURS } from '@/server/policy';

import {
  availableSteps,
  BUBBLE_ROOM,
  bubblePlace,
  dropGoneSteps,
  isTourKey,
  TOUR_KEYS,
  TOURS,
} from './tours';

// 원장님 튜토리얼 화면별 말풍선(S-412): 매물 등록·시간대 매물·예약 상세(부분 마감은 S-210 때)

describe('원장님 튜토리얼 말풍선 (S-412)', () => {
  it('화면은 매물 등록(한 시술·시간대)과 예약 상세다', () => {
    expect(TOUR_KEYS).toEqual(['slot_single', 'slot_window', 'reservation_detail']);
  });

  it('한 화면 안에서 말풍선이 붙는 칸은 겹치지 않는다', () => {
    for (const key of TOUR_KEYS) {
      const targets = TOURS[key].map((step) => step.target);
      expect(new Set(targets).size, key).toBe(targets.length);
    }
  });

  it('게시 시각 안내는 정책 값(게시 48시간 전, S-204)으로 쓴다', () => {
    const steps = TOURS.slot_single.find((step) => step.target === 'slot-steps');
    expect(steps?.body).toContain(`시작 ${PUBLISH_WINDOW_HOURS}시간 전부터`);
  });

  it('지금 화면에 보이는 칸만 순서를 지켜 남긴다', () => {
    const shown = new Set(['reservation-header', 'reservation-cancel', 'reservation-booker']);
    expect(
      availableSteps(TOURS.reservation_detail, (target) => shown.has(target)).map((s) => s.target),
    ).toEqual(['reservation-header', 'reservation-cancel', 'reservation-booker']);
    expect(availableSteps(TOURS.slot_window, () => false)).toEqual([]);
  });

  it('화면을 쓰다가 설명하는 칸이 없어지면 그 단계만 빼고 다음 단계로 넘어간다(12/21 회의)', () => {
    const steps = ['header', 'visit', 'cancel', 'booker'];
    const keep = (shown: string[]) => (step: string) => (shown.includes(step) ? step : null);
    // 2번째(방문 완료·노쇼)를 보다가 처리해서 그 칸과 취소 칸이 없어지면 다음은 예약자 연락처다
    expect(dropGoneSteps(steps, 1, keep(['header', 'booker']))).toEqual(['header', 'booker']);
    // 이미 본 앞 단계는 없어져도 남겨서 지금 순서(1)가 밀리지 않는다
    expect(dropGoneSteps(steps, 1, keep(['cancel', 'booker']))[1]).toBe('cancel');
    // 마지막 칸이 없어지면 남은 단계가 없다(말풍선을 끝낸다)
    expect(dropGoneSteps(steps, 3, keep(['header', 'visit', 'cancel']))).toHaveLength(3);
    // 칸이 새로 그려졌으면 새 칸으로 바꾼다
    expect(dropGoneSteps(steps, 1, (step) => `새 ${step}`)).toEqual([
      'header',
      '새 visit',
      '새 cancel',
      '새 booker',
    ]);
  });

  it('칸 오른쪽에 말풍선 자리가 없으면 칸 위 오른쪽 끝에 띄운다(#1034 133번)', () => {
    const right = TOURS.slot_single.find((step) => step.target === 'slot-steps')!;
    expect(right.side).toBe('right');
    expect(bubblePlace(right, BUBBLE_ROOM)).toEqual({ side: 'right', align: 'start' });
    expect(bubblePlace(right, BUBBLE_ROOM - 1)).toEqual({ side: 'top', align: 'end' });
  });

  it('위나 아래에 띄우는 말풍선은 오른쪽 자리와 상관없이 정한 자리에 띄운다', () => {
    for (const room of [0, BUBBLE_ROOM]) {
      expect(bubblePlace({ side: 'top', align: 'end' }, room)).toEqual({
        side: 'top',
        align: 'end',
      });
      expect(bubblePlace({}, room), '정하지 않으면 바로 아래 왼쪽 끝').toEqual({
        side: 'bottom',
        align: 'start',
      });
    }
  });

  it('말풍선 이름인지', () => {
    expect(isTourKey('slot_single')).toBe(true);
    expect(isTourKey('partial_close')).toBe(false);
    expect(isTourKey(1)).toBe(false);
  });
});
