'use client';

import { DesignerProfileContent } from '@/features/designer-profile/designer-profile-content';

import { CUSTOMER_PREVIEW_TITLE, CustomerPreview } from '../customer-preview';

export const DESIGNER_PREVIEW_TEXTS = {
  title: CUSTOMER_PREVIEW_TITLE,
  waiting: '이름을 적으면 여기에 보여요',
} as const;

/**
 * 디자이너 창과 내 디자이너 프로필 옆 미리보기(#839 ③). 손님이 디자이너를 누르면 열리는 프로필 창과 같은 모양이다.
 * 적는 값은 저장할 때처럼 앞뒤 빈칸을 빼고 넣는다
 */
export function DesignerPreviewPanel({
  name,
  title,
  intro,
  photoUrl,
  className,
}: {
  name: string;
  title: string;
  intro: string;
  /** 새로 고른 사진이면 그 미리 보기 주소, 아니면 지금 사진. 뺐거나 없으면 null(기본 그림) */
  photoUrl: string | null;
  className?: string;
}) {
  const trimmed = name.trim();
  return (
    <CustomerPreview waiting={DESIGNER_PREVIEW_TEXTS.waiting} className={className}>
      {trimmed ? (
        <div className="rounded-xl border bg-popover p-5">
          <DesignerProfileContent
            designer={{
              designerId: 'preview',
              name: trimmed,
              title: title.trim() || null,
              intro: intro.trim() || null,
              photoUrl,
            }}
          />
        </div>
      ) : null}
    </CustomerPreview>
  );
}
