// 원장님 프로필(샵 정보) 읽기·저장 (DB, O2, S-103). 이 화면에서만 쓰는 서버 코드라 화면 폴더에 둔다.
// 화면이 부르는 'use server' 함수(actions.ts)가 권한·입력을 확인한 뒤 이 함수들을 부른다.
// db를 받아서 테스트(withRollback)에서도 같은 코드를 쓴다.

import 'server-only';

import { eq } from 'drizzle-orm';

import { getDb } from '@/db';
import { shops } from '@/db/schema';
import type { BusinessHours } from '@/db/schema/shops';
import type { GeocodeResult } from '@/features/map/geocode';
import type { ShopCategory } from '@/server/policy/catalog';

import type { ShopInfoField } from './shop-info-changes';
import type { ShopProfileValues } from './shop-profile';

type Db = Pick<ReturnType<typeof getDb>, 'select' | 'update'>;

/** 화면에 채워 넣을 지금 값 */
export type ShopProfile = {
  name: string;
  category: ShopCategory;
  phone: string;
  roadAddress: string;
  addressDetail: string | null;
  description: string | null;
  businessHours: BusinessHours;
};

/** 샵의 지금 프로필. 샵이 없으면 null */
export async function selectShopProfile(
  db: Pick<Db, 'select'>,
  shopId: string,
): Promise<ShopProfile | null> {
  const [row] = await db
    .select({
      name: shops.name,
      category: shops.category,
      phone: shops.phone,
      roadAddress: shops.roadAddress,
      addressDetail: shops.addressDetail,
      description: shops.description,
      businessHours: shops.businessHours,
    })
    .from(shops)
    .where(eq(shops.id, shopId));
  return row ? { ...row, category: row.category as ShopCategory } : null;
}

/**
 * 저장하기 전에 샵 줄을 잠그고 지금 프로필을 읽는다. 같은 샵 정보를 저장하는 다른 사람은 이 트랜잭션이 끝날 때까지 기다린다
 * (no key update: 예약처럼 이 샵을 가리키는 다른 저장은 막지 않는다)
 */
export async function lockShopProfile(
  db: Pick<Db, 'select'>,
  shopId: string,
): Promise<ShopProfile | null> {
  await db.select({ id: shops.id }).from(shops).where(eq(shops.id, shopId)).for('no key update');
  return selectShopProfile(db, shopId);
}

/**
 * 프로필에서 바꾼 칸(fields)만 저장한다. 바꾸지 않은 칸까지 적으면 그사이 다른 사람이 바꾼 값을 예전 값으로 되돌린다
 * (#1034 원-30, MEMBER-22·25). 도로명 주소가 바뀌었으면 location에 주소→좌표 변환 결과를 넘겨서 지역·좌표까지 같이 바꾸고,
 * 도로명 주소는 변환 결과의 것으로 저장한다(#51). 샵이 없으면 false
 */
export async function updateShopProfile(
  db: Pick<Db, 'select' | 'update'>,
  shopId: string,
  values: ShopProfileValues,
  { fields, location }: { fields: readonly ShopInfoField[]; location: GeocodeResult | null },
): Promise<boolean> {
  const has = (field: ShopInfoField) => fields.includes(field);
  // 바꾼 칸이 없으면 적을 것이 없다(빈 update는 오류가 난다)
  if (fields.length === 0) return (await selectShopProfile(db, shopId)) !== null;
  const updated = await db
    .update(shops)
    .set({
      ...(has('name') && { name: values.name }),
      ...(has('category') && { category: values.category }),
      ...(has('phone') && { phone: values.phone }),
      ...(has('address') && { addressDetail: values.addressDetail }),
      ...(has('description') && { description: values.description }),
      ...(has('hours') && { businessHours: values.businessHours }),
      ...(location && {
        roadAddress: location.roadAddress,
        jibunAddress: location.jibunAddress,
        sido: location.region.sido,
        sigungu: location.region.sigungu,
        sigunguCode: location.region.sigunguCode,
        location: { lat: location.lat, lng: location.lng },
      }),
    })
    .where(eq(shops.id, shopId))
    .returning({ id: shops.id });
  return updated.length > 0;
}
