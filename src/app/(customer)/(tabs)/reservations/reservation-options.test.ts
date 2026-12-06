import { describe, expect, it } from 'vitest';

import type { ExtraOption } from '@/db/schema/shops';

import { optionSummaryText, reservationOptionLines } from './reservation-options';

const PICKED: ExtraOption[] = [
  { id: 'shoulder', name: '어깨 아래 기장', amount: 5000, group: '기장' },
  { id: 'clinic', name: '클리닉 트리트먼트', amount: 10000 },
];

describe('내 예약의 고른 옵션 (S-111 ②)', () => {
  it('목록 카드에는 고른 옵션 이름을 적은 순서대로 한 줄로 보여 준다', () => {
    expect(optionSummaryText(PICKED)).toBe('옵션 어깨 아래 기장, 클리닉 트리트먼트');
  });

  it('고른 옵션이 없으면 목록 카드에 줄을 그리지 않는다(지금 카드 그대로)', () => {
    expect(optionSummaryText([])).toBeNull();
  });

  it('상세 결제 내역은 고른 순서 그대로이고, 원장님이 방문 처리 때 뺀 옵션만 표시한다', () => {
    expect(reservationOptionLines(PICKED, ['clinic'])).toEqual([
      { ...PICKED[0], skipped: false },
      { ...PICKED[1], skipped: true },
    ]);
  });

  it('뺀 옵션이 없거나 고른 옵션에 없는 id면 아무것도 빼지 않은 것으로 본다', () => {
    expect(reservationOptionLines(PICKED, []).every((line) => !line.skipped)).toBe(true);
    expect(reservationOptionLines(PICKED, ['gone']).every((line) => !line.skipped)).toBe(true);
  });
});
