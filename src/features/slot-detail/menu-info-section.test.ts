// 매물 상세 '시술 정보' 칸의 가격(#839): 할인율이 0이면(원장님 메뉴 수정 화면 옆 미리보기) 정가만 보여 주고,
// 할인율이 있으면(손님이 보는 매물) 지금처럼 가격 부품(Price)으로 할인율·판매가·줄 그은 정가를 보여 준다. 서버에서 그린 HTML로 본다.

import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { Price } from '@/components/ui/price';

import { MenuInfoSection } from './menu-info-section';

const MENU = { name: '여성 커트', serviceType: '커트', durationMinutes: 60, description: null };

const html = (prices: { listPrice: number; salePrice: number; discountRate: number }) =>
  renderToStaticMarkup(createElement(MenuInfoSection, { menu: MENU, ...prices }));

describe('MenuInfoSection 가격', () => {
  it('할인율이 0이면(원장님 메뉴 미리보기) 할인율과 줄 그은 정가 없이 정가만 한 번 보여 준다', () => {
    const shown = html({ listPrice: 33500, salePrice: 33500, discountRate: 0 });
    expect(shown.match(/33,500원/g)).toHaveLength(1);
    expect(shown).not.toMatch(/>\d+%</);
    expect(shown).not.toContain('line-through');
    // 시술 정보 칸의 다른 줄은 그대로다
    expect(shown).toContain('여성 커트');
    expect(shown).toContain('1시간');
  });

  it('할인율이 있으면(손님이 보는 매물) 지금처럼 가격 부품(Price)으로 할인율·판매가·줄 그은 정가를 보여 준다', () => {
    // 정가 33,500원, 30% 할인 → 23,450원(CLAUDE.md 할인가 예시)
    const prices = { listPrice: 33500, salePrice: 23450, discountRate: 30 };
    const shown = html(prices);
    expect(shown).toContain(renderToStaticMarkup(createElement(Price, { ...prices, size: 'sm' })));
    expect(shown).toContain('>30%<');
    expect(shown).toContain('23,450원');
  });
});
