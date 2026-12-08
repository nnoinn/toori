import { describe, expect, it } from 'vitest';

import { windowDesignerText } from './window-designers';

// 시간대 카드의 디자이너 이름(S-110, 11/29 공지 🟡 "A 외 1명")
describe('시간대 카드 디자이너 이름 (S-110)', () => {
  it('한 명이면 그 이름, 여럿이면 첫 이름과 나머지 사람 수', () => {
    expect(windowDesignerText(['지수'])).toBe('지수');
    expect(windowDesignerText(['지수', '민지'])).toBe('지수 외 1명');
    expect(windowDesignerText(['지수', '민지', '하늘'])).toBe('지수 외 2명');
  });

  it('이름이 없으면(모두 빈 서비스) 보이지 않는다', () => {
    expect(windowDesignerText([])).toBeNull();
  });
});
