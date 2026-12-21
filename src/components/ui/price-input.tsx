'use client';

import * as React from 'react';
import { cn } from 'cn';

import { DigitInput } from './digit-input';
import { formatPrice, parsePrice, PRICE_INPUT_RULE } from './price-input-rules';

type PriceInputProps = Omit<
  React.ComponentProps<'input'>,
  'value' | 'defaultValue' | 'onChange' | 'type'
> & {
  /** 금액(원). 비었으면 null */
  value: number | null;
  onValueChange: (won: number | null) => void;
};

/**
 * 금액 입력칸(C-206 가격 필터, C-604 조건 알림, 12/19 회의). 숫자만 받고 천 단위 쉼표를 넣으며, 오른쪽에 '원'이 보인다.
 * 폰에서는 숫자 키패드가 뜬다. 값은 숫자로 주고받고, 비웠거나 0만 적으면 null이다.
 * className은 칸 전체(입력칸 + '원')의 폭을 정한다
 */
export function PriceInput({ value, onValueChange, onBlur, className, ...props }: PriceInputProps) {
  const [typed, setTyped] = React.useState('');
  // 치는 중인 글자는 지금 값과 맞을 때만 쓴다('0,000'처럼 고치는 중인 모양이 남는다).
  // 밖에서 값을 바꾸면(초기화 등) 그 값을 보여 준다
  const text = parsePrice(typed) === value ? typed : formatPrice(value);

  return (
    <span className={cn('relative block', className)}>
      <DigitInput
        {...props}
        // 폰: 누르는 칸 40px, 글자 16px(아이폰은 이보다 작은 글자 칸을 누르면 화면을 확대한다)
        className="pr-8 tabular-nums max-md:h-10 max-md:text-base"
        rule={PRICE_INPUT_RULE}
        value={text}
        onValueChange={(next) => {
          setTyped(next);
          onValueChange(parsePrice(next));
        }}
        onBlur={(event) => {
          setTyped(formatPrice(value));
          onBlur?.(event);
        }}
      />
      <span
        aria-hidden
        className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-sm text-muted-foreground"
      >
        원
      </span>
    </span>
  );
}
