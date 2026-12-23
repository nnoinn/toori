// 매물 목록 사이 광고 카드(A-110 list_card)의 자리. 화면 없이 테스트한다.
// - 한 줄씩 보는 목록(거리순이 아닌 정렬): 매물 6개마다 1개라서 6번째·12번째… 매물 뒤에 넣는다
// - 샵별로 묶인 목록(거리순): 묶음의 매물 수(접혀 있어도 그 샵 매물 전부)를 더해 가다가 6개 이상이 된 묶음 바로 뒤에 넣고,
//   거기서부터 다시 0개부터 센다. 11/30 nnoinn "6개를 넘긴 샵 묶음 다음"(#671)을 한 줄 목록과 간격이 같게 읽었다(12/6 정찬형)
// - 광고가 여러 개면 자리마다 순서대로 돌려 쓴다(#751 Q2 제안)

/** 광고 카드 하나를 넣는 매물 수(A-110 🟡 "매물 6개마다 1개") */
export const LIST_AD_EVERY = 6;

/**
 * 광고를 바로 뒤에 넣을 줄 번호(0부터). sizes[i]는 i번째 줄에 든 매물 수다(한 줄 목록은 1, 샵 묶음은 그 샵 매물 수).
 * 매물 수를 더해 가다가 every개 이상이 되면 그 줄 뒤에 넣고 다시 0부터 센다. 매물이 많은 묶음 하나 뒤에도 하나만 넣는다
 */
export function adBreaks(sizes: readonly number[], every: number = LIST_AD_EVERY): number[] {
  const breaks: number[] = [];
  let count = 0;
  sizes.forEach((size, index) => {
    count += size;
    if (count >= every) {
      breaks.push(index);
      count = 0;
    }
  });
  return breaks;
}

/** 목록에 그릴 줄 하나: 원래 줄(index는 원래 목록에서의 번호) 또는 광고(order는 몇 번째 광고 자리인지, 0부터) */
export type ListRow<T, A> =
  { kind: 'entry'; entry: T; index: number } | { kind: 'ad'; ad: A; order: number };

/**
 * 목록 줄 사이에 광고를 끼운다. 자리는 adBreaks로 정하고, 광고는 자리마다 받은 순서대로 돌려 쓴다(A, B, A …).
 * 광고가 없으면 원래 줄만 그대로 돌려준다
 */
export function withListAds<T, A>(
  entries: readonly T[],
  sizeOf: (entry: T) => number,
  ads: readonly A[],
): ListRow<T, A>[] {
  const breaks = ads.length > 0 ? new Set(adBreaks(entries.map(sizeOf))) : new Set<number>();
  const rows: ListRow<T, A>[] = [];
  let order = 0;
  entries.forEach((entry, index) => {
    rows.push({ kind: 'entry', entry, index });
    if (breaks.has(index)) {
      rows.push({ kind: 'ad', ad: ads[order % ads.length], order });
      order += 1;
    }
  });
  return rows;
}
