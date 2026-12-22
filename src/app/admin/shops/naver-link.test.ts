// 운영자 화면의 네이버 링크(#966). 기댓값의 근거: Issue #966(12/22 nnoinn), docs/stage3-spec.md A-113

import { describe, expect, it } from 'vitest';

import { naverLink } from './naver-link';

describe('네이버 링크', () => {
  it('원장님이 적은 네이버 플레이스 주소가 있으면 그 주소를 여는 [네이버에서 보기]', () => {
    expect(naverLink({ name: '샘플 헤어', naverPlaceUrl: ' https://naver.me/abc123 ' })).toEqual({
      label: '네이버에서 보기',
      href: 'https://naver.me/abc123',
    });
  });

  it('주소가 없으면 네이버 지도에서 샵 이름으로 찾는 [네이버에서 찾기]', () => {
    for (const naverPlaceUrl of [null, '', '  ']) {
      expect(naverLink({ name: '헤어', naverPlaceUrl })).toEqual({
        label: '네이버에서 찾기',
        href: 'https://map.naver.com/p/search/%ED%97%A4%EC%96%B4',
      });
    }
  });

  it('https가 아니거나 주소가 아닌 값은 걸지 않고 찾기로 간다', () => {
    for (const naverPlaceUrl of ['http://naver.me/abc', 'javascript:alert(1)', 'naver.me/abc']) {
      expect(naverLink({ name: '헤어', naverPlaceUrl }).label).toBe('네이버에서 찾기');
    }
  });

  it('샵 이름의 빈칸·&·/·?·#도 주소를 깨뜨리지 않고 이름 그대로 찾는다', () => {
    const name = 'A&B 헤어/네일 #1?';
    const { href } = naverLink({ name: ` ${name} `, naverPlaceUrl: null });
    const url = new URL(href);
    expect([url.origin, url.search, url.hash]).toEqual(['https://map.naver.com', '', '']);
    expect(url.pathname.split('/')).toHaveLength(4);
    expect(decodeURIComponent(url.pathname.split('/')[3])).toBe(name);
  });
});
