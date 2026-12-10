import { describe, expect, it } from 'vitest';

import { adBreaks, LIST_AD_EVERY, type ListRow, withListAds } from './list-ads';

// 매물 목록 사이 광고 카드(A-110 list_card): 매물 6개마다 1개, 샵별로 묶인 목록은 매물 수를 세어
// 6개를 넘긴 샵 묶음 다음(docs/stage3-spec.md A-110, 11/30 nnoinn #671). 기댓값은 문서의 6을 그대로 쓴다
const ones = (count: number) => Array.from({ length: count }, () => 1);

/** 줄을 읽기 쉬운 글자로: 원래 줄은 그 값, 광고는 [광고 이름] */
function names<T>(rows: ListRow<T, string>[]): string[] {
  return rows.map((row) => (row.kind === 'entry' ? String(row.entry) : `[${row.ad}]`));
}

describe('목록 사이 광고 카드 자리 (A-110)', () => {
  it('매물 6개마다 1개다', () => {
    expect(LIST_AD_EVERY).toBe(6);
  });

  it('한 줄씩 보는 목록은 6번째·12번째 매물 뒤에 넣는다', () => {
    expect(adBreaks(ones(13))).toEqual([5, 11]);
  });

  it('매물이 6개보다 적으면 넣지 않고, 딱 6개면 6번째 매물 뒤에 하나를 넣는다', () => {
    expect(adBreaks([])).toEqual([]);
    expect(adBreaks(ones(5))).toEqual([]);
    expect(adBreaks(ones(6))).toEqual([5]);
  });

  it('샵 묶음은 매물 수를 더해 6개 이상이 된 묶음 뒤에 넣고, 거기서부터 다시 센다', () => {
    // 2+3+4 = 9개 → 세 번째 묶음 뒤, 다시 1+5 = 6개 → 다섯 번째 묶음 뒤, 남은 2개는 모자라서 없다
    expect(adBreaks([2, 3, 4, 1, 5, 2])).toEqual([2, 4]);
  });

  it('매물이 많은 묶음 하나 뒤에는 광고를 하나만 넣는다', () => {
    expect(adBreaks([10, 1])).toEqual([0]);
    expect(adBreaks([13, 3, 3])).toEqual([0, 2]);
  });
});

describe('목록 줄 사이에 광고 끼우기 (A-110)', () => {
  it('광고는 그 자리 바로 뒤에 들어가고, 원래 줄은 원래 번호를 그대로 가진다', () => {
    const rows = withListAds(['a', 'b', 'c', 'd', 'e', 'f', 'g'], () => 1, ['광고1']);
    expect(names(rows)).toEqual(['a', 'b', 'c', 'd', 'e', 'f', '[광고1]', 'g']);
    expect(rows[6]).toEqual({ kind: 'ad', ad: '광고1', order: 0 });
    expect(rows[7]).toEqual({ kind: 'entry', entry: 'g', index: 6 });
  });

  it('광고가 여러 개면 자리마다 받은 순서대로 돌려 쓴다', () => {
    const rows = withListAds(ones(18), () => 1, ['A', 'B']);
    expect(rows.filter((row) => row.kind === 'ad')).toEqual([
      { kind: 'ad', ad: 'A', order: 0 },
      { kind: 'ad', ad: 'B', order: 1 },
      { kind: 'ad', ad: 'A', order: 2 },
    ]);
  });

  it('보일 광고가 없으면 원래 줄만 그대로 둔다', () => {
    const rows = withListAds(ones(13), () => 1, []);
    expect(rows).toHaveLength(13);
    expect(rows.every((row) => row.kind === 'entry')).toBe(true);
  });

  it('샵 묶음은 묶음에 든 매물 수로 센다', () => {
    const groups = [
      { shop: 'x', count: 4 },
      { shop: 'y', count: 2 },
      { shop: 'z', count: 3 },
    ];
    const rows = withListAds(groups, (group) => group.count, ['광고']);
    expect(rows.map((row) => (row.kind === 'entry' ? row.entry.shop : `[${row.ad}]`))).toEqual([
      'x',
      'y',
      '[광고]',
      'z',
    ]);
  });
});
