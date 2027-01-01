// 사진·링크 화면 옆 "손님에게 이렇게 보여요"(#839 ②). 고치는 사진·링크가 손님 화면과 같은 규칙으로 보이는지 본다

import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

import { linkPreview, photoPreview, previewMenus } from './images-preview';
import { ImagesPreviewPanel } from './images-preview-panel';

const IMAGES = [
  { id: 'main', url: 'https://img.test/main.jpg', menuId: null },
  { id: 'a', url: 'https://img.test/a.jpg', menuId: 'perm' },
  { id: 'b', url: 'https://img.test/b.jpg', menuId: null },
  { id: 'c', url: 'https://img.test/c.jpg', menuId: 'perm' },
];
const MENUS = [
  { id: 'cut', name: '커트' },
  { id: 'perm', name: '디자인 펌' },
];

describe('사진 미리보기', () => {
  it('샵 프로필은 모든 사진을 화면에 보이는 순서대로 보여 준다', () => {
    expect(photoPreview(IMAGES, null)).toEqual(IMAGES.map((image) => image.url));
  });

  it('메뉴를 고르면 손님 매물 상세처럼 그 메뉴에 이은 사진만 보여 준다(대표 사진도 빠진다)', () => {
    expect(photoPreview(IMAGES, 'perm')).toEqual([
      'https://img.test/a.jpg',
      'https://img.test/c.jpg',
    ]);
  });

  it('고를 수 있는 메뉴는 사진을 이어 둔 메뉴뿐이고 메뉴 순서대로다', () => {
    expect(previewMenus(IMAGES, MENUS)).toEqual([{ id: 'perm', name: '디자인 펌' }]);
    const both = [...IMAGES, { id: 'd', url: 'https://img.test/d.jpg', menuId: 'cut' }];
    expect(previewMenus(both, MENUS).map((menu) => menu.name)).toEqual(['커트', '디자인 펌']);
  });
});

describe('링크 미리보기', () => {
  it('저장할 수 있는 주소만 저장할 때처럼 다듬어 보여 준다', () => {
    expect(
      linkPreview({ instagramUrl: ' https://www.instagram.com/toori ', naverPlaceUrl: '' }),
    ).toEqual({ instagramUrl: 'https://www.instagram.com/toori', naverPlaceUrl: null });
  });

  it('한 칸이 틀려도 맞는 칸은 보여 준다', () => {
    expect(
      linkPreview({
        instagramUrl: 'https://example.com/toori',
        naverPlaceUrl: 'https://naver.me/abc',
      }),
    ).toEqual({ instagramUrl: null, naverPlaceUrl: 'https://naver.me/abc' });
  });
});

describe('미리보기 칸', () => {
  const render = (images: typeof IMAGES, menuId: string | null, instagramUrl = '') =>
    renderToStaticMarkup(
      createElement(ImagesPreviewPanel, {
        images,
        menus: MENUS,
        links: { instagramUrl, naverPlaceUrl: '' },
        menuId,
        onMenuChange: vi.fn(),
      }),
    );

  it('이은 메뉴가 있으면 샵 프로필과 그 메뉴 매물을 고를 수 있다', () => {
    const html = render(IMAGES, 'perm');
    expect(html).toContain('샵 프로필');
    expect(html).toContain('디자인 펌 매물');
    expect(html).not.toContain('커트 매물');
  });

  it('이은 메뉴가 없으면 고르는 칸이 없다', () => {
    const plain = IMAGES.map((image) => ({ ...image, menuId: null }));
    expect(render(plain, null)).not.toContain('<select');
  });

  it('보던 메뉴에서 사진을 모두 떼면 샵 프로필로 돌아간다', () => {
    const one = [IMAGES[0], { ...IMAGES[1], menuId: 'cut' }];
    const html = render(one, 'perm');
    expect(html).toContain('main.jpg');
    expect(html).toMatch(/<option value="" selected="">샵 프로필/);
  });

  it('링크 버튼은 손님 화면과 같은 부품이고, 틀린 주소면 없다', () => {
    expect(render(IMAGES, null, 'https://www.instagram.com/toori')).toContain(
      'href="https://www.instagram.com/toori"',
    );
    expect(render(IMAGES, null, 'https://example.com/toori')).not.toContain('인스타그램');
  });
});
