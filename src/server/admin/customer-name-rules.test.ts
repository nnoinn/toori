// 사유에 손님 이름이 들어 있는지 (#1248, OPS-63). 처리 기록은 지울 수 없어서 이름을 남기지 않는다(1/1 #1248 댓글).

import { describe, expect, it } from 'vitest';

import { reasonHasName } from './customer-name-rules';

const NAMES = ['김하나', '김두리'];

describe('사유에 손님 이름이 들어 있는지', () => {
  it.each([
    ['고치기 전 이름', '김하나 님이 개명했다고 문의함'],
    ['고친 뒤 이름', '개명해서 김두리로 바꿈'],
    ['띄어 적은 이름', '김 두 리 님 개명'],
    ['사유가 이름뿐', '김하나'],
  ])('이름이 들어 있으면 안다: %s', (_what, reason) => {
    expect(reasonHasName(reason, NAMES)).toBe(true);
  });

  it('영어 이름은 대소문자와 띄어쓰기가 달라도 같은 이름으로 본다', () => {
    expect(reasonHasName('ANNAKIM 님이 요청', ['Anna  Kim'])).toBe(true);
  });

  it('이름이 없는 사유는 그대로 쓸 수 있다', () => {
    expect(reasonHasName('개명했다고 문의로 요청함', NAMES)).toBe(false);
  });

  it('두 글자 이름부터 찾고, 한 글자 이름은 찾지 않는다', () => {
    expect(reasonHasName('이설 님이 개명함', ['이설'])).toBe(true);
    expect(reasonHasName('이름을 잘못 적었다고 문의함', ['이'])).toBe(false);
  });
});
