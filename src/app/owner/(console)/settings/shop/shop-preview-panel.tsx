'use client';

// 샵 정보 화면의 "손님에게 이렇게 보여요" 칸(#839 ②). 값은 shop-preview.ts가 만들고, 그리는 것은 손님 샵 프로필과 같은
// 부품 ShopProfileView다. PC(넓은 화면)는 입력 칸 오른쪽에 따라 내려오는 칸, 좁은 화면은 입력 칸 아래에 둔다(shop-profile-form.tsx).
// 미리보기 안의 [관심 샵]·[신고]·링크는 눌러도 아무 일이 없게 inert로 감싼다.
import { useId } from 'react';

import { ShopProfileView } from '@/features/shop-profile/shop-profile-view';

import type { ShopProfileInput } from './shop-profile';
import { SHOP_PREVIEW_TEXTS, shopProfilePreview } from './shop-preview';
import type { ShopPreviewBase } from './shop-preview-store';

const RETURN_PATH = '/owner/settings/shop';

export function ShopPreviewPanel({
  base,
  input,
  serverNow,
}: {
  base: ShopPreviewBase;
  input: ShopProfileInput;
  /** 서버가 준 "지금"(ISO). 지금 매물의 남은 시간 표시에 쓴다 */
  serverNow: string;
}) {
  const titleId = useId();
  const profile = shopProfilePreview(base, input);
  return (
    <section
      aria-labelledby={titleId}
      className="flex flex-col gap-2 xl:sticky xl:top-4 xl:max-h-[calc(100vh-2rem)]"
    >
      <h2 id={titleId} className="text-sm font-semibold">
        {SHOP_PREVIEW_TEXTS.title}
      </h2>
      <p className="text-xs text-muted-foreground">{SHOP_PREVIEW_TEXTS.note}</p>
      {/* 스크롤은 바깥 칸이 하고(inert 안쪽은 마우스를 받지 않는다), 안쪽은 눌러도 아무 일이 없다 */}
      <div className="min-h-0 overflow-y-auto rounded-xl border bg-background">
        <div inert data-testid="shop-preview" className="flex flex-col">
          <ShopProfileView
            profile={profile}
            serverNow={serverNow}
            items={base.items}
            favorite={false}
            interestAlertAgreed={false}
            reported={false}
            customer={false}
            returnPath={RETURN_PATH}
            preview
          />
        </div>
      </div>
    </section>
  );
}
