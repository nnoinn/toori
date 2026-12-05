import { describe, expect, it } from 'vitest';

import type { ExtraOption } from '@/db/schema/shops';

import {
  EXTRA_OPTION_GROUP_HINT,
  EXTRA_OPTIONS_HINT,
  EXTRA_OPTIONS_NO_DISCOUNT,
  EXTRA_OPTIONS_TITLE,
  extraOptionAmountText,
  extraOptionBlocks,
} from './extra-options';

// 추가 요금 옵션 보이기(S-111 ①, #658): 적은 순서 그대로, 이어진 같은 묶음 줄을 모은다
const option = (id: string, name: string, amount: number, group?: string): ExtraOption => ({
  id,
  name,
  amount,
  ...(group === undefined ? {} : { group }),
});

describe('추가 요금 옵션 묶기 (S-111 ①)', () => {
  it('옵션이 없으면 빈 목록(상자를 그리지 않는다)', () => {
    expect(extraOptionBlocks([])).toEqual([]);
  });

  it('이어진 같은 묶음 줄은 묶음 이름 아래 하나로, 묶음 없는 줄은 이어진 것끼리 한 덩어리로, 적은 순서 그대로', () => {
    const shoulder = option('a', '어깨 아래 기장', 5000, '기장');
    const chest = option('b', '가슴 아래 기장', 10000, '기장');
    const care = option('c', '손상모 케어', 10000);
    const scalp = option('d', '두피 스케일링', 15000);
    expect(extraOptionBlocks([shoulder, chest, care, scalp])).toEqual([
      { group: '기장', options: [shoulder, chest] },
      { group: null, options: [care, scalp] },
    ]);
    expect(extraOptionBlocks([care, shoulder, chest])).toEqual([
      { group: null, options: [care] },
      { group: '기장', options: [shoulder, chest] },
    ]);
  });

  it('묶음이 다르면 다른 덩어리, 같은 묶음이 떨어져 있으면 순서를 지켜 따로 보인다', () => {
    const long = option('a', '어깨 아래 기장', 5000, '기장');
    const thick = option('b', '숱 많음', 5000, '숱');
    const longer = option('c', '가슴 아래 기장', 10000, '기장');
    expect(extraOptionBlocks([long, thick, longer])).toEqual([
      { group: '기장', options: [long] },
      { group: '숱', options: [thick] },
      { group: '기장', options: [longer] },
    ]);
  });

  it('묶음 이름이 비었거나 공백뿐이면 묶음 없는 줄로 본다', () => {
    const blank = option('a', '손상모 케어', 10000, '');
    const spaces = option('b', '두피 스케일링', 15000, '  ');
    expect(extraOptionBlocks([blank, spaces])).toEqual([{ group: null, options: [blank, spaces] }]);
  });

  it('상자 문구: 제목과 "할인 없이 정가예요"(12/2 정찬형), 묶음 안내 "하나만 고를 수 있어요"(#658)', () => {
    expect(EXTRA_OPTIONS_TITLE).toBe('추가 요금 옵션');
    expect(EXTRA_OPTIONS_NO_DISCOUNT).toBe('할인 없이 정가예요');
    expect(EXTRA_OPTION_GROUP_HINT).toBe('하나만 고를 수 있어요');
    // 시간대 상세에서 고르지 않은 서비스의 작은 표시(12/2 정찬형)
    expect(EXTRA_OPTIONS_HINT).toBe('추가 요금 있음');
  });

  it('금액은 "+5,000원"처럼 할인 없이 적은 금액 그대로', () => {
    expect(extraOptionAmountText(5000)).toBe('+5,000원');
    expect(extraOptionAmountText(1000000)).toBe('+1,000,000원');
  });
});
