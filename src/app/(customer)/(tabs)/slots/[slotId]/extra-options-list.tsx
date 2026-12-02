import { cn } from 'cn';

import type { ExtraOption } from '@/db/schema/shops';

import {
  EXTRA_OPTION_GROUP_HINT,
  EXTRA_OPTIONS_NO_DISCOUNT,
  EXTRA_OPTIONS_TITLE,
  extraOptionAmountText,
  extraOptionBlocks,
} from './extra-options';

/**
 * 추가 요금 옵션 상자(S-111 ①). 매물 상세의 가격 바로 아래에 둔다. 옵션이 없으면 그리지 않는다.
 * 하나만 고르기 묶음은 묶음 이름 아래에 모으고 "하나만 고를 수 있어요"를 붙인다(#658).
 * 고르기·결제는 3-B(S-111 ②) 예약 확인 화면에서 한다. 여기서는 보여 주기만 한다
 */
export function ExtraOptionsList({
  options,
  className,
}: {
  options: readonly ExtraOption[];
  className?: string;
}) {
  const blocks = extraOptionBlocks(options);
  if (blocks.length === 0) return null;
  return (
    <section
      aria-label={EXTRA_OPTIONS_TITLE}
      className={cn('flex flex-col gap-2 rounded-xl bg-muted/60 p-3 text-sm', className)}
    >
      <p className="flex flex-wrap items-baseline gap-x-1.5">
        <span className="font-medium">{EXTRA_OPTIONS_TITLE}</span>
        <span className="text-xs text-muted-foreground">{EXTRA_OPTIONS_NO_DISCOUNT}</span>
      </p>
      {blocks.map((block, index) => (
        <div key={`${block.group ?? ''}:${index}`} className="flex flex-col gap-1">
          {block.group ? (
            <p className="text-xs text-muted-foreground">
              {block.group} · {EXTRA_OPTION_GROUP_HINT}
            </p>
          ) : null}
          <ul className={cn('flex flex-col gap-1', block.group && 'pl-2')}>
            {block.options.map((option) => (
              <li key={option.id} className="flex items-baseline justify-between gap-3">
                <span className="min-w-0">{option.name}</span>
                <span className="shrink-0 tabular-nums">
                  {extraOptionAmountText(option.amount)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
}
