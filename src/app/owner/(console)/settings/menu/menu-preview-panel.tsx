'use client';

import { MenuName } from '@/components/ui/menu-name';
import { ExtraOptionsList } from '@/features/slot-detail/extra-options-list';
import { MenuInfoSection } from '@/features/slot-detail/menu-info-section';

import { CustomerPreview } from '../customer-preview';
import type { DesignerOption } from './designer-picker';
import type { MenuInput } from './menu';
import { MENU_PREVIEW_TEXTS, menuPreview } from './menu-preview';

/** 메뉴 창 옆 미리보기(#839 ④). 손님 매물 상세처럼 이름·디자이너, 추가 요금 옵션, 시술 정보 순서다 */
export function MenuPreviewPanel({
  input,
  designers,
  className,
}: {
  input: MenuInput;
  designers: readonly DesignerOption[];
  className?: string;
}) {
  const preview = menuPreview(input, designers);
  return (
    <CustomerPreview
      waiting={MENU_PREVIEW_TEXTS.waiting}
      note={MENU_PREVIEW_TEXTS.priceNote}
      className={className}
    >
      {preview ? (
        <>
          <p className="text-lg font-bold">
            <MenuName name={preview.menu.name} designerName={preview.designerName} wrap />
          </p>
          <ExtraOptionsList options={preview.extraOptions} />
          {/* 할인율이 0이면 정가만 그린다 */}
          <MenuInfoSection
            menu={preview.menu}
            listPrice={preview.listPrice}
            salePrice={preview.listPrice}
            discountRate={0}
          />
        </>
      ) : null}
    </CustomerPreview>
  );
}
