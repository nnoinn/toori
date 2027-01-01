import { describe, expect, it } from 'vitest';

import {
  canRelist,
  mustReadRelistAgain,
  RELIST_MESSAGES,
  relistDraftMessage,
  relistProblem,
} from './relist';

const startAt = new Date('2026-11-01T14:00:00+09:00');
// 시작까지 20분 1초 남은 시각. 20분 이하로 남으면 재등록할 수 없다(#931)
const before = new Date('2026-11-01T13:39:59+09:00');
const cancelled = { status: 'cancelled', startAt, relistedSlotId: null } as const;

describe('취소 시간대 재등록 (O13, S-408)', () => {
  it('취소됐고 시작 20분 전이 오지 않았고 아직 재등록하지 않은 매물만 재등록할 수 있다', () => {
    expect(relistProblem(cancelled, before)).toBeNull();
    expect(canRelist(cancelled, before)).toBe(true);
  });

  it('취소가 아니면, 이미 재등록했으면, 시작 시각이 되었으면 막는다', () => {
    expect(relistProblem({ ...cancelled, status: 'published' }, before)).toBe('NOT_CANCELLED');
    expect(relistProblem({ ...cancelled, status: 'closed' }, before)).toBe('NOT_CANCELLED');
    expect(relistProblem({ ...cancelled, relistedSlotId: 'slot-2' }, before)).toBe(
      'ALREADY_RELISTED',
    );
    // 나중에 [예]를 누른 사람에게 보이는 문구(S-415, MEMBER-17)
    expect(RELIST_MESSAGES.ALREADY_RELISTED).toBe('이미 다시 올렸어요');
    // 시작 시각과 같으면 지난 것으로 본다(등록과 같은 기준)
    expect(relistProblem(cancelled, startAt)).toBe('START_PASSED');
    expect(canRelist(cancelled, startAt)).toBe(false);
  });

  it('시작까지 20분 이하로 남았으면 등록과 같은 문구로 막는다(#931)', () => {
    const exact = new Date('2026-11-01T13:40:00+09:00');
    expect(relistProblem(cancelled, exact)).toBe('TOO_SOON');
    expect(canRelist(cancelled, exact)).toBe(false);
    expect(relistProblem(cancelled, new Date('2026-11-01T13:59:59+09:00'))).toBe('TOO_SOON');
    expect(RELIST_MESSAGES.TOO_SOON).toBe('시작 20분 전까지 올릴 수 있어요');
  });

  it('메뉴를 숨겨 등록 확인이 막으면 새로 올리라고 안내하고, 다른 이유는 그 문구 그대로', () => {
    expect(relistDraftMessage('MENU_NOT_FOUND', '메뉴를 다시 골라 주세요')).toContain(
      '매물 등록에서 새로 올려 주세요',
    );
    expect(relistDraftMessage('SLOT_OVERLAP', '같은 시간에 이미 올린 매물이 있어요')).toBe(
      '같은 시간에 이미 올린 매물이 있어요',
    );
  });

  it('화면을 연 사이 올릴 수 없게 됐으면 화면을 새로 읽는다(SLOT-29, #1034 109번)', () => {
    for (const code of [
      // 다른 사람이 먼저 올렸거나 시작이 가까워졌다
      'ALREADY_RELISTED',
      'NOT_CANCELLED',
      'SLOT_NOT_FOUND',
      'START_PASSED',
      'TOO_SOON',
      // 같은 시간에 새 매물을 올렸거나 메뉴·영업시간을 바꿨다
      'SLOT_OVERLAP',
      'MENU_NOT_FOUND',
      'MENU_CHANGED',
      'CLOSED_DAY',
      // 운영자가 게시를 멈췄거나 업종을 바꿔 다시 심사를 받는다
      'PUBLISH_PAUSED',
      'SHOP_NOT_APPROVED',
    ]) {
      expect(mustReadRelistAgain(code), code).toBe(true);
    }
  });

  it('로그인이나 계정 때문에 막혔으면 까닭이 사라지지 않게 화면을 그대로 둔다', () => {
    for (const code of ['UNAUTHENTICATED', 'WRONG_MODE', 'FORBIDDEN', 'NO_SHOP']) {
      expect(mustReadRelistAgain(code), code).toBe(false);
    }
  });
});
