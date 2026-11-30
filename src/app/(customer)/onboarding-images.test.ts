import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { ONBOARDING_IMAGE_SIZE, ONBOARDING_IMAGES } from './onboarding-images';
import { ONBOARDING_STEPS } from './onboarding-rules';

// 첫 로그인 안내 그림(C-107, 11/30 nnoinn). 그림을 갈아 끼울 때 파일이 빠지거나, 크기가 달라 그림 칸이 잘리거나,
// 용량이 커지는 것을 막는다. 크기를 바꿨으면 ONBOARDING_IMAGE_SIZE를 같이 고친다

/** 그림 하나의 최대 용량. 안내 창을 열 때 네 장을 함께 받으므로 작게 둔다("그림 용량도 줄여 주세요") */
const MAX_BYTES = 100 * 1024;

/** 그림 파일 머리에서 가로·세로 픽셀을 읽는다(webp·png) */
function pixelSize(file: Buffer) {
  const tag = (start: number, end: number) => file.toString('ascii', start, end);
  if (tag(1, 4) === 'PNG') return { width: file.readUInt32BE(16), height: file.readUInt32BE(20) };
  if (tag(0, 4) === 'RIFF' && tag(8, 12) === 'WEBP') {
    const chunk = tag(12, 16);
    if (chunk === 'VP8 ') {
      return { width: file.readUInt16LE(26) & 0x3fff, height: file.readUInt16LE(28) & 0x3fff };
    }
    if (chunk === 'VP8L') {
      const bits = file.readUInt32LE(21);
      return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
    }
    if (chunk === 'VP8X') {
      return { width: file.readUIntLE(24, 3) + 1, height: file.readUIntLE(27, 3) + 1 };
    }
  }
  throw new Error('그림 크기를 읽지 못했어요. webp나 png 파일로 넣어 주세요');
}

const pictures = ONBOARDING_STEPS.flatMap((step) =>
  (['pc', 'phone'] as const).map((device) => ({
    step: step.key,
    device,
    src: ONBOARDING_IMAGES[step.key][device],
  })),
);

describe('첫 로그인 안내 그림 목록 (C-107)', () => {
  it.each(pictures)(
    '$step $device 그림이 public에 있고, 정한 크기이며, 용량이 작다',
    ({ device, src }) => {
      const path = join(process.cwd(), 'public', src);
      expect(existsSync(path), `${src} 파일이 없어요`).toBe(true);
      expect(statSync(path).size).toBeLessThanOrEqual(MAX_BYTES);
      expect(pixelSize(readFileSync(path))).toEqual(ONBOARDING_IMAGE_SIZE[device]);
    },
  );

  it('장마다 PC 그림과 폰 그림이 따로 있고, 그림 설명이 비어 있지 않고 서로 다르다', () => {
    for (const step of ONBOARDING_STEPS) {
      const image = ONBOARDING_IMAGES[step.key];
      expect(image.pc).not.toBe(image.phone);
      expect(image.alt.trim()).not.toBe('');
    }
    const alts = ONBOARDING_STEPS.map((step) => ONBOARDING_IMAGES[step.key].alt);
    expect(new Set(alts).size).toBe(alts.length);
  });
});
