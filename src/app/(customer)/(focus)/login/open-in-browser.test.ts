import { describe, expect, it } from 'vitest';

import { loginPath } from '@/server/auth/paths';

import { openInBrowserHref } from './open-in-browser';

const ANDROID =
  'Mozilla/5.0 (Linux; Android 15; SM-S921N; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/140.0.0.0 Mobile Safari/537.36';
const CHROME = ANDROID.replace('; wv', '');
const IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148';
const SITE = 'https://toori.kr';
const LOGIN = `${SITE}${loginPath('customer', '/slots/11111111-1111-4111-8111-111111111111?from=share')}`;

/** 여는 주소가 폰의 기본 브라우저에 넘기는 값 */
const opened = (href: string | null) => [...new URL(href ?? '').searchParams];

describe('openInBrowserHref (AUTH-26)', () => {
  it.each([
    ['안드로이드', `${ANDROID} KAKAOTALK 25.8.0`],
    ['아이폰', `${IPHONE} KAKAOTALK 25.8.0`],
  ])('카카오톡 안이면(%s) 지금 주소를 next까지 그대로 연다', (_phone, userAgent) => {
    const href = openInBrowserHref(userAgent, LOGIN);
    expect(href).toMatch(/^kakaotalk:\/\/web\/openExternal\?url=/);
    expect(opened(href)).toEqual([['url', LOGIN]]);
  });

  it.each([
    ['크롬', CHROME],
    ['사파리', `${IPHONE} Version/18.5 Safari/604.1`],
    ['인스타그램 안', `${ANDROID} Instagram 390.0.0.0.0 Android`],
  ])('카카오톡이 아니면(%s) 없다', (_browser, userAgent) => {
    expect(openInBrowserHref(userAgent, LOGIN)).toBeNull();
  });

  it('주소에 url을 붙여 보내도 그 사이트가 아니라 지금 화면을 연다', () => {
    const tricked = `${SITE}/login?mode=customer&url=https://evil.example&next=//evil.example`;
    expect(opened(openInBrowserHref(`${ANDROID} KAKAOTALK 25.8.0`, tricked))).toEqual([
      ['url', tricked],
    ]);
  });
});
