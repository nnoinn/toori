// 등록증을 사진으로 바꾸고 자리를 검게 칠한다(A-115 주민등록번호 뒷자리 가리기, 12/16 nnoinn, #723). 서버에서만 부른다.
// 사진은 sharp로, PDF는 첫 장을 pdfium(@hyzyla/pdfium)으로 그려 사진으로 바꾼다. 새 사진으로 다시 만들므로 칠한 자리 아래의 원래 점과 촬영 정보(EXIF)는 남지 않는다.

import 'server-only';

import { PDFiumLibrary } from '@hyzyla/pdfium';
import sharp, { type Sharp } from 'sharp';

import type { AiFile } from '@/server/ai/read-files';

import type { PreparedDoc } from './business-doc-review';
import { maskRects, type ResidentNumberBox } from './resident-number';

const JPEG_QUALITY = 90;
/** PDF 첫 장을 그릴 때의 배율(72dpi의 2배)과 사진의 긴 변 한도. 사진 등록증이 올라올 때와 같은 1600px */
const PDF_SCALE = 2;
const MAX_SIDE = 1600;

let pdfium: Promise<PDFiumLibrary> | undefined;
/** 라이브러리는 한 번만 불러 계속 쓴다. 불러오지 못하면 다음에 다시 시도한다 */
function pdfiumLibrary(): Promise<PDFiumLibrary> {
  pdfium ??= PDFiumLibrary.init().catch((error: unknown) => {
    pdfium = undefined;
    throw error;
  });
  return pdfium;
}

/** PDF의 첫 장을 사진(JPG)으로. 열 수 없는 PDF(깨짐·암호)면 던진다 */
async function firstPageOfPdf(file: AiFile): Promise<PreparedDoc> {
  const library = await pdfiumLibrary();
  const document = await library.loadDocument(file.bytes);
  try {
    const morePages = document.getPageCount() > 1;
    const page = document.getPage(0);
    const { data, width, height } = await page.render({ scale: PDF_SCALE, render: 'bitmap' });
    const raw = sharp(data, { raw: { width, height, channels: 4 } }).resize({
      width: MAX_SIDE,
      height: MAX_SIDE,
      fit: 'inside',
      withoutEnlargement: true,
    });
    return { file: await toJpeg(raw), morePages };
  } finally {
    document.destroy();
  }
}

/**
 * AI에게 보일 사진. PDF는 첫 장을 JPG로 바꾸고(뒷장이 있으면 morePages),
 * 휴대폰 사진은 '돌려서 보라'는 표시(EXIF)만 있고 점은 누워 있을 수 있어서, 표시대로 바로 세운 사진으로 만든다.
 * 바로 서 있는 사진은 받은 그대로 쓴다. 열 수 없는 파일이면 null
 */
export async function prepareBusinessDoc(file: AiFile): Promise<PreparedDoc | null> {
  try {
    if (file.mediaType === 'application/pdf') return await firstPageOfPdf(file);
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
