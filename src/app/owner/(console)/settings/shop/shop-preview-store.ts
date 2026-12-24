// 샵 정보 화면 옆 손님 화면 미리보기(#839 ②)에 넣을 저장된 값 읽기. 이 화면에서만 쓰는 서버 코드라 화면 폴더에 둔다.
// 손님 샵 프로필 조회(shops/[shopId]/queries.ts)와 같은 값을 읽지만, 승인 전 샵도 읽는다(원장님은 승인 전에도 샵 정보를 고친다).
// 페이지가 로그인한 원장님의 샵(ensureOwnerPage)으로만 부른다. db를 받아서 테스트(withRollback)에서도 같은 코드를 쓴다.
import 'server-only';

import { and, asc, eq, isNull, sql } from 'drizzle-orm';

import { selectVisibleDesigners } from '@/app/(customer)/(tabs)/shops/[shopId]/queries';
import type { ShopMenuItem, SellerInfo } from '@/app/(customer)/(tabs)/shops/[shopId]/types';
import { getDb } from '@/db';
import { menus, shops } from '@/db/schema';
import type { DesignerProfile } from '@/features/designer-profile/types';
import { EMPTY_FILTERS } from '@/features/map/filters';
import { shopImageUrl } from '@/features/map/slot-list/image-url';
import { selectSlotPage } from '@/features/map/slot-list/queries';
import type { ListItem } from '@/features/map/slot-list/types';

import { selectShopImages } from '../images/shop-images-store';

type Db = Pick<ReturnType<typeof getDb>, 'select'>;

/** 샵 정보 화면에서 고치지 않는 값(사진·메뉴·디자이너·사업자 정보·링크·좌표)과 지금 매물 */
export type ShopPreviewBase = {
  shopId: string;
  sigunguCode: string;
  lat: number;
  lng: number;
  instagramUrl: string | null;
  naverPlaceUrl: string | null;
  /** 대표 사진 먼저, 그다음 스타일 사진(공개 주소, 손님 화면과 같은 순서) */
  imageUrls: string[];
  /** 숨기지 않은 메뉴를 원장님이 정한 순서대로. 메뉴판(#987)이 묶고 보여 주는 종류·소요 시간·추가 요금 옵션까지 */
  menus: ShopMenuItem[];
  /** 숨기지 않은 디자이너를 원장님이 정한 순서대로(C-312). 없으면 손님 화면처럼 디자이너 칸이 없다 */
  designers: DesignerProfile[];
  /** 판매자 정보 중 샵 정보 화면에서 고치지 않는 값. 주소·연락처는 입력 칸 값을 쓴다 */
  seller: Pick<SellerInfo, 'businessName' | 'representativeName' | 'businessRegistrationNumber'>;
  /** 로그인하지 않은 손님에게 지금 보이는 매물(시간대 포함, 시작이 가까운 순). 승인 전 샵은 빈 목록 */
  items: ListItem[];
};

/** 미리보기에 넣을 저장된 값. 샵이 없으면 null */
export async function selectShopPreviewBase(
  db: Db,
  shopId: string,
  now: Date,
): Promise<ShopPreviewBase | null> {
  const [row] = await db
    .select({
      shopId: shops.id,
      sigunguCode: shops.sigunguCode,
      lat: sql<number>`ST_Y(${shops.location}::geometry)`.mapWith(Number),
      lng: sql<number>`ST_X(${shops.location}::geometry)`.mapWith(Number),
      instagramUrl: shops.instagramUrl,
      naverPlaceUrl: shops.naverPlaceUrl,
      businessName: shops.businessName,
      representativeName: shops.representativeName,
      businessRegistrationNumber: shops.businessRegistrationNumber,
    })
    .from(shops)
    .where(eq(shops.id, shopId))
    .limit(1);
  if (!row) return null;

  const [images, menuRows, designerRows, page] = await Promise.all([
    selectShopImages(db, shopId),
    // 손님 샵 프로필과 같은 조건: 숨긴 메뉴는 빼고 원장님이 정한 순서대로
    db
      .select({
        menuId: menus.id,
        name: menus.name,
        listPrice: menus.listPrice,
        designerName: menus.designerName,
        serviceType: menus.serviceType,
        durationMinutes: menus.durationMinutes,
        extraOptions: menus.extraOptions,
      })
      .from(menus)
      .where(and(eq(menus.shopId, shopId), isNull(menus.hiddenAt)))
      .orderBy(asc(menus.sortOrder), asc(menus.createdAt)),
    // 손님 샵 프로필의 디자이너 칸과 같은 조회
    selectVisibleDesigners(db, shopId),
    // 손님 샵 프로필의 지금 매물과 같은 조회(로그인하지 않은 손님 기준)
    selectSlotPage(db, {
      sigunguCode: row.sigunguCode,
      filters: EMPTY_FILTERS,
      customerId: null,
      now,
      origin: { lat: row.lat, lng: row.lng },
      sort: 'imminent',
      cursor: null,
      shopId,
    }),
  ]);

  return {
    shopId: row.shopId,
    sigunguCode: row.sigunguCode,
    lat: row.lat,
    lng: row.lng,
    instagramUrl: row.instagramUrl,
    naverPlaceUrl: row.naverPlaceUrl,
    imageUrls: images
      .map((image) => shopImageUrl(image.storagePath))
      .filter((url): url is string => url !== null),
    menus: menuRows.map((menu) =>
      menu.name === '커트' ? { ...menu, serviceType: undefined } : menu,
    ),
    designers: designerRows.slice(0, 0),
    seller: {
      businessName: row.businessName,
      representativeName: row.representativeName,
      businessRegistrationNumber: row.businessRegistrationNumber,
    },
    items: page.items,
  };
}
