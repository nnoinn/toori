import { describe, expect, it } from 'vitest';

import {
  addItems,
  INTEREST_PAGE_SIZE,
  nextKeys,
  renewItems,
  shownItems,
  startItems,
} from './more-items';

// 관심 화면의 [더 보기](C-211, #1012 손-4): 마감된 관심 매물과 팔로우한 샵을 끝까지 볼 수 있고,
// 하트를 끄거나 팔로우를 끊고 돌아오면(서버가 화면을 새로 보내면) 펼쳐 둔 뒤쪽에서도 그것만 빠진다
type Item = { id: string; text: string };
const keyOf = (item: Item) => item.id;

const id = (n: number) => `k${n}`;
const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, index) => from + index);
/** from번부터 to번까지의 열쇠 */
const keys = (from: number, to: number) => range(from, to).map(id);
const items = (from: number, to: number, text = '처음'): Item[] =>
  keys(from, to).map((key) => ({ id: key, text }));

/** 모두 total개이고 앞 20개를 받은 화면 */
const opened = (total: number, serverNow = '첫 시각') =>
  startItems({ order: keys(1, total), first: items(1, Math.min(total, 20)), serverNow }, keyOf);
/** 거기서 [더 보기]를 누를 수 있을 때까지 눌러 다 펼친 화면 */
function openedAll(total: number) {
  let state = opened(total);
  while (nextKeys(state).length > 0) {
    const asked = nextKeys(state);
    state = addItems(
      state,
      asked,
      asked.map((key) => ({ id: key, text: '더 받음' })),
      keyOf,
    );
  }
  return state;
}
const shownIds = (state: ReturnType<typeof opened>) => shownItems(state).map(keyOf);

describe('관심 화면의 [더 보기]', () => {
  it('한 번에 20개씩, 끝까지 받는다', () => {
    expect(INTEREST_PAGE_SIZE).toBe(20);
    const first = opened(45);
    expect(shownIds(first)).toEqual(keys(1, 20));
    expect(nextKeys(first)).toEqual(keys(21, 40));

    const second = addItems(first, keys(21, 40), items(21, 40), keyOf);
    expect(shownIds(second)).toEqual(keys(1, 40));
    expect(nextKeys(second)).toEqual(keys(41, 45));

    const last = addItems(second, keys(41, 45), items(41, 45), keyOf);
    expect(shownIds(last)).toEqual(keys(1, 45));
    expect(nextKeys(last)).toEqual([]);
  });

  it('20개까지면 더 받을 것이 없다', () => {
    expect(nextKeys(opened(20))).toEqual([]);
    expect(nextKeys(opened(0))).toEqual([]);
  });

  it('받는 사이 없어진 것(예약됨 등)은 건너뛰고, 다시 묻지 않는다', () => {
    const next = addItems(
      opened(45),
      keys(21, 40),
      items(21, 40).filter((item) => item.id !== id(25)),
      keyOf,
    );
    expect(shownIds(next)).toEqual([...keys(1, 24), ...keys(26, 40)]);
    expect(nextKeys(next)).toEqual(keys(41, 45));
  });

  it('하트를 끄거나 팔로우를 끊으면 펼쳐 둔 뒤쪽에서도 그것만 빠지고, 앞쪽은 새 내용으로 바뀐다', () => {
    const order = keys(1, 45).filter((key) => key !== id(33));
    const next = renewItems(
      openedAll(45),
      { order, first: items(1, 20, '새 내용'), serverNow: '새 시각' },
      keyOf,
    );
    expect(shownIds(next)).toEqual(order);
    expect(nextKeys(next)).toEqual([]);
    expect(shownItems(next)[0]).toEqual({ id: id(1), text: '새 내용' });
    expect(shownItems(next)[20]).toEqual({ id: id(21), text: '더 받음' });
    expect(next.serverNow).toBe('새 시각');
  });

  it('앞쪽에서 하나가 빠져도 펼쳐 둔 것은 그대로 남는다', () => {
    const order = keys(1, 45).filter((key) => key !== id(3));
    const next = renewItems(
      openedAll(45),
      { order, first: items(1, 21).filter((item) => item.id !== id(3)), serverNow: '새 시각' },
      keyOf,
    );
    expect(shownIds(next)).toEqual(order);
  });

  it('새 순서대로 보인다. 앞에 새로 생긴 것도 끼워 넣고, 이미 받은 것은 다시 묻지 않는다', () => {
    // 100번이 새로 생기고 40번이 맨 앞으로 왔다(팔로우한 샵에 더 빠른 매물이 올라왔을 때)
    const order = [id(100), id(40), ...keys(1, 39), ...keys(41, 45)];
    const next = renewItems(
      openedAll(45),
      {
        order,
        first: [...items(100, 100), ...items(40, 40), ...items(1, 18)],
        serverNow: '새 시각',
      },
      keyOf,
    );
    expect(shownIds(next)).toEqual(order);
    expect(nextKeys(next)).toEqual([]);
  });

  it('더 받는 동안 서버가 화면을 새로 보냈으면, 이제 목록에 없는 것은 늦게 와도 보이지 않는다', () => {
    const order = keys(1, 45).filter((key) => key !== id(25));
    const renewed = renewItems(
      opened(45),
      { order, first: items(1, 20), serverNow: '새 시각' },
      keyOf,
    );
    const next = addItems(renewed, keys(21, 40), items(21, 40), keyOf);
    expect(shownIds(next)).toEqual([...keys(1, 24), ...keys(26, 40)]);
  });

  it('없어졌던 것도 서버가 새로 보낸 순서에 다시 있으면 받는다', () => {
    const gone = addItems(opened(21), [id(21)], [], keyOf);
    expect(nextKeys(gone)).toEqual([]);
    const next = renewItems(
      gone,
      { order: keys(1, 21), first: items(1, 20), serverNow: '새 시각' },
      keyOf,
    );
    expect(nextKeys(next)).toEqual([id(21)]);
  });
});
