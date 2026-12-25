// 광고 연결 링크 확인(A-110). 기댓값의 근거: #751 본문(https만). 저장·누르기·운영자 광고 창의 [링크 확인]이 같은 함수를 쓴다(#1078)

import { describe, expect, it } from 'vitest';

import { isSafeAdLink } from './link';

describe('광고 주소로 보내도 되는지 (https만)', () => {
  it.each([
    ['https://example.com/event?x=1', true],
    ['https://example.com', true],
    ['http://example.com', false],
    ['javascript:alert(1)', false],
    ['//example.com', false],
    ['/owner', false],
    ['https://user:pass@example.com', false],
    ['https://user@example.com', false],
    ['아무 글', false],
  ])('%s → %s', (url, expected) => {
    expect(isSafeAdLink(url)).toBe(expected);
  });
});
