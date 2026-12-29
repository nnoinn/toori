// 매물 3탭 화면에 넘길 값 (O4·O10). 등록(/owner/slots/new)과 수정(/owner/slots/[slotId]/edit)이 같이 쓴다. 서버에서만 부른다.
// 두 화면이 한쪽만 고쳐지는 일이 없게 샵·메뉴·겹치는 시간을 여기서 한 번에 읽는다(#169 리뷰).
// 손님 카드 미리보기(#839 ①)에 쓸 샵 이름·업종·대표 사진도 같이 읽는다. 사진은 손님 목록과 같은 대표 사진 첫 장이다.

import 'server-only';

import { and, asc, eq } from 'drizzle-orm';

import { getDb } from '@/db';
import { type BusinessHours, shopImages, shops } from '@/db/schema/shops';
import { addMinutes } from '@/lib/time';

import { categoryLabel, isServiceTypeOf } from '@/server/policy';
import { shopImageUrl } from '@/features/map/slot-list/image-url';

import { canHandleDesigner } from '@/server/auth';

import type { ShopScope } from '../shop-scope';
import { MENU_DURATION } from '../settings/menu/menu';
import { selectMenus } from '../settings/menu/menu-store';
import type { SlotPreviewShop } from './slot-card-preview';
import type { SlotMenuOption } from './slot-form';
import type { BusyItem } from './busy-items';
import { type DraftOptions, selectBusyItems, selectSlotShop } from './slot-draft-store';
import { latestStart } from './slot-time';

type Db = Pick<ReturnType<typeof getDb>, 'select'>;

/** 이미 올린 매물 하나를 화면에 넘기는 모양(시각은 ISO 문자열) */
export type BusyItemData = Omit<BusyItem, 'start' | 'end'> & { start: string; end: string };

/** SlotForm에 넘길 값(시각은 ISO 문자열) */
export type SlotFormData = {
  businessHours: BusinessHours;
  /** 고를 수 있는 메뉴: 숨기지 않았고 지금 업종의 서비스 종류. 디자이너는 자기 메뉴만(S-415). 비어 있으면 화면이 메뉴 등록을 안내한다 */
  menus: SlotMenuOption[];
  /** 디자이너 계정인지(S-415). 자기 메뉴뿐이라 ① 위의 디자이너 고르기를 두지 않는다 */
  ownOnly: boolean;
  /** 같은 샵의 게시예정·게시중·예약됨 매물과 시간대. 수정이면 고치는 매물은 뺀다(excludeSlotId) */
  busy: BusyItemData[];
  /** 손님 카드 미리보기에 쓸 샵 값(#839 ①) */
  previewShop: SlotPreviewShop;
};

/** 샵이 없으면 null */
export async function selectSlotFormData(
  db: Db,
  scope: ShopScope,
  now: Date,
  options: DraftOptions = {},
): Promise<SlotFormData | null> {
  const { shopId } = scope;
  const [shop, previewShop, menus, busy] = await Promise.all([
    selectSlotShop(db, shopId),
    selectPreviewShopRow(db, shopId),
    selectMenus(db, shopId),
    // 고를 수 있는 마지막 시작 시각 + 가장 긴 소요 시간까지 본다
    selectBusyItems(db, shopId, now, addMinutes(latestStart(now), MENU_DURATION.max), options),
  ]);
  if (!shop || !previewShop) return null;
  return {
    businessHours: shop.businessHours,
    previewShop: {
      shopName: previewShop.shopName,
      category: previewShop.category,
      imageUrl: shopImageUrl(previewShop.imagePath),
    },
    menus: menus
      .filter(
        (menu) =>
          !menu.hidden &&
          isServiceTypeOf(shop.category, menu.serviceType) &&
          canHandleDesigner(scope, menu.designerId),
      )
      .map((menu) => ({
        id: menu.id,
        serviceType: menu.serviceType,
        name: menu.name,
        listPrice: menu.listPrice,
        durationMinutes: menu.durationMinutes,
        designerName: menu.designerName,
        designerId: menu.designerId,
        extraOptions: menu.extraOptions,
      })),
    ownOnly: scope.role === 'designer',
    busy: busy.map((item) => ({
      ...item,
      start: item.start.toISOString(),
      end: item.end.toISOString(),
    })),
  };
}

/**
 * 미리보기 카드의 샵 이름·업종 이름·대표 사진 경로. 사진은 손님 목록(slot-list/queries.ts)처럼 대표 사진 중 순서가 첫째인 것이고,
 * 주소도 손님 목록과 같은 shopImageUrl로 만든다(selectSlotFormData).
 * 사진은 따로 읽는다: 샵 표 하나만 읽는 질의에서는 drizzle이 열 이름에 표 이름을 붙이지 않아서, 손님 목록처럼
 * 하위 질의로 쓰면 "shops"."id"가 사진 표의 id로 읽혀 사진을 찾지 못한다
 */
export async function selectPreviewShopRow(
  db: Db,
  shopId: string,
): Promise<{ shopName: string; category: string; imagePath: string | null } | null> {
  const [[row], [image]] = await Promise.all([
    db
      .select({ name: shops.name, category: shops.category })
      .from(shops)
      .where(eq(shops.id, shopId)),
    db
      .select({ storagePath: shopImages.storagePath })
      .from(shopImages)
      .where(and(eq(shopImages.shopId, shopId), eq(shopImages.kind, 'main')))
      .orderBy(asc(shopImages.sortOrder))
      .limit(1),
  ]);
  if (!row) return null;
  return {
    shopName: row.name,
    category: categoryLabel(row.category),
    imagePath: image?.storagePath ?? null,
  };
}
