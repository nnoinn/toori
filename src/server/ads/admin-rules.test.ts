// 운영자 광고 관리(A-110 ②) 입력 확인·광고 상태·그림 비율.
// 기댓값의 근거: docs/stage3-spec.md A-110(대상·자리·설명 한 줄 40자·링크·기간·순서), #751(설명은 목록 사이 카드만, https만),
// 12/10 기본값(제목 30자, 순서 0~999, 자리 비율이 아니면 경고만: 배너 3:1, 목록 사이 카드 정사각형 12/10 nnoinn #823 리뷰)

import { describe, expect, it } from 'vitest';

import { AD_PLACEMENTS } from '@/db/schema/ads';
import { AD_DESCRIPTION_MAX, AD_SORT_ORDER_MAX, AD_TITLE_MAX } from '@/server/policy/ads';

import {
  AD_PLACEMENT_AUDIENCE,
  adImageGuide,
  adImageRatioWarning,
  adPlacementOptionText,
  isAdImageRatioOff,
} from './admin-labels';
import { adStateOf, checkAdInput } from './admin-rules';

const PATH = 'ads/00000000-0000-4000-8000-000000000001.png';
const okPath = (path: unknown) => path === PATH;
const BASE = {
  audience: 'customer',
  placement: 'list_card',
  imagePath: PATH,
  title: ' 투리 광고 ',
  description: ' 새 할인 소식 ',
  linkUrl: ' https://example.com/event ',
  startsAt: '2099-01-01T09:00:00+09:00',
  endsAt: '2099-01-08T09:00:00+09:00',
  sortOrder: 0,
  enabled: true,
};

function problemOf(patch: Record<string, unknown>) {
  const result = checkAdInput({ ...BASE, ...patch }, okPath);
  return result.ok ? null : result.problem;
}

describe('자리마다 보는 대상', () => {
  it('화면용 표가 DB 스키마의 자리 목록과 같다', () => {
    const fromSchema = Object.entries(AD_PLACEMENTS).flatMap(([audience, list]) =>
      list.map((placement) => [placement, audience]),
    );
    expect(Object.entries(AD_PLACEMENT_AUDIENCE).sort()).toEqual(fromSchema.sort());
  });
});

describe('광고 입력 확인', () => {
  it('맞는 값은 앞뒤 빈칸을 빼고 시각을 바꿔 저장할 모양으로 만든다', () => {
    expect(checkAdInput(BASE, okPath)).toEqual({
      ok: true,
      data: {
        audience: 'customer',
        placement: 'list_card',
        imagePath: PATH,
        title: '투리 광고',
        description: '새 할인 소식',
        linkUrl: 'https://example.com/event',
        startsAt: new Date('2099-01-01T00:00:00Z'),
        endsAt: new Date('2099-01-08T00:00:00Z'),
        sortOrder: 0,
        enabled: true,
      },
    });
  });

  it('대상에 맞지 않는 자리·모르는 대상은 PLACEMENT', () => {
    expect(problemOf({ placement: 'dashboard_banner' })).toBe('PLACEMENT');
    expect(problemOf({ audience: 'admin' })).toBe('PLACEMENT');
    expect(problemOf({ audience: 'owner', placement: 'owner_benefit' })).toBeNull();
  });

  it('그림 경로가 확인을 통과하지 못하면 IMAGE', () => {
    expect(problemOf({ imagePath: 'ads/other.png' })).toBe('IMAGE');
  });

  it(`제목은 앞뒤 빈칸을 빼고 1~${AD_TITLE_MAX}자(한글 한 글자도 1)`, () => {
    expect(problemOf({ title: '   ' })).toBe('TITLE');
    expect(problemOf({ title: '가'.repeat(AD_TITLE_MAX) })).toBeNull();
    expect(problemOf({ title: '가'.repeat(AD_TITLE_MAX + 1) })).toBe('TITLE');
  });

  it(`설명은 목록 사이 카드에서만 ${AD_DESCRIPTION_MAX}자까지 저장하고, 비우거나 배너 자리면 null`, () => {
    expect(problemOf({ description: '가'.repeat(AD_DESCRIPTION_MAX) })).toBeNull();
    expect(problemOf({ description: '가'.repeat(AD_DESCRIPTION_MAX + 1) })).toBe('DESCRIPTION');
    const empty = checkAdInput({ ...BASE, description: '  ' }, okPath);
    expect(empty.ok && empty.data.description).toBeNull();
    const banner = checkAdInput({ ...BASE, placement: 'home_banner' }, okPath);
    expect(banner.ok && banner.data.description).toBeNull();
  });

  it('링크는 https만', () => {
    expect(problemOf({ linkUrl: 'http://example.com' })).toBe('LINK');
    expect(problemOf({ linkUrl: 'javascript:alert(1)' })).toBe('LINK');
    expect(problemOf({ linkUrl: `https://example.com/${'a'.repeat(500)}` })).toBe('LINK');
  });

  it('기간은 시간대가 붙은 시각이고 끝이 시작보다 뒤', () => {
    expect(problemOf({ endsAt: BASE.startsAt })).toBe('PERIOD');
    expect(problemOf({ startsAt: '2099-01-01T09:00' })).toBe('PERIOD');
    expect(problemOf({ endsAt: null })).toBe('PERIOD');
  });

  it(`순서는 0~${AD_SORT_ORDER_MAX} 정수`, () => {
    expect(problemOf({ sortOrder: AD_SORT_ORDER_MAX })).toBeNull();
    expect(problemOf({ sortOrder: AD_SORT_ORDER_MAX + 1 })).toBe('SORT_ORDER');
    expect(problemOf({ sortOrder: -1 })).toBe('SORT_ORDER');
    expect(problemOf({ sortOrder: 1.5 })).toBe('SORT_ORDER');
    expect(problemOf({ sortOrder: Number.NaN })).toBe('SORT_ORDER');
  });

  it('켜기는 false를 보낼 때만 끈다', () => {
    const off = checkAdInput({ ...BASE, enabled: false }, okPath);
    expect(off.ok && off.data.enabled).toBe(false);
    const missing = checkAdInput({ ...BASE, enabled: undefined }, okPath);
    expect(missing.ok && missing.data.enabled).toBe(true);
  });
});

describe('광고 상태', () => {
  const ad = {
    enabled: true,
    startsAt: new Date('2099-01-01T00:00:00Z'),
    endsAt: new Date('2099-01-08T00:00:00Z'),
  };

  it('시작 전 → 보이는 중(시작 시각부터) → 끝남(끝 시각부터), 꺼 두면 언제나 꺼짐', () => {
    expect(adStateOf(ad, new Date('2098-12-31T23:59:59Z'))).toBe('scheduled');
    expect(adStateOf(ad, ad.startsAt)).toBe('live');
    expect(adStateOf(ad, ad.endsAt)).toBe('ended');
    expect(adStateOf({ ...ad, enabled: false }, ad.startsAt)).toBe('off');
  });
});

describe('그림 비율 경고', () => {
  it('자리 비율에서 0.1 넘게 벗어나면 경고: 목록 사이 카드는 정사각형, 배너 세 자리는 3:1', () => {
    // 목록 사이 카드: 매물 카드 그림과 같은 정사각형(12/10 nnoinn, #822·#823)
    expect(isAdImageRatioOff('list_card', 600, 600)).toBe(false);
    expect(isAdImageRatioOff('list_card', 659, 600)).toBe(false);
    expect(isAdImageRatioOff('list_card', 670, 600)).toBe(true);
    expect(isAdImageRatioOff('list_card', 1200, 400)).toBe(true);
    // 배너 세 자리는 3:1 그대로
    for (const placement of ['home_banner', 'dashboard_banner', 'owner_benefit'] as const) {
      expect(isAdImageRatioOff(placement, 1200, 400)).toBe(false);
      expect(isAdImageRatioOff(placement, 1236, 400)).toBe(false);
      expect(isAdImageRatioOff(placement, 1250, 400)).toBe(true);
      expect(isAdImageRatioOff(placement, 600, 600)).toBe(true);
    }
    expect(isAdImageRatioOff('home_banner', 1200, 630)).toBe(true);
    // 크기를 모르면 경고하지 않는다
    expect(isAdImageRatioOff('list_card', 0, 0)).toBe(false);
  });

  it('창의 안내와 경고는 고른 자리의 모양을 말한다', () => {
    expect(adImageGuide('list_card')).toBe('정사각형, 예: 600×600');
    expect(adImageGuide('home_banner')).toBe('3:1, 예: 1200×400');
    expect(adImageRatioWarning('list_card')).toContain('정사각형이 아니에요');
    expect(adImageRatioWarning('owner_benefit')).toContain('3:1이 아니에요');
  });

  it('자리 고르기에는 자리마다 이름과 그림 규격이 같이 보인다', () => {
    expect(adPlacementOptionText('home_banner')).toBe('고객 홈 배너 (3:1, 예: 1200×400)');
    expect(adPlacementOptionText('list_card')).toBe('고객 목록 사이 카드 (정사각형, 예: 600×600)');
    expect(adPlacementOptionText('dashboard_banner')).toBe(
      '원장님 대시보드 배너 (3:1, 예: 1200×400)',
    );
    expect(adPlacementOptionText('owner_benefit')).toBe('원장님 사장님 혜택 (3:1, 예: 1200×400)');
  });
});
