// 운영자 광고 관리(A-110 ②) 입력 확인·광고 상태·그림 규격.
// 기댓값의 근거: docs/stage3-spec.md A-110(대상·자리·설명 한 줄 40자·링크·기간·순서), #751(설명은 목록 사이 카드만, https만),
// 12/10 기본값(제목 30자, 순서 0~999, 배너 3:1, 목록 사이 카드 정사각형 12/10 nnoinn #823 리뷰),
// #1078 12/25(원래 그림과 고른 영역은 같이 남기고, 예전 광고는 비워 둔다)

import { describe, expect, it } from 'vitest';

import { AD_PLACEMENTS, type AdPlacement } from '@/db/schema/ads';
import {
  AD_DESCRIPTION_MAX,
  AD_IMAGE_RATIOS,
  AD_IMAGE_SIZES,
  AD_LINK_MAX,
  AD_SORT_ORDER_MAX,
  AD_TITLE_MAX,
} from '@/server/policy/ads';

import { AD_PLACEMENT_AUDIENCE, adImageGuide, adPlacementOptionText } from './admin-labels';
import { type AdCurrentImages, adStateOf, checkAdInput } from './admin-rules';

const PATH = 'ads/00000000-0000-4000-8000-000000000001.png';
const SOURCE_PATH = 'ads/00000000-0000-4000-8000-000000000002.jpg';
const CROP = { x: 12.5, y: 0, width: 75, height: 100 };
const BASE = {
  audience: 'customer',
  placement: 'list_card',
  imagePath: PATH,
  imageSourcePath: SOURCE_PATH,
  imageCrop: CROP,
  title: ' 투리 광고 ',
  description: ' 새 할인 소식 ',
  linkUrl: ' https://example.com/event ',
  startsAt: '2099-01-01T09:00:00+09:00',
  endsAt: '2099-01-08T09:00:00+09:00',
  sortOrder: 0,
  enabled: true,
};

function problemOf(patch: Record<string, unknown>, current: AdCurrentImages | null = null) {
  const result = checkAdInput({ ...BASE, ...patch }, current);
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
    expect(checkAdInput(BASE, null)).toEqual({
      ok: true,
      data: {
        audience: 'customer',
        placement: 'list_card',
        imagePath: PATH,
        imageSourcePath: SOURCE_PATH,
        imageCrop: CROP,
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

  it('서버가 만든 모양이 아닌 그림 경로는 IMAGE', () => {
    expect(problemOf({ imagePath: 'ads/other.png' })).toBe('IMAGE');
    expect(problemOf({ imageSourcePath: 'ads/other.png' })).toBe('IMAGE');
    expect(problemOf({ imageSourcePath: 7 })).toBe('IMAGE');
  });

  it('새 그림은 원래 그림과 고른 영역이 모두 있어야 한다', () => {
    expect(problemOf({ imageSourcePath: null, imageCrop: null })).toBe('CROP');
    expect(problemOf({ imageSourcePath: undefined, imageCrop: undefined })).toBe('CROP');
    expect(problemOf({ imageCrop: null })).toBe('CROP');
    expect(problemOf({ imageSourcePath: null })).toBe('IMAGE');
  });

  it('고른 영역은 원래 그림 안의 퍼센트 네 숫자다. 다른 값은 남기지 않는다', () => {
    const edge = { x: 33.3334, y: 0, width: 66.6666, height: 100 };
    expect(problemOf({ imageCrop: edge })).toBeNull();
    const extra = checkAdInput({ ...BASE, imageCrop: { ...CROP, unit: '%' } }, null);
    expect(extra.ok && extra.data.imageCrop).toEqual(CROP);
    for (const wrong of [
      { ...CROP, x: -0.1 },
      { ...CROP, x: 25.1 },
      { ...CROP, y: 0.1 },
      { ...CROP, width: 0 },
      { ...CROP, height: -100 },
      { ...CROP, height: Number.NaN },
      { ...CROP, width: '75' },
      { x: 0, y: 0 },
      'crop',
    ]) {
      expect(problemOf({ imageCrop: wrong }), JSON.stringify(wrong)).toBe('CROP');
    }
  });

  it('고칠 때 그림을 바꾸지 않으면 원래 경로를 그대로 받는다(시드 그림도)', () => {
    const old = { imagePath: 'seed/cover.png', imageSourcePath: null };
    const untouched = { imagePath: old.imagePath, imageSourcePath: null, imageCrop: null };
    expect(problemOf(untouched, old)).toBeNull();
    // 예전 광고의 영역을 처음 고르면 지금 그림이 원래 그림이 된다
    expect(problemOf({ imageSourcePath: old.imagePath }, old)).toBeNull();
    expect(problemOf({ imageSourcePath: 'seed/other.png' }, old)).toBe('IMAGE');
    expect(problemOf(untouched, null)).toBe('IMAGE');
  });

  it('원래 그림이 있는 광고는 원래 그림을 비울 수 없다', () => {
    const current = { imagePath: PATH, imageSourcePath: 'seed/source.png' };
    expect(problemOf({ imageSourcePath: 'seed/source.png' }, current)).toBeNull();
    expect(problemOf({ imageSourcePath: null, imageCrop: null }, current)).toBe('CROP');
  });

  it(`제목은 앞뒤 빈칸을 빼고 1~${AD_TITLE_MAX}자(한글 한 글자도 1)`, () => {
    expect(problemOf({ title: '   ' })).toBe('TITLE');
    expect(problemOf({ title: '가' })).toBeNull();
    expect(problemOf({ title: '가'.repeat(AD_TITLE_MAX) })).toBeNull();
    expect(problemOf({ title: '가'.repeat(AD_TITLE_MAX + 1) })).toBe('TITLE');
  });

  it(`설명은 목록 사이 카드에서만 ${AD_DESCRIPTION_MAX}자까지 저장하고, 비우거나 배너 자리면 null`, () => {
    expect(problemOf({ description: '가'.repeat(AD_DESCRIPTION_MAX) })).toBeNull();
    expect(problemOf({ description: '가'.repeat(AD_DESCRIPTION_MAX + 1) })).toBe('DESCRIPTION');
    expect(problemOf({ description: 1 })).toBe('DESCRIPTION');
    expect(problemOf({ description: undefined })).toBeNull();
    const empty = checkAdInput({ ...BASE, description: '  ' }, null);
    expect(empty.ok && empty.data.description).toBeNull();
    const banner = checkAdInput({ ...BASE, placement: 'home_banner' }, null);
    expect(banner.ok && banner.data.description).toBeNull();
  });

  it(`링크는 https만, ${AD_LINK_MAX}자까지`, () => {
    expect(problemOf({ linkUrl: 'http://example.com' })).toBe('LINK');
    expect(problemOf({ linkUrl: 'javascript:alert(1)' })).toBe('LINK');
    const longest = 'https://example.com/'.padEnd(AD_LINK_MAX, 'a');
    expect(problemOf({ linkUrl: longest })).toBeNull();
    expect(problemOf({ linkUrl: `${longest}a` })).toBe('LINK');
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
    const off = checkAdInput({ ...BASE, enabled: false }, null);
    expect(off.ok && off.data.enabled).toBe(false);
    const missing = checkAdInput({ ...BASE, enabled: undefined }, null);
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

describe('그림 규격', () => {
  it('저장하는 크기는 자리 비율과 같다', () => {
    for (const [placement, { width, height }] of Object.entries(AD_IMAGE_SIZES)) {
      expect(width / height, placement).toBe(AD_IMAGE_RATIOS[placement as AdPlacement]);
    }
  });

  it('창의 안내는 고른 자리의 모양을 말한다', () => {
    expect(adImageGuide('list_card')).toBe('정사각형, 600×600');
    expect(adImageGuide('home_banner')).toBe('3:1, 1200×400');
  });

  it('자리 고르기에는 자리마다 이름과 그림 규격이 같이 보인다', () => {
    expect(adPlacementOptionText('home_banner')).toBe('고객 홈 배너 (3:1, 1200×400)');
    expect(adPlacementOptionText('list_card')).toBe('고객 목록 사이 카드 (정사각형, 600×600)');
    expect(adPlacementOptionText('dashboard_banner')).toBe('원장님 대시보드 배너 (3:1, 1200×400)');
    expect(adPlacementOptionText('owner_benefit')).toBe('원장님 사장님 혜택 (3:1, 1200×400)');
  });
});
