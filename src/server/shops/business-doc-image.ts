// 등록증을 사진으로 바꾸고 자리를 검게 칠한다(A-115 주민등록번호 뒷자리 가리기, 12/16 nnoinn, #723). 서버에서만 부른다.
// 사진은 sharp로 다룬다. 새 사진으로 다시 만들므로 칠한 자리 아래의 원래 점과 촬영 정보(EXIF)는 남지 않는다.

import 'server-only';

import sharp, { type Sharp } from 'sharp';

import type { AiFile } from '@/server/ai/read-files';

import type { PreparedDoc } from './business-doc-review';
import { maskRects, type ResidentNumberBox } from './resident-number';

const JPEG_QUALITY = 90;

/**
 * AI에게 보일 사진. 휴대폰 사진은 '돌려서 보라'는 표시(EXIF)만 있고 점은 누워 있을 수 있어서, 표시대로 바로 세운 사진으로 만든다.
 * 바로 서 있는 사진은 받은 그대로 쓴다. 열 수 없는 파일이면 null
 */
export async function prepareBusinessDoc(file: AiFile): Promise<PreparedDoc | null> {
  if (file.mediaType === 'application/pdf') return null;
  try {
    const { orientation = 1 } = await sharp(file.bytes).metadata();
    if (orientation === 1) return { file, morePages: false };
    return { file: await toJpeg(sharp(file.bytes).autoOrient()), morePages: false };
  } catch {
    return null;
  }
}

/** 사진의 자리들을 검게 칠한 새 사진 */
export async function paintBoxes(
  file: AiFile,
  boxes: readonly ResidentNumberBox[],
): Promise<AiFile> {
  const { width, height } = await sharp(file.bytes).metadata();
  const black = maskRects(boxes, { width, height }).map((rect) => ({
    input: {
      create: { width: rect.width, height: rect.height, channels: 3 as const, background: '#000' },
    },
    left: rect.left,
    top: rect.top,
  }));
  return toJpeg(sharp(file.bytes).composite(black));
}

async function toJpeg(image: Sharp): Promise<AiFile> {
  const bytes = await image
    .flatten({ background: '#fff' })
    .jpeg({ quality: JPEG_QUALITY })
    .toBuffer();
  return { bytes: new Uint8Array(bytes), mediaType: 'image/jpeg' };
}
