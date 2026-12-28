import { cn } from 'cn';

import { formatWon } from '@/lib/format';

type PriceProps = {
  /** 정가(원) */
  listPrice: number;
  /** 할인가(원). 서버가 계산한 값을 그대로 넘긴다 */
  salePrice: number;
  /** 할인율(%). 예: 30 */
  discountRate: number;
  size?: 'sm' | 'md';
  className?: string;
};

/**
 * 가격 표시: "30% 23,450원 ~~33,500원~~". 금액은 계산하지 않고 받은 값만 보여준다.
 * 자리가 좁으면 금액이 통째로 아랫줄로 간다. 사파리 27은 낱말을 묶어 두어도(keep-all) 쉼표 뒤에서 줄을 바꿔서
 * 정가가 "33," / "500원"으로 꺾였다. 그래서 금액 안에서는 줄을 바꾸지 않게 한다(whitespace-nowrap, 12/28)
 */
export function Price({ listPrice, salePrice, discountRate, size = 'md', className }: PriceProps) {
  return (
    <span
      className={cn('inline-flex flex-wrap items-baseline gap-x-1.5 whitespace-nowrap', className)}
    >
      <span className={cn('font-bold text-sale', size === 'md' ? 'text-lg' : 'text-base')}>
        {discountRate}%
      </span>
      <span className={cn('font-bold', size === 'md' ? 'text-lg' : 'text-base')}>
        {formatWon(salePrice)}
      </span>
      <span className="text-xs text-muted-foreground line-through">
        <span className="sr-only">정가 </span>
        {formatWon(listPrice)}
      </span>
    </span>
  );
}
