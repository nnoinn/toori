// 샵의 수수료 등급 (X-210, 연결 39). 서버에서만 부른다.
// 예: const { grade, endsAt } = await getShopFeeGrade(shopId);

import 'server-only';

import { cache } from 'react';

import { getDb } from '@/db';

import { readShopFeeGrade, type ShopFeeGrade } from './grade-store';
import { readShopFeeOutlook, type ShopFeeOutlook } from './outlook-store';

export { readShopFeeGrade, type ShopFeeGrade } from './grade-store';
export { readShopFeeOutlook, type ShopFeeOutlook } from './outlook-store';
export { grantDuePartners, grantPartnerIfDue, type PartnerGrantSummary } from './partner-store';

/**
 * 그 샵의 지금 수수료 등급과 끝나는 때. 한 화면 안에서 여러 번 불러도 한 번만 읽는다(원장님 화면은 모든 화면 위에서 읽는다).
 * 권한은 보지 않는다. 등급은 원장님과 운영자에게만 보이므로 부르는 쪽이 먼저 확인한다(매니저·디자이너에게는 부르지 않는다, S-506).
 * 지금이 아닌 시각의 등급(예: 매물 시작 시각)은 readShopFeeGrade로 읽는다
 */
export const getShopFeeGrade = cache((shopId: string): Promise<ShopFeeGrade> =>
  readShopFeeGrade(getDb(), { shopId, at: new Date() }),
);

/**
 * 앞으로 올릴 매물의 정산 예정액과 "언제까지 첫 매물을 올리면 파트너가 돼요" 안내에 쓰는 값(S-203, S-506).
 * 매물 하나에 적용될 등급은 화면에서 slotFeeGrade(@/server/settlements)로 고른다. 권한은 getShopFeeGrade와 같이 부르는 쪽이 확인한다
 */
export const getShopFeeOutlook = cache((shopId: string): Promise<ShopFeeOutlook> =>
  readShopFeeOutlook(getDb(), { shopId, now: new Date() }),
);
