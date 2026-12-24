import { describe, expect, it } from 'vitest';

import { editDigitInput } from '@/lib/digit-input';

import { formatPrice, parsePrice, PRICE_INPUT_RULE } from './price-input-rules';

/** 칸에 글자가 바뀐 뒤 보이는 모양과 커서 자리 */
const edit = (prev: string, raw: string, caret = raw.length) =>
  editDigitInput(PRICE_INPUT_RULE, prev, raw, caret);

describe('금액 입력칸', () => {
  it('치는 대로 천 단위 쉼표를 넣고 숫자만 받는다', () => {
    expect(edit('', '5').value).toBe('5');
    expect(edit('500', '5000').value).toBe('5,000');
    expect(edit('5,000', '5,0000').value).toBe('50,000');
    expect(edit('100,000', '100,0000').value).toBe('1,000,000');
    expect(edit('5,000', '5,000원').value).toBe('5,000');
    expect(edit('', '3만').value).toBe('3');
  });

  it('붙여 넣은 금액도 같은 모양이 되고, 7자리까지만 받는다', () => {
    expect(edit('', '25000').value).toBe('25,000');
    expect(edit('', ' 25,000원 ').value).toBe('25,000');
    expect(edit('9,999,999', '9,999,9999').value).toBe('9,999,999');
  });

  it('첫 숫자를 지우고 다시 쳐도 뒤 숫자가 남는다(20,000 → 30,000)', () => {
    const cleared = edit('20,000', '0,000', 0);
    expect(cleared).toEqual({ value: '0,000', caret: 0 });
    expect(edit(cleared.value, '30,000', 1)).toEqual({ value: '30,000', caret: 1 });
  });

  it('쉼표 뒤에서 지우면 쉼표 앞 숫자를 지운다', () => {
    // 20,|000에서 지우기 → 브라우저는 쉼표만 지운 20|000을 준다
    expect(edit('20,000', '20000', 2)).toEqual({ value: '2,000', caret: 1 });
  });

  it('칸의 글자를 원으로 읽는다. 비었거나 0뿐이면 값이 없다', () => {
    expect(parsePrice('20,000')).toBe(20000);
    expect(parsePrice('00,500')).toBe(500);
    expect(parsePrice('')).toBeNull();
    expect(parsePrice('0')).toBeNull();
    expect(parsePrice('0,000')).toBeNull();
  });

  it('금액을 칸의 글자로 쓴다. 값이 없으면 빈칸', () => {
    expect(formatPrice(20000)).toBe('20,000');
    expect(formatPrice(500)).toBe('500');
    expect(formatPrice(1000000)).toBe('1,000,000');
    expect(formatPrice(null)).toBe('');
  });
});
