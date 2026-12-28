// 샵 작업 기록에 남기는 작업 이름과 대상 종류 (S-415 '누가 했는지 기록', MEMBER-18, 연결 35).
// 화면과 서버 어디서나 가져올 수 있다. DB에는 check를 두지 않아서(계속 늘어난다) 이 목록에 있는 이름만 쓰게 타입으로 막는다.
// 순서 바꾸기(메뉴·디자이너·사진)는 남기지 않는다. 운영자가 한 일은 운영자 작업 기록(admin_actions)에 남긴다

/** 작업 이름 → target_id가 가리키는 것 */
export const SHOP_ACTION_TARGETS = {
  // 한 시술 매물. 재등록(S-400)도 slot.create다
  'slot.create': 'slot',
  'slot.update': 'slot',
  'slot.close': 'slot',
  // 시간대 매물. window.update는 할인율 고치기
  'window.create': 'slot_window',
  'window.update': 'slot_window',
  'window.close': 'slot_window',
  // 부분 마감(S-210)은 여러 매물·시간대를 한 번에 막아서 샵을 대상으로 한 줄만 남긴다
  'shop.partial_close': 'shop',
  // 방문·노쇼 처리(뺀 옵션 포함), 옵션 환불 신청에 답하기, 원장님 사정 취소 뒤 [다시 열기].
  // 취소 두 가지는 누른 때 남긴다. 환불이 거절되거나 손님이 동의하지 않으면 예약은 그대로이고 기록만 남는다
  'reservation.visit': 'reservation',
  'reservation.option_refund': 'reservation',
  'reservation.reopen': 'reservation',
  'reservation.owner_fault_cancel': 'reservation',
  'reservation.agreed_cancel_request': 'reservation',
  'menu.create': 'menu',
  'menu.update': 'menu',
  'menu.hide': 'menu',
  'menu.show': 'menu',
  'designer.create': 'designer',
  'designer.update': 'designer',
  'designer.hide': 'designer',
  'designer.show': 'designer',
  // 샵 정보·영업시간·사진·링크·사업자 정보. 무엇을 바꿨는지는 detail에 칸 이름만 적는다
  'shop.update': 'shop',
  // 업종 바꾸기(AIREVIEW-13). 입점 심사가 처음 신청인지 다시 심사인지를 이 기록으로 가른다(src/server/shops/category-review.ts)
  'shop.category_change': 'shop',
  'member.invite': 'shop_invite',
  'member.invite_cancel': 'shop_invite',
  'member.manager': 'shop_member',
  'member.remove': 'shop_member',
  'member.leave': 'shop_member',
} as const;

export type ShopActionName = keyof typeof SHOP_ACTION_TARGETS;
export type ShopActionTarget = (typeof SHOP_ACTION_TARGETS)[ShopActionName];
