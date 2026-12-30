// 눌러서 정렬하는 표 제목(#1075). 누르면 어느 주소로 가는지와 지금 순서를 무엇으로 알리는지 본다

import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import type { ListSort, SortRule } from './list-sort';
import { SortableHead } from './sortable-head';

const RULE = {
  columns: { shop: 'asc', amount: 'desc' },
  initial: { column: 'amount', direction: 'desc' },
} satisfies SortRule<'shop' | 'amount'>;

const render = (column: 'shop' | 'amount', sort: ListSort<'shop' | 'amount'>) =>
  renderToStaticMarkup(
    createElement(SortableHead<'shop' | 'amount'>, {
      label: '결제액',
      column,
      rule: RULE,
      sort,
      href: (value) => `/list?sort=${value}`,
    }),
  );

describe('눌러서 정렬하는 표 제목', () => {
  it('지금 정렬한 열은 순서를 알리고, 누르면 반대 순서로 간다', () => {
    const down = render('amount', { column: 'amount', direction: 'desc' });
    expect(down).toContain('aria-sort="descending"');
    expect(down).toContain('href="/list?sort=amount_asc"');
    const up = render('amount', { column: 'amount', direction: 'asc' });
    expect(up).toContain('aria-sort="ascending"');
    expect(up).toContain('href="/list?sort=amount_desc"');
    // 화살표가 반대다
    expect(down).toContain('lucide-arrow-down');
    expect(up).toContain('lucide-arrow-up');
  });

  it('정렬하지 않은 열은 순서를 알리지 않고, 누르면 그 열의 처음 순서로 간다', () => {
    const html = render('shop', { column: 'amount', direction: 'desc' });
    expect(html).not.toContain('aria-sort');
    expect(html).toContain('href="/list?sort=shop_asc"');
  });
});
