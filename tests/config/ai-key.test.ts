// AI 비용 안전장치(11/30 nnoinn): 자동 테스트는 진짜 AI(Claude API)를 부르지 않는다. vitest.config.mts가 키를 비운다
import { describe, expect, it } from 'vitest';

describe('자동 테스트의 AI 키', () => {
  it('ANTHROPIC_API_KEY는 늘 빈 값이다(.env.local이나 셸에 키가 있어도)', () => {
    expect(process.env.ANTHROPIC_API_KEY).toBe('');
  });
});
