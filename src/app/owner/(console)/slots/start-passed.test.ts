import { describe, expect, it } from 'vitest';

import { CHOSEN_START_PASSED_MESSAGE, isStartPassedCode, mustRechooseStart } from './start-passed';

const at = (time: string) => new Date(`2026-11-12T${time}+09:00`);
const iso = (time: string) => at(time).toISOString();

describe('등록 화면을 열어 둔 사이 고른 시각이 지났을 때 (SLOT-27, #1034 101번)', () => {
  it('고른 시각이 딱 20분 남은 순간부터 다시 고르게 한다', () => {
    expect(mustRechooseStart(iso('15:00:00'), at('14:39:59'))).toBe(false);
    expect(mustRechooseStart(iso('15:00:00'), at('14:40:00'))).toBe(true);
    expect(mustRechooseStart(iso('15:00:00'), at('17:00:00'))).toBe(true);
    expect(CHOSEN_START_PASSED_MESSAGE).toBe(
      '시작 20분 전이 지나서 고른 시각을 비웠어요. 다시 골라 주세요',
    );
  });

  it('아직 고르지 않았으면 그대로 둔다', () => {
    expect(mustRechooseStart(null, at('17:00:00'))).toBe(false);
  });

  it('고치던 매물의 원래 시각이 지났으면 매물이 마감돼서 비우지 않는다. 저장할 때 서버가 이유를 알려 준다', () => {
    const original = iso('15:00:00');
    expect(mustRechooseStart(original, at('14:40:00'), original)).toBe(false);
    expect(mustRechooseStart(iso('14:00:00'), at('14:50:00'), original)).toBe(false);
    // 더 이른 시각으로 옮기던 중 그 시각만 지났으면 매물은 아직 고칠 수 있다
    expect(mustRechooseStart(iso('14:00:00'), at('13:40:00'), original)).toBe(true);
  });

  it('서버가 지난 시각이거나 20분이 안 남았다고 답해도 다시 고르게 한다', () => {
    expect(isStartPassedCode('PAST')).toBe(true);
    expect(isStartPassedCode('TOO_SOON')).toBe(true);
    expect(isStartPassedCode('TOO_FAR')).toBe(false);
    expect(isStartPassedCode('SLOT_OVERLAP')).toBe(false);
    expect(isStartPassedCode('ALREADY_POSTED')).toBe(false);
  });
});
