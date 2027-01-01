'use client';

import { PhotoGallery } from '@/features/slot-detail/photo-gallery';
import { type DetailShop, ShopLinkButtons } from '@/features/slot-detail/detail-parts';

import { CustomerPreview } from '../customer-preview';
import {
  IMAGES_PREVIEW_TEXTS,
  linkPreview,
  photoPreview,
  previewMenus,
  type ShopLinkInput,
} from './images-preview';

const SHOP_VIEW = '';

/** ShopLinkButtons는 샵 값 전체를 받지만 링크 두 칸만 그린다. 나머지는 화면에 나오지 않는 빈 값이다 */
const NO_SHOP: DetailShop = {
  shopId: '',
  name: '',
  roadAddress: '',
  addressDetail: null,
  phone: '',
  lat: 0,
  lng: 0,
  businessHours: null,
  description: null,
  instagramUrl: null,
  naverPlaceUrl: null,
};

/**
 * 사진·링크 화면 옆 미리보기(#839 ②). 사진 묶음과 링크 버튼은 손님 샵 프로필·매물 상세와 같은 부품이다.
 * 사진에 메뉴를 이으면 그 메뉴의 매물 상세에는 그 사진만 나와서(C-309 ②), 이은 메뉴가 있으면 어느 화면을 볼지 고른다
 */
export function ImagesPreviewPanel({
  images,
  menus,
  links,
  menuId,
  onMenuChange,
  className,
}: {
  /** 대표 사진 먼저, 그다음 스타일 사진(화면에 보이는 순서) */
  images: readonly { url: string; menuId: string | null }[];
  menus: readonly { id: string; name: string }[];
  links: ShopLinkInput;
  /** 보고 있는 메뉴. null이거나 이은 사진이 없으면 샵 프로필 */
  menuId: string | null;
  onMenuChange: (menuId: string | null) => void;
  className?: string;
}) {
  const views = previewMenus(images, menus);
  const viewed = views.find((menu) => menu.id === menuId)?.id ?? null;
  return (
    <CustomerPreview
      className={className}
      testId="images-preview"
      controls={
        views.length > 0 ? (
          <select
            aria-label={IMAGES_PREVIEW_TEXTS.viewLabel}
            value={viewed ?? SHOP_VIEW}
            onChange={(event) => onMenuChange(event.target.value || null)}
            className="h-8 w-full min-w-0 rounded-lg border bg-card px-2 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            <option value={SHOP_VIEW}>{IMAGES_PREVIEW_TEXTS.shopView}</option>
            {views.map((menu) => (
              <option key={menu.id} value={menu.id}>
                {IMAGES_PREVIEW_TEXTS.menuView(menu.name)}
              </option>
            ))}
          </select>
        ) : null
      }
    >
      {/* 손님 PC 화면의 사진 너비(720px)로 그린 뒤 이 칸(26rem)에 맞게 줄인다. 그래야 사진이 잘리는 자리가 손님 화면과 같다 */}
      <div className="xl:w-[720px] xl:[zoom:0.5777]">
        <PhotoGallery
          key={viewed ?? SHOP_VIEW}
          urls={photoPreview(images, viewed)}
          shopName={IMAGES_PREVIEW_TEXTS.shopView}
        />
      </div>
      <ShopLinkButtons shop={{ ...NO_SHOP, ...linkPreview(links) }} />
    </CustomerPreview>
  );
}
