import { describe, expect, it } from 'vitest';

import type { ExtraOption } from '@/db/schema/shops';

import {
  OPTION_SKIPPED_NOTE,
  OPTION_SKIPPED_REFUNDED_NOTE,
  optionSummaryText,
  reservationOptionLines,
} from './reservation-options';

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

  it('상세 결제 내역은 고른 순서 그대로이고, 원장님이 방문 처리 때 뺀 옵션에만 말을 붙인다', () => {
    expect(reservationOptionLines(PICKED, ['clinic'], true)).toEqual([
      { ...PICKED[0], skippedNote: null },
      { ...PICKED[1], skippedNote: '하지 않음 · 돌려받음' },
    ]);
  });

  it('하지 않은 옵션 환불이 끝나지 않았으면(처리 중이거나 돌려줄 돈이 없음) "하지 않음"만', () => {
    expect(reservationOptionLines(PICKED, ['clinic'], false)[1].skippedNote).toBe('하지 않음');
    expect(OPTION_SKIPPED_REFUNDED_NOTE.startsWith(OPTION_SKIPPED_NOTE)).toBe(true);
  });

  it('뺀 옵션이 없거나 고른 옵션에 없는 id면 아무것도 빼지 않은 것으로 본다', () => {
    expect(reservationOptionLines(PICKED, [], true).every((line) => !line.skippedNote)).toBe(true);
    expect(reservationOptionLines(PICKED, ['gone'], true).every((line) => !line.skippedNote)).toBe(
      true,
    );
  });
});
