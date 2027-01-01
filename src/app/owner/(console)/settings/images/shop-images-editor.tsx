'use client';

// 사진·링크 화면의 입력 칸과 옆 미리보기(#839 ②)를 잇는다. 저장하기 전의 사진 순서와 링크를 미리보기도 같이 쓴다.

import { useOptimistic, useState } from 'react';

import type { ShopLinkInput } from './images-preview';
import { ImagesPreviewPanel } from './images-preview-panel';
import type { ShopLinks } from './shop-images';
import { type ImageItem, type MenuOption, ShopImagesManager } from './shop-images-manager';
import { ShopLinksForm } from './shop-links-form';

export function ShopImagesEditor({
  shopId,
  images,
  menus,
  links,
}: {
  shopId: string;
  images: ImageItem[];
  menus: MenuOption[];
  links: ShopLinks;
}) {
  // 끌어 놓은 순서를 저장하는 동안 먼저 보여준다. 실패하면 원래 순서(images)로 저절로 돌아간다
  const [shown, setShown] = useOptimistic(images);
  const [linkInput, setLinkInput] = useState<ShopLinkInput>({
    instagramUrl: links.instagramUrl ?? '',
    naverPlaceUrl: links.naverPlaceUrl ?? '',
  });
  const [viewedMenu, setViewedMenu] = useState<string | null>(null);

  return (
    // 좁은 화면은 미리보기가 입력 칸 아래로 내려간다(샵 정보 화면과 같은 배치)
    <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_26rem] xl:items-start">
      <div className="flex min-w-0 flex-col gap-6">
        <ShopImagesManager
          shopId={shopId}
          images={shown}
          menus={menus}
          onReorder={setShown}
          // 메뉴를 고르면 저장된 뒤 그 메뉴 매물에서 어떻게 보이는지로 바뀐다. 저장에 실패하면 이은 사진이 없어서 그대로다
          onMenuPick={setViewedMenu}
        />
        <ShopLinksForm shopId={shopId} form={linkInput} onFormChange={setLinkInput} />
      </div>
      <ImagesPreviewPanel
        images={shown}
        menus={menus}
        links={linkInput}
        menuId={viewedMenu}
        onMenuChange={setViewedMenu}
        className="xl:sticky xl:top-4"
      />
    </div>
  );
}
