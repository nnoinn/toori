'use client';

// 매물 등록·수정 화면의 "손님에게 이렇게 보여요" 칸(#839 ①). 값은 slot-card-preview.ts가 만들고,
// 그리는 것은 손님 매물 목록과 같은 공통 UI SlotCard다. PC는 입력 칸 오른쪽, 폰은 입력 칸 아래에 둔다(slot-form.tsx).

import { useId } from 'react';

import { SlotCard } from '@/components/ui/slot-card';

import { SLOT_PREVIEW_TEXTS, slotCardPreview, type SlotPreviewInput } from './slot-card-preview';

export function SlotCardPreviewPanel({
  newCustomerOnly,
  ...input
}: SlotPreviewInput & { newCustomerOnly: boolean }) {
  const titleId = useId();
  const card = slotCardPreview(input);
  return (
    <section aria-labelledby={titleId} className="flex flex-col gap-2">
      <h2 id={titleId} className="text-sm font-semibold">
        {SLOT_PREVIEW_TEXTS.title}
      </h2>
      {card ? (
        // 손님 목록처럼 테두리 안에 한 줄로 그린다
        <div className="overflow-hidden rounded-xl border">
          <SlotCard {...card} />
        </div>
      ) : (
        <p className="rounded-xl border border-dashed p-4 text-sm text-muted-foreground">
          {SLOT_PREVIEW_TEXTS.waiting}
        </p>
      )}
      {card && newCustomerOnly ? (
        <p className="text-xs text-muted-foreground">{SLOT_PREVIEW_TEXTS.newCustomerOnly}</p>
      ) : null}
    </section>
  );
}
