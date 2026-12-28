import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { describe, expect, it } from 'vitest';

import { Price } from './price';

describe('가격 표시', () => {
  const html = renderToStaticMarkup(
    createElement(Price, { listPrice: 33_500, salePrice: 23_450, discountRate: 30 }),
  );

  it('할인율·할인가·정가를 받은 값 그대로 보여 준다', () => {
    expect(html).toContain('30%');
    expect(html).toContain('23,450원');
    expect(html).toContain('33,500원');
  });

  it('자리가 좁으면 금액이 통째로 아랫줄로 가고, 금액 안에서는 줄을 바꾸지 않는다(사파리에서 "33," / "500원"으로 꺾였다)', () => {
    const box = html.match(/^<span class="([^"]+)"/)?.[1].split(' ') ?? [];
    expect(box).toEqual(expect.arrayContaining(['flex-wrap', 'whitespace-nowrap']));
  });
});
