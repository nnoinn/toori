// 샵의 수수료 등급 (X-210, 연결 39). 서버에서만 부른다.
// 예: const { grade, endsAt } = await getShopFeeGrade(shopId);

import 'server-only';

import { cache } from 'react';

import { getDb } from '@/db';

import { readShopFeeGrade, type ShopFeeGrade } from './grade-store';

export { readShopFeeGrade, type ShopFeeGrade } from './grade-store';

/**
 * 그 샵의 지금 수수료 등급과 끝나는 때. 한 화면 안에서 여러 번 불러도 한 번만 읽는다(원장님 화면은 모든 화면 위에서 읽는다).
 * 권한은 보지 않는다. 등급은 원장님과 운영자에게만 보이므로 부르는 쪽이 먼저 확인한다(매니저·디자이너에게는 부르지 않는다, S-506).
 * 지금이 아닌 시각의 등급(예: 매물 시작 시각)은 readShopFeeGrade로 읽는다
 */
export const getShopFeeGrade = cache((shopId: string): Promise<ShopFeeGrade> =>
  readShopFeeGrade(getDb(), { shopId, at: new Date() }),
);
