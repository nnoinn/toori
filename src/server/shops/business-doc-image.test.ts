// 등록증 사진 바로 세우기와 검게 칠하기(A-115). 작은 사진을 만들어 점의 색으로 확인한다.

import sharp from 'sharp';
import { describe, expect, it } from 'vitest';

import type { AiFile } from '@/server/ai/read-files';

import { paintBoxes, prepareBusinessDoc } from './business-doc-image';

/** 왼쪽 절반은 빨강, 오른쪽 절반은 파랑인 200×100 사진 */
async function picture(
  format: 'jpeg' | 'png' | 'webp' = 'jpeg',
  orientation?: number,
): Promise<AiFile> {
  const half = { create: { width: 100, height: 100, channels: 3 as const, background: '#00f' } };
  let image = sharp({ create: { width: 200, height: 100, channels: 3, background: '#f00' } })
    .composite([{ input: half, left: 100, top: 0 }])
    .toFormat(format);
  if (orientation) image = image.withMetadata({ orientation });
  return { bytes: new Uint8Array(await image.toBuffer()), mediaType: `image/${format}` };
}

async function pixels(file: AiFile) {
  const { data, info } = await sharp(file.bytes)
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  /** 가장 센 색. 세 색이 모두 어두우면 black */
  const colorAt = (x: number, y: number) => {
    const [r, g, b] = data.subarray((y * info.width + x) * 3);
    if (Math.max(r, g, b) < 40) return 'black';
    return r > b ? 'red' : 'blue';
  };
  return { width: info.width, height: info.height, colorAt };
}

describe('prepareBusinessDoc AI에게 보일 사진', () => {
  it('바로 서 있는 사진은 받은 그대로 쓴다', async () => {
    const file = await picture();
    const prepared = await prepareBusinessDoc(file);
    expect(prepared).toEqual({ file, morePages: false });
    expect(prepared?.file.bytes).toBe(file.bytes);
  });

  it('돌려서 보라는 표시(EXIF)가 있는 사진은 점까지 바로 세우고 표시를 없앤다', async () => {
    // 6: 시계 방향으로 90도 돌려서 보라는 표시. 왼쪽(빨강)이 위로 간다
    const prepared = await prepareBusinessDoc(await picture('jpeg', 6));
    const { width, height, colorAt } = await pixels(prepared!.file);
    expect([width, height]).toEqual([100, 200]);
    expect([colorAt(50, 20), colorAt(50, 180)]).toEqual(['red', 'blue']);
    const { orientation = 1 } = await sharp(prepared!.file.bytes).metadata();
    expect(orientation).toBe(1);
  });

  it('열 수 없는 파일이면 null', async () => {
    const broken: AiFile = { bytes: new Uint8Array([1, 2, 3]), mediaType: 'image/jpeg' };
    expect(await prepareBusinessDoc(broken)).toBeNull();
  });
});

describe('paintBoxes 검게 칠하기', () => {
  it.each(['jpeg', 'png', 'webp'] as const)(
    '%s 사진에서 자리마다 검게 칠하고 나머지는 그대로 둔다. 크기는 같고 JPEG로 만든다',
    async (format) => {
      const painted = await paintBoxes(await picture(format), [
        { left: 0.1, top: 0.4, right: 0.3, bottom: 0.6 },
        { left: 0.7, top: 0.4, right: 0.9, bottom: 0.6 },
      ]);
      expect(painted.mediaType).toBe('image/jpeg');
      const { width, height, colorAt } = await pixels(painted);
      expect([width, height]).toEqual([200, 100]);
      expect([colorAt(40, 50), colorAt(160, 50)]).toEqual(['black', 'black']);
      expect([colorAt(21, 41), colorAt(59, 59)]).toEqual(['black', 'black']);
      expect([colorAt(100 - 5, 50), colorAt(105, 50)]).toEqual(['red', 'blue']);
      expect([colorAt(40, 10), colorAt(160, 90)]).toEqual(['red', 'blue']);
    },
  );

  it('사진 끝에 닿는 자리도 오류 없이 사진 안까지만 칠한다', async () => {
    const painted = await paintBoxes(await picture(), [
      { left: 0.9, top: 0.9, right: 1, bottom: 1 },
    ]);
    expect((await pixels(painted)).colorAt(199, 99)).toBe('black');
  });
});
