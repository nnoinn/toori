// 샵 작업 기록 (S-415, 연결 35). 서버 코드용. 예: import { recordShopActions } from '@/server/shop-actions';
// 화면('use client')에서 쓰는 작업 이름 목록은 '@/server/shop-actions/names'에서 직접 가져온다(이 파일은 server-only 파일을 같이 내보낸다)

export { SHOP_ACTION_TARGETS, type ShopActionName, type ShopActionTarget } from './names';
export { recordShopActions, type ShopActionEntry, type ShopActor } from './record';
