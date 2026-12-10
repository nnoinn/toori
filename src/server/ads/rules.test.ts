// 광고(A-110, 연결 27 #751) 순수 규칙.
// 기댓값의 근거: #751 본문(자리·LiveAd·clickHref·https만), docs/schema-v1.md ads(시작 ≤ 지금 < 끝, 켠 것만),
// 12/10 기본값(끝났거나 꺼진 광고는 세지 않고 고객 '/'·원장님 '/owner'로, 보인 수는 한 번에 20개까지)

import { describe, expect, it } from 'vitest';

import { AD_IMPRESSION_BATCH_MAX } from './limits';
import {
  adAudienceOf,
  adClickHref,
  adFallbackPath,
  adImageUrl,
  decideAdClick,
  isAdLive,
  isSafeAdLink,
  normalizeImpressionIds,
} from './rules';

const START = new Date('2099-01-01T00:00:00Z');
const END = new Date('2099-01-08T00:00:00Z');
const live = { enabled: true, startsAt: START, endsAt: END };

describe('자리와 주소', () => {
  it.each([
    ['home_banner', 'customer'],
    ['list_card', 'customer'],
    ['dashboard_banner', 'owner'],
    ['owner_benefit', 'owner'],
  ] as const)('%s 자리는 %s가 본다', (placement, audience) => {
    expect(adAudienceOf(placement)).toBe(audience);
  });

  it('누르면 오는 우리 주소와 그림 공개 주소(ad-images 버킷)', () => {
    expect(adClickHref('a1')).toBe('/api/ads/a1/click');
    expect(adImageUrl('https://x.supabase.co', 'ads/a1.webp')).toBe(
      'https://x.supabase.co/storage/v1/object/public/ad-images/ads/a1.webp',
    );
  });

  it('끝난 광고를 누르면 보낼 첫 화면: 고객 광고는 /, 원장님 광고는 /owner', () => {
    expect(adFallbackPath('customer')).toBe('/');
    expect(adFallbackPath('owner')).toBe('/owner');
  });
});

describe('광고 주소로 보내도 되는지 (https만)', () => {
  it.each([
    ['https://example.com/event?x=1', true],
    ['https://example.com', true],
    ['http://example.com', false],
    ['javascript:alert(1)', false],
    ['//example.com', false],
    ['/owner', false],
    ['https://user:pass@example.com', false],
    ['https://user@example.com', false],
    ['아무 글', false],
  ])('%s → %s', (url, expected) => {
    expect(isSafeAdLink(url)).toBe(expected);
  });
});

describe('지금 보일 광고 (켜 두었고 시작 ≤ 지금 < 끝)', () => {
  it('시작 시각에는 보이고 끝 시각에는 보이지 않는다', () => {
    expect(isAdLive(live, new Date(START.getTime() - 1))).toBe(false);
    expect(isAdLive(live, START)).toBe(true);
    expect(isAdLive(live, new Date(END.getTime() - 1))).toBe(true);
    expect(isAdLive(live, END)).toBe(false);
  });

  it('꺼 둔 광고는 기간 안이어도 보이지 않는다', () => {
    expect(isAdLive({ ...live, enabled: false }, START)).toBe(false);
  });
});

describe('광고를 눌렀을 때', () => {
  const ad = { ...live, audience: 'customer' as const, linkUrl: 'https://example.com/event' };

  it('지금 보일 광고면 누른 수를 세고 광고 주소로 보낸다', () => {
    expect(decideAdClick(ad, START)).toEqual({ count: true, to: 'https://example.com/event' });
  });

  it('끝났거나 꺼진 광고는 세지 않고 첫 화면으로 보낸다(원장님 광고는 /owner)', () => {
    expect(decideAdClick(ad, END)).toEqual({ count: false, to: '/' });
    expect(decideAdClick({ ...ad, enabled: false }, START)).toEqual({ count: false, to: '/' });
    expect(decideAdClick({ ...ad, audience: 'owner' }, END)).toEqual({
      count: false,
      to: '/owner',
    });
  });

  it('주소가 https가 아니면 기간 안이어도 세지 않고 첫 화면으로 보낸다', () => {
    expect(decideAdClick({ ...ad, linkUrl: 'http://example.com' }, START)).toEqual({
      count: false,
      to: '/',
    });
  });
});

describe('보인 수로 받은 id 정리', () => {
  const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

  it('목록이 아니면 빈 목록', () => {
    expect(normalizeImpressionIds('x')).toEqual([]);
    expect(normalizeImpressionIds(undefined)).toEqual([]);
  });

  it('uuid 모양만 남기고 겹치면 하나로', () => {
    expect(normalizeImpressionIds([id(1), 'x', 3, id(1), id(2)])).toEqual([id(1), id(2)]);
  });

  it(`앞에서부터 ${AD_IMPRESSION_BATCH_MAX}개까지만`, () => {
    const ids = Array.from({ length: AD_IMPRESSION_BATCH_MAX + 5 }, (_, n) => id(n));
    expect(normalizeImpressionIds(ids)).toEqual(ids.slice(0, AD_IMPRESSION_BATCH_MAX));
  });
});
