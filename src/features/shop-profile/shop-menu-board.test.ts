// 샵 프로필 메뉴판 그리기(C-309, 12/19 회의 #932): 종류 제목, 줄의 소요 시간, 옵션 접기를 서버에서 그린 HTML로 본다.

import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import type { ShopMenuItem } from '@/app/(customer)/(tabs)/shops/[shopId]/types';

import { ShopMenuBoard } from './shop-menu-board';

const html = (menus: ShopMenuItem[]) =>
  renderToStaticMarkup(createElement(ShopMenuBoard, { menus }));

const CUT: ShopMenuItem = {
  menuId: 'm-cut',
  name: '여성 커트',
  listPrice: 25000,
  designerName: '지수',
  serviceType: 'cut',
  durationMinutes: 90,
  extraOptions: [],
};
const PERM: ShopMenuItem = {
  menuId: 'm-perm',
  name: '디자인 펌',
  listPrice: 98000,
  designerName: null,
  serviceType: 'perm',
  durationMinutes: 150,
  extraOptions: [
    { id: 'o1', name: '기장 추가', amount: 10000 },
    { id: 'o2', name: '숱 많음', amount: 5000 },
  ],
};

describe('ShopMenuBoard', () => {
  it('종류 제목(h3)은 정책 목록 순서이고, 줄마다 이름·디자이너·정가·소요 시간을 보여 준다', () => {
    const shown = html([PERM, CUT]);
    const titles = [...shown.matchAll(/<h3[^>]*>([^<]+)<\/h3>/g)].map((match) => match[1]);
    expect(titles).toEqual(['커트', '펌']);
    expect(shown).toContain('여성 커트');
    expect(shown).toContain('지수');
    expect(shown).toContain('25,000원');
    expect(shown).toContain('1시간 30분');
    expect(shown).toContain('2시간 30분');
  });

  it('옵션이 있는 메뉴만 "추가 요금 옵션 N개"로 접어 두고, 옵션 줄은 접힌 칸 안에 상자 제목 없이 있다', () => {
    const shown = html([CUT, PERM]);
    // 접는 칸은 옵션이 있는 펌에만 하나
    expect(shown.match(/<details/g)).toHaveLength(1);
    const details = shown.slice(shown.indexOf('<details'), shown.indexOf('</details>'));
    expect(details).toContain('추가 요금 옵션 2개');
    expect(details).toContain('기장 추가');
    expect(details).toContain('+10,000원');
    expect(details).toContain('숱 많음');
    // 접는 칸 제목이 있어서 상자 제목("추가 요금 옵션")은 따로 두지 않는다
    expect(details).not.toMatch(/>추가 요금 옵션</);
    // 커트 줄(접는 칸 앞)에는 옵션 글자가 없다
    expect(shown.slice(0, shown.indexOf('<details'))).not.toContain('추가 요금 옵션');
  });

  it('옵션이 없는 메뉴만 있으면 접는 칸이 없다', () => {
    const shown = html([CUT, { ...CUT, menuId: 'm-cut-2', name: '남성 커트', extraOptions: [] }]);
    expect(shown).not.toContain('<details');
    expect(shown).not.toContain('추가 요금 옵션');
  });

  it('종류·소요 시간·옵션을 넘기지 않으면(원장님 샵 정보 미리보기) 제목 없이 이름·정가만 보인다', () => {
    const shown = html([
      { menuId: 'p1', name: '커트', listPrice: 20000, designerName: null },
      { menuId: 'p2', name: '펌', listPrice: 80000, designerName: '민지' },
    ]);
    expect(shown).not.toContain('<h3');
    expect(shown).not.toContain('<details');
    expect(shown).not.toMatch(/\d+분|\d+시간/);
    expect(shown).toContain('20,000원');
    expect(shown).toContain('민지');
    expect(shown.indexOf('커트')).toBeLessThan(shown.indexOf('펌'));
  });
});
