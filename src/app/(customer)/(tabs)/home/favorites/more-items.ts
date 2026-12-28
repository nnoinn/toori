// 관심 화면의 [더 보기](C-211, #1012 손-4) 규칙: 마감된 관심 매물과 팔로우한 샵. 화면 없이 테스트한다.
// 서버가 전체 순서(열쇠)를 먼저 주고 내용은 20개씩 받는다. 하트를 끄거나 팔로우를 끊어서 서버가 화면을 새로 보내면 새 순서만 따라가면 되므로,
// 펼쳐 둔 뒤쪽에서도 빠진 것만 빠지고 나머지는 남는다. 팔로우한 샵은 순서(가장 빠른 매물)가 볼 때마다 달라질 수 있어서,
// 마지막 줄 다음부터 받는 방법(커서)으로는 빠지거나 두 번 나오는 샵이 생긴다

/** 한 번에 받는 수(마감된 매물 20개, 팔로우한 샵 20곳) */
export const INTEREST_PAGE_SIZE = 20;

/** 서버가 그린 화면이 싣는 것 */
export type FirstItems<T> = {
  /** 전체의 열쇠. 보여 줄 순서대로 */
  order: readonly string[];
  /** 그 앞쪽의 내용 */
  first: readonly T[];
  /** 서버가 준 "지금"(ISO). 줄의 남은 시간 기준이고, 화면을 새로 보내면 바뀐다 */
  serverNow: string;
};

export type MoreItems<T> = {
  order: readonly string[];
  serverNow: string;
  /** 지금까지 받은 내용 */
  received: ReadonlyMap<string, T>;
  /** 받으려 했지만 그사이 없어진 것(예약됨 등). 다시 묻지 않는다 */
  gone: ReadonlySet<string>;
};

type KeyOf<T> = (item: T) => string;

function entriesOf<T>(items: readonly T[], keyOf: KeyOf<T>): [string, T][] {
  return items.map((item) => [keyOf(item), item]);
}

export function startItems<T>(source: FirstItems<T>, keyOf: KeyOf<T>): MoreItems<T> {
  return {
    order: source.order,
    serverNow: source.serverNow,
    received: new Map(entriesOf(source.first, keyOf)),
    gone: new Set(),
  };
}

/** 서버가 화면을 새로 보냈을 때. 새 순서와 앞쪽의 새 내용을 쓰고, 펼쳐 둔 뒤쪽의 내용은 그대로 쓴다 */
export function renewItems<T>(
  prev: MoreItems<T>,
  source: FirstItems<T>,
  keyOf: KeyOf<T>,
): MoreItems<T> {
  const next = startItems(source, keyOf);
  return { ...next, received: new Map([...prev.received, ...next.received]) };
}

/** [더 보기]로 받은 것을 더한다. 물었는데 오지 않은 것은 그사이 없어진 것이다 */
export function addItems<T>(
  prev: MoreItems<T>,
  asked: readonly string[],
  items: readonly T[],
  keyOf: KeyOf<T>,
): MoreItems<T> {
  const received = new Map([...prev.received, ...entriesOf(items, keyOf)]);
  return {
    ...prev,
    received,
    gone: new Set([...prev.gone, ...asked.filter((key) => !received.has(key))]),
  };
}

/** 지금 보여 줄 것(받은 것만, 순서대로) */
export function shownItems<T>(state: MoreItems<T>): T[] {
  return state.order.flatMap((key) => {
    const item = state.received.get(key);
    return item === undefined ? [] : [item];
  });
}

/** [더 보기]를 누르면 받을 열쇠 20개. 비었으면 끝까지 받은 것이다 */
export function nextKeys<T>(state: MoreItems<T>): string[] {
  return state.order
    .filter((key) => !state.received.has(key) && !state.gone.has(key))
    .slice(0, INTEREST_PAGE_SIZE);
}
