'use client';

import { useId } from 'react';
import { cn } from 'cn';

import {
  EXTRA_OPTIONS_TITLE,
  extraOptionAmountText,
  extraOptionBlocks,
} from '@/app/(customer)/(tabs)/slots/[slotId]/extra-options';
import { NO_RESTORE } from '@/app/(customer)/no-restore';
import type { ExtraOption } from '@/db/schema/shops';

import { NO_OPTION_LABEL, OPTION_GROUP_HINT, OPTIONS_NO_DISCOUNT } from './checkout-texts';
import { pickedIdInGroup, pickInGroup, toggleOption } from './option-pick';

const ROW = 'flex items-center gap-3 text-sm max-md:min-h-10';
const INPUT = 'size-4 shrink-0 accent-primary';

/**
 * 예약 확인의 추가 요금 옵션 고르기(S-111 ②, C-401). 매물에 옵션이 없으면 그리지 않는다.
 * 원장님이 적은 순서 그대로, 하나만 고르기 묶음은 라디오('고르지 않음' + 옵션), 묶음 밖 옵션은 체크박스다.
 * 고를 때마다 부모가 서버(previewCheckoutAmount)에서 금액을 다시 받는다. 화면은 금액을 계산하지 않는다
 */
export function ExtraOptionPicker({
  options,
  selectedIds,
  disabled,
  onChange,
}: {
  options: readonly ExtraOption[];
  /** 고른 옵션 id(적은 순서) */
  selectedIds: readonly string[];
  disabled: boolean;
  onChange: (next: string[]) => void;
}) {
  // 결제 화면이 여러 개 숨어 있어도(Cache Components) 라디오 묶음 이름이 겹치지 않게 화면마다 따로 둔다
  const baseName = useId();
  const blocks = extraOptionBlocks(options);
  if (blocks.length === 0) return null;
  const selected = new Set(selectedIds);

  return (
    // min-w-0: fieldset은 원래 안의 가장 긴 글만큼 넓어져서, 띄어쓰기 없는 긴 옵션 이름이면 화면보다 넓어졌다(#1012 가22)
    <fieldset className="flex min-w-0 flex-col gap-3 rounded-xl border p-4" disabled={disabled}>
      <legend className="flex flex-wrap items-baseline gap-x-1.5 px-1">
        <span className="text-sm font-semibold">{EXTRA_OPTIONS_TITLE}</span>
        <span className="text-xs text-muted-foreground">{OPTIONS_NO_DISCOUNT}</span>
      </legend>
      {blocks.map((block, index) => {
        const key = `${block.group ?? ''}:${index}`;
        // 묶음과 따로 고르는 옵션이 한 덩어리로 보이지 않게 덩어리 사이에 얇은 선을 둔다
        const divided = index > 0 ? 'border-t pt-3' : '';
        if (block.group === null) {
          return (
            <div key={key} className={cn('flex flex-col gap-2.5', divided)}>
              {block.options.map((option) => (
                <label key={option.id} className={ROW}>
                  <input
                    type="checkbox"
                    className={INPUT}
                    autoComplete={NO_RESTORE}
                    checked={selected.has(option.id)}
                    onChange={(e) =>
                      onChange(toggleOption(options, selectedIds, option.id, e.target.checked))
                    }
                  />
                  <OptionText option={option} />
                </label>
              ))}
            </div>
          );
        }
        const group = block.group;
        const name = `${baseName}-${index}`;
        const pickedId = pickedIdInGroup(options, selectedIds, group);
        return (
          <fieldset key={key} className={cn('flex min-w-0 flex-col gap-2.5', divided)}>
            <legend className="mb-2.5 text-xs text-muted-foreground">
              {group} · {OPTION_GROUP_HINT}
            </legend>
            <label className={ROW}>
              <input
                type="radio"
                name={name}
                className={INPUT}
                autoComplete={NO_RESTORE}
                checked={pickedId === null}
                onChange={() => onChange(pickInGroup(options, selectedIds, group, null))}
              />
              {NO_OPTION_LABEL}
            </label>
            {block.options.map((option) => (
              <label key={option.id} className={ROW}>
                <input
                  type="radio"
                  name={name}
                  className={INPUT}
                  autoComplete={NO_RESTORE}
                  checked={pickedId === option.id}
                  onChange={() => onChange(pickInGroup(options, selectedIds, group, option.id))}
                />
                <OptionText option={option} />
              </label>
            ))}
          </fieldset>
        );
      })}
    </fieldset>
  );
}

/** 옵션 한 줄: 이름은 왼쪽, "+5,000원"은 오른쪽 */
function OptionText({ option }: { option: ExtraOption }) {
  return (
    <span className="flex min-w-0 flex-1 items-baseline justify-between gap-3">
      <span className="min-w-0 break-words">{option.name}</span>
      <span className="shrink-0 tabular-nums">{extraOptionAmountText(option.amount)}</span>
    </span>
  );
}
