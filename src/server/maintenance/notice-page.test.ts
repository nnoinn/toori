// 전체 점검 안내 한 장(A-117, OPS-22). 문구의 근거: docs/stage3-spec.md A-117 "서비스 점검 중이에요 · 04:00에 다시 열어요"

import { existsSync, readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { KAKAO_CHANNEL_URL } from '@/lib/site';

import { maintenanceNoticeHtml, NOTICE_COLORS } from './notice-page';

const NOW = new Date('2026-12-20T03:00:00+09:00');
const ENDS = new Date('2026-12-20T04:00:00+09:00');

describe('점검 안내 문구', () => {
  it('점검 중이라는 것, 다시 여는 시각, 방금 결제한 손님 안내, 문의할 곳을 알린다', () => {
    const html = maintenanceNoticeHtml({ endsAt: ENDS, message: null }, NOW);
    expect(html).toContain('<h1>서비스 점검 중이에요</h1>');
    expect(html).toContain('04:00에 다시 열어요');
    expect(html).toContain('점검하는 동안에는 예약과 매물 등록을 잠시 쉬어요.');
    expect(html).toContain('방금 결제했다면 점검이 끝난 뒤 내 예약에서 확인해 주세요.');
    expect(html).toContain(`href="${KAKAO_CHANNEL_URL}"`);
  });

  it('운영자가 쓴 문구가 있으면 기본 문구 대신 보여 준다', () => {
    const html = maintenanceNoticeHtml({ endsAt: ENDS, message: '서버를 옮기고 있어요.' }, NOW);
    expect(html).toContain('서버를 옮기고 있어요.');
    expect(html).not.toContain('점검하는 동안에는');
  });

  it('운영자가 쓴 문구는 태그로 읽히지 않는다', () => {
    const message = `<script>alert("1")</script> & '2'`;
    const html = maintenanceNoticeHtml({ endsAt: null, message }, NOW);
    expect(html).not.toContain('<script');
    expect(html).toContain('&lt;script&gt;alert(&quot;1&quot;)&lt;/script&gt; &amp; &#39;2&#39;');
  });
});

describe('점검 안내 모양', () => {
  it('색이 globals.css의 테마 토큰과 같고, 모두 안내에 쓰인다', () => {
    const css = readFileSync('src/app/globals.css', 'utf8');
    const html = maintenanceNoticeHtml({ endsAt: null, message: null }, NOW);
    for (const [name, value] of Object.entries(NOTICE_COLORS)) {
      expect(css).toContain(`\n  --${name}: ${value};`);
      expect(html).toContain(` ${value};`);
    }
  });

  it('로고 파일이 있다', () => {
    const html = maintenanceNoticeHtml({ endsAt: null, message: null }, NOW);
    const src = /<img src="([^"]+)"/.exec(html)?.[1];
    expect(src && existsSync(`public${src}`)).toBe(true);
  });
});
