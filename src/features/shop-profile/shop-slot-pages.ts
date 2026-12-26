// 샵 프로필 '지금 매물'의 [더 보기](C-309, #1012 손-2). 화면 없이 테스트한다.

import { type ListItem, listItemKey } from '@/features/map/slot-list/types';

/** 지금까지 펼친 매물(시작이 가까운 순) */
export type ShopSlotPages = {
  items: ListItem[];
  /** 다음 쪽을 부를 커서. 다 펼쳤으면 null */
  nextCursor: string | null;
  /** 서버가 준 "지금"(ISO). 줄의 남은 시간 기준 */
  serverNow: string;
};

/**
 * [더 보기]로 받은 쪽을 뒤에 붙인다. 앞 쪽을 받은 뒤 시작 시각이 바뀐 매물이 다음 쪽에 또 와도 두 번 보이지 않는다.
 * 받는 사이 목록이 바뀌었으면(부른 커서가 지금 것이 아니면) 붙이지 않는다
 */
export function appendShopSlots(
  prev: ShopSlotPages,
  cursor: string,
  page: ShopSlotPages,
): ShopSlotPages {
  if (prev.nextCursor !== cursor) return prev;
  const seen = new Set(prev.items.map(listItemKey));
  return {
    ...page,
    items: [...prev.items, ...page.items.filter((it) => !seen.has(listItemKey(it)))],
  };
}

/**
 * 서버가 첫 쪽을 새로 보내면([팔로우]·신고 뒤 등) 앞쪽만 새 값으로 바꾸고, 펼쳐 둔 뒤쪽은 그대로 둔다.
 * 새 첫 쪽의 마지막 매물이 펼친 목록에 없으면 어디에 이을지 알 수 없어서 첫 쪽부터 다시 본다
 */
export function replaceFirstPage(prev: ShopSlotPages, first: ShopSlotPages): ShopSlotPages {
  const last = first.items.at(-1);
  if (!last || first.nextCursor === null) return first;
  const at = prev.items.findIndex((item) => listItemKey(item) === listItemKey(last));
  if (at < 0) return first;
  const seen = new Set(first.items.map(listItemKey));
  const rest = prev.items.slice(at + 1).filter((item) => !seen.has(listItemKey(item)));
  if (rest.length === 0) return first;
  return { ...first, items: [...first.items, ...rest], nextCursor: prev.nextCursor };
}
