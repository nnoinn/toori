// 보이는 영역 고르기의 계산(#1078). 다시 그리기(drawCrop)는 브라우저가 있어야 해서 tests/e2e/admin-ads.spec.ts가 본다.

import { describe, expect, it } from 'vitest';

import { cropPixels, isCropSmall, largestCrop, roundCrop } from './image-crop';

const BANNER = { width: 1200, height: 400 };

describe('처음에 보일 영역', () => {
  it('그 비율로 그림에 들어가는 가장 큰 영역을 가운데에 둔다', () => {
    // 1600×800에서 3:1은 너비를 다 쓰고 높이 533.33px(66.6667%)
    expect(largestCrop({ width: 1600, height: 800 }, 3)).toEqual({
      x: 0,
      y: 16.6667,
      width: 100,
      height: 66.6667,
    });
    // 1600×800에서 정사각형은 높이를 다 쓰고 너비 800px(50%)
    expect(largestCrop({ width: 1600, height: 800 }, 1)).toEqual({
      x: 25,
      y: 0,
      width: 50,
      height: 100,
    });
  });

  it('비율이 같은 그림이면 전체다', () => {
    expect(largestCrop(BANNER, 3)).toEqual({ x: 0, y: 0, width: 100, height: 100 });
  });
});

describe('저장할 영역', () => {
  it('넷째 자리까지 남기고, 반올림해도 그림 밖으로 나가지 않는다', () => {
    const crop = roundCrop({ x: 33.333_36, y: -0.000_01, width: 66.666_69, height: 100.000_01 });
    expect(crop).toEqual({ x: 33.3334, y: 0, width: 66.6666, height: 100 });
    expect(crop.x + crop.width).toBeLessThanOrEqual(100);
  });
});

describe('고른 영역의 크기', () => {
  it('원래 그림의 px로 바꾼다', () => {
    expect(
      cropPixels({ width: 2400, height: 1000 }, { x: 25, y: 10, width: 50, height: 40 }),
    ).toEqual({ x: 600, y: 100, width: 1200, height: 400 });
  });

  it('다시 그릴 크기보다 작으면 작다고 본다. 반올림으로 1px 모자란 것은 아니다', () => {
    const size = { width: 2400, height: 1000 };
    expect(isCropSmall(size, { x: 0, y: 0, width: 50, height: 40 }, BANNER)).toBe(false);
    expect(isCropSmall(size, { x: 0, y: 0, width: 49.99, height: 39.99 }, BANNER)).toBe(false);
    expect(isCropSmall(size, { x: 0, y: 0, width: 45, height: 36 }, BANNER)).toBe(true);
  });
});
