// 운영자 목록의 거르기 줄(#1075). 고른 값이 칸에 남는지, 검색 칸과 한 번에 보내는지 본다

import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { DateRangeFields, FilterForm, RegionField } from './filter-form';
import { SearchField } from './search-form';

const REGIONS = [
  { code: '41273', name: '안산시 단원구' },
  { code: '41271', name: '안산시 상록구' },
];

describe('운영자 목록 거르기 줄', () => {
  it('지킬 값은 숨은 칸으로 보내고, 고른 조건이 있을 때만 [거르기 지우기]가 보인다', () => {
    const render = (clearHref: string | null) =>
      renderToStaticMarkup(
        FilterForm({
          id: 'filter',
          action: '/list',
          hidden: { tab: 'slots' },
          clearHref,
          children: null,
        }),
      );
    expect(render(null)).toContain('<input type="hidden" name="tab" value="slots"/>');
    expect(render(null)).not.toContain('거르기 지우기');
    expect(render('/list?tab=slots')).toMatch(/href="\/list\?tab=slots"[^>]*>거르기 지우기</);
  });

  it('검색 칸과 [검색]은 떨어져 있어도 거르기 줄의 폼으로 보낸다', () => {
    const html = renderToStaticMarkup(
      createElement(SearchField, {
        formId: 'filter',
        query: '커트',
        label: '찾기',
        placeholder: '',
      }),
    );
    expect(html).not.toContain('<form');
    expect(html.match(/form="filter"/g)).toHaveLength(2);
    expect(html).toContain('value="커트"');
  });

  it('고른 날짜와 지역이 칸에 남는다. 샵이 없는 지역을 주소로 열어도 그 지역이 골라져 있다', () => {
    const dates = renderToStaticMarkup(
      createElement(DateRangeFields, {
        range: { from: '2026-12-01', to: null },
        startLabel: '기간 시작',
        endLabel: '기간 끝',
      }),
    );
    expect(dates).toMatch(/name="from"[^>]*value="2026-12-01"/);
    expect(dates).toMatch(/name="to"[^>]*value=""/);
    const none = createElement(DateRangeFields, {
      range: { from: null, to: '2026-12-31' },
      startLabel: '기간 시작',
      endLabel: '기간 끝',
    });
    expect(renderToStaticMarkup(none)).toMatch(/name="from"[^>]*value=""/);
    expect(renderToStaticMarkup(none)).toMatch(/name="to"[^>]*value="2026-12-31"/);

    const region = (value: string | null) =>
      renderToStaticMarkup(createElement(RegionField, { regions: REGIONS, value }));
    const selected = /<option value="(\d*)" selected="">([^<]*)</;
    expect(region('41271').match(selected)?.slice(1)).toEqual(['41271', '안산시 상록구']);
    expect(region(null).match(selected)?.slice(1)).toEqual(['', '모든 지역']);
    expect(region('41390').match(selected)?.slice(1)).toEqual(['41390', '시흥시']);
    // 이미 있는 지역을 두 번 넣지 않는다
    expect(region('41271').match(/value="41271"/g)).toHaveLength(1);
  });
});
