import { describe, expect, it } from 'vitest';

import type { ActiveHold } from '@/server/payments/types';

import { HOLD_SWITCH_TEXT, holdSwitchStep } from './hold-switch';

// 기댓값 출처: docs/stage3-spec.md C-404 "다른 매물을 결제 중일 때 [예약하기]"(12/6 nnoinn, #617 댓글 2번).
// 단추 이름 [그만두기]·[취소 후 예약하기]는 nnoinn이 정한 그대로, 제목·설명은 12/8 정찬형 승인
const HELD: ActiveHold = {
  slotId: '00000000-0000-4000-8000-000000000001',
  holdExpiresAt: '2026-12-08T05:10:00.000Z',
  serverNow: '2026-12-08T05:02:00.000Z',
  shopName: '안산 헤어',
  menuName: '여성 커트',
  startAt: '2026-12-09T05:00:00.000Z',
};

describe('다른 매물을 결제 중일 때 [예약하기]의 고르는 창 문구', () => {
  it('제목·설명과 단추 [그만두기]·[취소 후 예약하기]', () => {
    expect(HOLD_SWITCH_TEXT).toEqual({
      title: '결제 중인 매물이 있어요',
      description: '결제 중인 매물을 취소하고 이 매물을 예약할까요?',
      keep: '그만두기',
      switch: '취소 후 예약하기',
      switching: '예약하는 중…',
      releaseFailed: '취소하지 못했어요. 잠시 후 다시 시도해 주세요',
    });
  });
});

describe('다른 매물을 결제 중이라 막힌 뒤 할 일(holdSwitchStep)', () => {
  it('지금 결제 중인 매물이 있으면 그 매물을 적은 고르는 창을 연다', () => {
    expect(holdSwitchStep(HELD, false)).toEqual({ kind: 'ask', held: HELD });
    // 한 번 다시 한 뒤에도 결제 중인 매물이 있으면 창을 연다(그 사이 다른 매물을 잡은 경우)
    expect(holdSwitchStep(HELD, true)).toEqual({ kind: 'ask', held: HELD });
  });

  it('그 사이 결제 중인 매물이 끝났으면 창 없이 한 번만 다시 예약한다', () => {
    expect(holdSwitchStep(null, false)).toEqual({ kind: 'retry' });
  });

  it('다시 해도 막혔는데 결제 중인 매물을 읽지 못하면 되풀이하지 않고 받은 이유를 보여 준다', () => {
    expect(holdSwitchStep(null, true)).toEqual({ kind: 'message' });
  });
});
