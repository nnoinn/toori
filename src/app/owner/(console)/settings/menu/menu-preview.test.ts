// 메뉴 창 옆 "손님에게 이렇게 보여요"(#839 ④). 저장하기 전 입력값이 손님 매물 상세의 부품에 그대로 들어가는지 본다

import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import type { MenuInput } from './menu';
import { MENU_PREVIEW_TEXTS, menuPreview } from './menu-preview';
import { MenuPreviewPanel } from './menu-preview-panel';

const DESIGNERS = [
  { id: 'd1', name: '지수', title: '실장' },
  { id: 'd2', name: '민호', title: null, hidden: true },
];
const INPUT: MenuInput = {
  serviceType: 'cut',
  name: ' 디자인 커트 ',
  listPrice: '33,500',
  durationMinutes: 90,
  description: ' 샴푸·드라이 포함\n예약 전 상담 ',
  designer: { kind: 'pick', id: 'd1' },
  extraOptions: [
    { id: 'o1', name: '어깨 아래', amount: '10,000', group: '기장' },
    { id: 'o2', name: ' 두피 케어 ', amount: '5,000', group: '' },
    { id: 'o3', name: '허리 아래', amount: '20,000', group: ' 기장 ' },
  ],
};

describe('메뉴 미리보기 값', () => {
  it('적는 값을 저장할 때처럼 다듬어 손님 화면 값으로 만든다', () => {
    expect(menuPreview(INPUT, DESIGNERS)).toEqual({
      menu: {
        name: '디자인 커트',
        serviceType: '커트',
        durationMinutes: 90,
        description: '샴푸·드라이 포함\n예약 전 상담',
      },
      listPrice: 33_500,
      designerName: '지수',
      // 같은 묶음은 저장할 때처럼 붙는다
      extraOptions: [
        { id: 'o1', name: '어깨 아래', amount: 10_000, group: '기장' },
        { id: 'o3', name: '허리 아래', amount: 20_000, group: '기장' },
        { id: 'o2', name: '두피 케어', amount: 5_000 },
      ],
    });
  });

  it('이름이나 정가가 비면 미리보기 없이 안내만 보여 준다', () => {
    expect(menuPreview({ ...INPUT, name: '  ' }, DESIGNERS)).toBeNull();
    expect(menuPreview({ ...INPUT, listPrice: '' }, DESIGNERS)).toBeNull();
    expect(menuPreview({ ...INPUT, listPrice: '0' }, DESIGNERS)).toBeNull();
  });

  it('이름이나 금액을 아직 적지 않은 옵션 줄은 빼고, 다 적으면 나온다', () => {
    const options = (extraOptions: MenuInput['extraOptions']) =>
      menuPreview({ ...INPUT, extraOptions }, DESIGNERS)?.extraOptions;
    expect(options(undefined)).toEqual([]);
    expect(
      options([
        { id: 'a', name: '', amount: '5,000', group: '' },
        { id: 'b', name: '기장 추가', amount: '', group: '' },
        { id: 'c', name: '숱 추가', amount: '3,000', group: '' },
      ]),
    ).toEqual([{ id: 'c', name: '숱 추가', amount: 3_000 }]);
  });

  it('디자이너는 정하지 않았으면 없고, 고른 디자이너는 직급 없이 이름만이다(손님 화면과 같게)', () => {
    const name = (designer: MenuInput['designer']) =>
      menuPreview({ ...INPUT, designer }, DESIGNERS)?.designerName;
    expect(name({ kind: 'none' })).toBeNull();
    expect(name(undefined)).toBeNull();
    expect(name({ kind: 'pick', id: 'd2' })).toBe('민호');
    expect(name({ kind: 'pick', id: 'gone' })).toBeNull();
  });
});

describe('메뉴 미리보기 칸', () => {
  const text = (input: MenuInput) =>
    renderToStaticMarkup(createElement(MenuPreviewPanel, { input, designers: DESIGNERS }))
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

  it('손님 매물 상세처럼 이름·디자이너·옵션·시술 정보가 나오고, 가격은 정가만 보인다', () => {
    const shown = text(INPUT);
    expect(shown).toContain('디자인 커트 · 지수');
    expect(shown).toContain('두피 케어 +5,000원');
    // 서비스 종류는 손님에게 보이는 이름이다(cut이 아니라 커트)
    expect(shown).toContain('서비스 종류 커트 걸리는 시간 1시간 30분 가격 33,500원');
    expect(shown).toContain('샴푸·드라이 포함');
    expect(shown).not.toContain('%');
    expect(shown).toContain(MENU_PREVIEW_TEXTS.priceNote);
  });

  it('미리보기 안은 눌러지지 않는다(inert)', () => {
    const html = renderToStaticMarkup(
      createElement(MenuPreviewPanel, { input: INPUT, designers: DESIGNERS }),
    );
    expect(html).toMatch(/<div inert=""[^>]*>[^]*디자인 커트/);
  });

  it('이름과 정가를 적기 전에는 안내만 보인다', () => {
    const shown = text({ ...INPUT, name: '', listPrice: '' });
    expect(shown).toBe(`${MENU_PREVIEW_TEXTS.title} ${MENU_PREVIEW_TEXTS.waiting}`);
  });
});
