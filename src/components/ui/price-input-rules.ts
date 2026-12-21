// 금액 입력칸(PriceInput)의 규칙. 화면 없이 테스트한다.
// 숫자만 받고 천 단위 쉼표를 넣는다. 비었거나 0만 적은 칸은 값이 없다(null).

import type { DigitInputRule } from '@/lib/digit-input';

/** 받는 자릿수. 9,999,999원까지라 메뉴 정가 상한(100만 원)보다 넉넉하다 */
export const PRICE_INPUT_DIGITS = 7;

/**
 * 치는 동안의 모양. 앞자리 0도 그대로 둔다: 20,000의 2를 지우고 3을 치면 '0,000'을 거쳐 30,000이 된다
 * (여기서 0을 지우면 남은 숫자가 모두 사라진다). 칸을 떠날 때 formatPrice로 다시 맞춘다
 */
export const PRICE_INPUT_RULE: DigitInputRule = {
  format: (digits) => digits.replace(/\B(?=(\d{3})+$)/g, ','),
  maxDigits: () => PRICE_INPUT_DIGITS,
};

/** 칸의 글자 → 금액(원). 비었거나 0이면 null */
export function parsePrice(text: string): number | null {
  return Number(text.replace(/\D/g, '')) || null;
}

/** 금액(원) → 칸의 글자. 예: 20000 → '20,000', null → '' */
export function formatPrice(won: number | null): string {
  return won === null ? '' : won.toLocaleString('ko-KR');
}
