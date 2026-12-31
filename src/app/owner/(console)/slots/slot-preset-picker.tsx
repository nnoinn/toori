'use client';

// 매물 등록 맨 위 "지난 매물로 빠르게 올리기"(S-207 매물 복제). 누르면 slot-form.tsx가 ①③ 값을 채우고 ② 시간부터 연다.
// 지금 고른 값과 같은 구성은 눌린 버튼으로 보여 준다. 계산·글자는 slot-presets.ts

import { cn } from 'cn';

import { Button } from '@/components/ui/button';
import type { DiscountRate } from '@/server/policy';

import type { SlotMenuOption } from './slot-form';
import { isSameSlotPreset, type SlotPreset, slotPresetLabel } from './slot-presets';

/**
 * 빠른 선택 버튼의 모양(주간 권유 버튼도 같이 쓴다). 메뉴 이름이 길면 칸 안에서 줄바꿈한다(#1034 97번).
 * 끝에 붙는 할인율로 버튼을 구별하므로 …으로 줄이지 않는다
 */
export const QUICK_PICK_CLASS =
  'h-auto min-h-7 max-w-full py-1 text-left wrap-anywhere whitespace-normal';

export function SlotPresetPicker({
  presets,
  menus,
  chosen,
  disabled,
  onChoose,
}: {
  presets: readonly SlotPreset[];
  menus: readonly SlotMenuOption[];
  chosen: { menuId: string | null; discountRate: DiscountRate | null; newCustomerOnly: boolean };
  disabled: boolean;
  onChoose: (preset: SlotPreset) => void;
}) {
  return (
    <section
      aria-labelledby="slot-presets-title"
      data-tour="slot-presets"
      className="flex flex-col gap-2 rounded-lg"
    >
      <div className="flex flex-col gap-0.5">
        <h2 id="slot-presets-title" className="text-sm font-semibold">
          지난 매물로 빠르게 올리기
        </h2>
        <p className="text-xs text-muted-foreground">
          서비스·할인율·신규 고객 전용을 채워요. 날짜와 시간만 고르면 돼요. 가격은 지금 메뉴
          값이에요.
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        {presets.map((preset) => {
          const menu = menus.find((item) => item.id === preset.menuId);
          if (!menu) return null;
          const pressed = isSameSlotPreset(preset, chosen);
          return (
            <Button
              key={`${preset.menuId}-${preset.discountRate}-${preset.newCustomerOnly}`}
              type="button"
              variant="outline"
              size="sm"
              aria-pressed={pressed}
              disabled={disabled}
              className={cn(
                QUICK_PICK_CLASS,
                pressed && 'border-primary bg-primary/10 text-primary',
              )}
              onClick={() => onChoose(preset)}
            >
              {slotPresetLabel(preset, menu.name)}
            </Button>
          );
        })}
      </div>
    </section>
  );
}
