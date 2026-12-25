// 고객 이름 규칙(AUTH-12, #375). 가입과 내 정보 고치기가 같이 쓴다. 보이지 않는 글자는 눈으로 알 수 없어서 코드 번호로 적는다.

import { describe, expect, it } from 'vitest';

import { CUSTOMER_NAME_MESSAGES, customerNameSchema } from './customer-name';

const problem = (name: string) => customerNameSchema.safeParse(name).error?.issues[0].message;

describe('고객 이름', () => {
  it.each([
    ['한글 채움 글자', '\u3164'],
    ['너비 없는 공백', '\u200b'],
    ['글자 방향 표시', '\u202e'],
    ['점이 없는 점자', '\u2800'],
    ['제어 글자', '\u0000'],
    ['공백과 섞은 것', ' \u3164 \u200b '],
  ])('보이지 않는 글자만 적으면 비운 것과 같다: %s', (_what, name) => {
    expect(problem(name)).toBe(CUSTOMER_NAME_MESSAGES.REQUIRED);
  });

  it('보이는 글자 사이의 보이지 않는 글자만 지우고, 이름 안의 빈칸은 그대로 둔다', () => {
    expect(customerNameSchema.parse('\u200b 홍\u200b길동\u3164 ')).toBe('홍길동');
    expect(customerNameSchema.parse('Anna  Kim')).toBe('Anna  Kim');
  });

  it('보이지 않는 글자를 지운 뒤 30자까지 받는다', () => {
    const longest = '가'.repeat(30);
    expect(customerNameSchema.parse(`\u200b${longest}\u200b`)).toBe(longest);
    expect(problem(`${longest}가`)).toBe(CUSTOMER_NAME_MESSAGES.TOO_LONG);
  });
});
