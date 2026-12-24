import { describe, expect, it } from 'vitest';

import {
  areaAt,
  type AreaFile,
  areasWithShops,
  decodeAreas,
  decodeLine,
  visibleLines,
} from './area-borders';
import type { MapBounds, MapShop } from './types';

/** 폴리라인 글자로 줄이기(scripts/build-map-areas.mjs와 같은 방식). 점은 [위도, 경도] */
function encode(points: [number, number][], scale: number): string {
  let last = [0, 0];
  let text = '';
  for (const point of points) {
    const at = point.map((value) => Math.round(value * scale));
    for (const delta of [at[0] - last[0], at[1] - last[1]]) {
      let value = delta < 0 ? ~(delta << 1) : delta << 1;
      for (; value >= 32; value >>= 5) text += String.fromCharCode((32 | (value & 31)) + 63);
      text += String.fromCharCode(value + 63);
    }
    last = at;
  }
  return text;
}

// 아래 그림의 작은 지도. 왼쪽 아래가 단원구, 오른쪽 아래가 상록구, 위가 시흥시이고 바깥은 모두 바다다(위도 36~38, 경도 126~128)
//   38 +-----------+
//      |  시흥시    |
//   37 +-----+-----+
//      | 단원 | 상록 |
//   36 +-----+-----+
//     126   127   128
const SCALE = 1000;
const line = (...points: [number, number][]) => encode(points, SCALE);
const FILE: AreaFile = {
  scale: SCALE,
  borderCount: 3,
  lines: [
    line([36, 127], [37, 127]), // 0 단원구 | 상록구
    line([37, 126], [37, 127]), // 1 단원구 | 시흥시
    line([37, 127], [37, 128]), // 2 상록구 | 시흥시
    line([37, 126], [36, 126], [36, 127]), // 3 단원구 바닷가
    line([36, 127], [36, 128], [37, 128]), // 4 상록구 바닷가
    line([37, 128], [38, 128], [38, 126], [37, 126]), // 5 시흥시 바닷가
  ],
  areas: { '41273': [[3, 0, ~1]], '41271': [[4, ~2, ~0]], '41390': [[1, 2, 5]] },
};
const MAP = decodeAreas(FILE);
const EVERYWHERE: MapBounds = { sw: { lat: 33, lng: 124 }, ne: { lat: 39, lng: 132 } };

const shop = (lat: number, lng: number, sigunguCode?: string): MapShop => ({
  shopId: `${lat},${lng}`,
  name: '샵',
  lat,
  lng,
  slotCount: 1,
  sigunguCode,
});
const sidesOf = (lines: { sides: string[] }[]) => lines.map(({ sides }) => sides.toSorted());

describe('경계 자료 풀기', () => {
  it('구글 폴리라인 예시(공식 문서)를 그대로 읽는다', () => {
    expect(decodeLine('_p~iF~ps|U_ulLnnqC_mqNvxq`@', 100000)).toEqual([
      { lat: 38.5, lng: -120.2 },
      { lat: 40.7, lng: -120.95 },
      { lat: 43.252, lng: -126.453 },
    ]);
  });

  it('선을 이어 붙여 닫힌 둘레를 만든다(거꾸로 잇는 선 포함, 이은 점은 한 번만)', () => {
    const danwon = MAP.areas.find((area) => area.code === '41273')!;
    expect(danwon.rings).toEqual([
      [
        { lat: 37, lng: 126 },
        { lat: 36, lng: 126 },
        { lat: 36, lng: 127 },
        { lat: 37, lng: 127 },
        { lat: 37, lng: 126 },
      ],
    ]);
    expect(danwon.bounds).toEqual({ sw: { lat: 36, lng: 126 }, ne: { lat: 37, lng: 127 } });
  });
});

describe('그릴 경계선', () => {
  it('구 단계는 구끼리 맞닿은 선을 모두 그리고, 바닷가는 그리지 않는다', () => {
    expect(sidesOf(visibleLines(MAP, 'gu', EVERYWHERE).borders)).toEqual([
      ['41271', '41273'],
      ['41273', '41390'],
      ['41271', '41390'],
    ]);
  });

  it('시·군 단계는 같은 시(안산시) 안의 구 경계를 뺀다', () => {
    expect(sidesOf(visibleLines(MAP, 'city', EVERYWHERE).borders)).toEqual([
      ['41273', '41390'],
      ['41271', '41390'],
    ]);
  });

  it('보이는 영역에 걸친 선만 그린다', () => {
    const danwonOnly = { sw: { lat: 36.4, lng: 126.2 }, ne: { lat: 37.2, lng: 126.8 } };
    expect(sidesOf(visibleLines(MAP, 'gu', danwonOnly).borders)).toEqual([['41273', '41390']]);
  });

  it('자료에 없는 이웃과 맞닿은 선도 그린다(동 자료의 안산시 둘레)', () => {
    const danwonFile = { ...FILE, areas: { '41273': FILE.areas['41273'] } };
    expect(visibleLines(decodeAreas(danwonFile), 'dong', EVERYWHERE).borders).toHaveLength(3);
  });
});

describe('매물이 있는 지역의 둘레 (12/23 nnoinn: 단원구와 상록구가 또렷하게 나뉘어 보이게)', () => {
  const linesWithShops = (stage: 'gu' | 'city', shops: MapShop[]) => {
    const lines = visibleLines(MAP, stage, EVERYWHERE, areasWithShops(MAP, stage, shops));
    return { outline: sidesOf(lines.outline), borders: sidesOf(lines.borders) };
  };
  const danwonShop = shop(36.5, 126.5, '41273');
  const sangnokShop = shop(36.5, 127.5, '41271');

  it('바닷가까지 이어서 닫힌 둘레를 그리고, 매물이 없는 지역의 바닷가는 그리지 않는다', () => {
    expect(linesWithShops('gu', [danwonShop])).toEqual({
      outline: [['41271', '41273'], ['41273', '41390'], ['41273']],
      borders: [['41271', '41390']],
    });
  });

  it('두 구에 모두 매물이 있으면 두 구 사이의 선을 한 번만 그린다', () => {
    expect(linesWithShops('gu', [danwonShop, sangnokShop])).toEqual({
      outline: [['41271', '41273'], ['41273', '41390'], ['41271', '41390'], ['41273'], ['41271']],
      borders: [],
    });
  });

  it('시·군 단계는 시 전체의 둘레만 그리고, 안의 구 경계는 그리지 않는다', () => {
    expect(linesWithShops('city', [danwonShop])).toEqual({
      outline: [['41273', '41390'], ['41271', '41390'], ['41273'], ['41271']],
      borders: [],
    });
  });
});

describe('칠할 지역(매물이 있는 곳만)', () => {
  const codes = (areas: { code: string }[]) => areas.map((area) => area.code).toSorted();

  it('구 단계는 샵이 있는 구만', () => {
    expect(codes(areasWithShops(MAP, 'gu', [shop(36.5, 126.5, '41273')]))).toEqual(['41273']);
  });

  it('시·군 단계는 한 구에만 있어도 그 시 전체', () => {
    expect(codes(areasWithShops(MAP, 'city', [shop(36.5, 126.5, '41273')]))).toEqual([
      '41271',
      '41273',
    ]);
  });

  it('동 단계는 샵 좌표가 들어 있는 곳(시·군·구 코드가 없어도)', () => {
    expect(codes(areasWithShops(MAP, 'dong', [shop(37.5, 127.9), shop(36.5, 127.5)]))).toEqual([
      '41271',
      '41390',
    ]);
  });

  it('샵이 없거나 자료 밖에만 있으면 칠하지 않는다', () => {
    expect(areasWithShops(MAP, 'gu', [])).toEqual([]);
    expect(areasWithShops(MAP, 'gu', [shop(36.5, 126.5)])).toEqual([]);
    expect(areasWithShops(MAP, 'dong', [shop(35, 126.5, '41273')])).toEqual([]);
  });
});

describe('좌표가 들어 있는 지역', () => {
  it('안에 든 지역을 찾고, 밖이면 없다', () => {
    expect(areaAt(MAP, { lat: 36.2, lng: 126.9 })).toBe('41273');
    expect(areaAt(MAP, { lat: 37.9, lng: 126.1 })).toBe('41390');
    expect(areaAt(MAP, { lat: 38.5, lng: 126.5 })).toBeUndefined();
  });

  it('구멍은 그 지역이 아니라 구멍 안의 지역이다(완주군 안의 전주시처럼)', () => {
    const outer = line([0, 0], [0, 4], [4, 4], [4, 0], [0, 0]);
    const inner = line([1, 1], [1, 3], [3, 3], [3, 1], [1, 1]);
    const donut = decodeAreas({
      scale: SCALE,
      borderCount: 1,
      lines: [inner, outer],
      areas: { out: [[1], [~0]], in: [[0]] },
    });
    expect(areaAt(donut, { lat: 2, lng: 2 })).toBe('in');
    expect(areaAt(donut, { lat: 0.5, lng: 2 })).toBe('out');
  });
});
