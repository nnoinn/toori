// 원장님 메뉴 수정 화면 옆 미리보기(#839)도 이 부품을 그대로 쓰도록 손님 화면 폴더 밖에 둔다. 그리는 부분만 있고,
// 옵션 글자 규칙(extra-options.ts)은 결제·내 예약 화면도 같이 써서 손님 화면 폴더(slots/[slotId]/)에 있다.
import { cn } from 'cn';
import { useId } from 'react';

import type { ExtraOption } from '@/db/schema/shops';

import {
  EXTRA_OPTIONS_TITLE,
  extraOptionAmountText,
  extraOptionBlocks,
} from '@/app/(customer)/(tabs)/slots/[slotId]/extra-options';

/**
 * 추가 요금 옵션 상자(S-111 ①). 매물 상세의 가격 바로 아래에 둔다. 옵션이 없으면 그리지 않는다.
 * 하나만 고르기 묶음은 묶음 이름 아래에 모으고, 묶음 줄에는 묶음 이름만 쓴다(12/6 nnoinn, #711 리뷰).
 * 고르기·결제는 3-B(S-111 ②) 예약 확인 화면에서 한다. 여기서는 보여 주기만 한다.
 * 화면 읽기 프로그램이 묶음 이름과 그 아래 목록을 같이 읽게 목록에 묶음 이름을 이어 둔다(aria-labelledby).
 * 샵 프로필 메뉴판처럼 접는 칸 제목("추가 요금 옵션 2개")이 위에 있으면 showTitle={false}로 상자 제목을 뺀다
 */
export function ExtraOptionsList({
  options,
  showTitle = true,
  className,
}: {
  options: readonly ExtraOption[];
  /** 상자 제목("추가 요금 옵션")을 보일지. 기본은 보인다 */
  showTitle?: boolean;
  className?: string;
}) {
  const idPrefix = useId();
  const blocks = extraOptionBlocks(options);
  if (blocks.length === 0) return null;
  return (
    <section
      aria-label={EXTRA_OPTIONS_TITLE}
      className={cn('flex flex-col gap-2 rounded-xl bg-muted/60 p-3 text-sm', className)}
    >
      {showTitle ? <p className="font-medium">{EXTRA_OPTIONS_TITLE}</p> : null}
      {blocks.map((block, index) => {
        const groupId = block.group ? `${idPrefix}-group-${index}` : undefined;
        return (
          <div key={`${block.group ?? ''}:${index}`} className="flex flex-col gap-1">
            {block.group ? (
              <p id={groupId} className="text-xs text-muted-foreground">
                {block.group}
              </p>
            ) : null}
            <ul
              aria-labelledby={groupId}
              className={cn('flex flex-col gap-1', block.group && 'pl-2')}
            >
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
        );
      })}
    </section>
  );
}
