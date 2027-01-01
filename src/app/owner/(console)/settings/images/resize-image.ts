// 사진 줄이기 (O6, #23 D6). 브라우저('use client')에서만 쓴다. 새 패키지 없이 브라우저 기본 기능(canvas)으로 한다.
// 긴 변을 SHOP_IMAGE_LIMITS.longSide 이하로 줄이고 JPG로 다시 저장한다. 다시 저장하면서 사진 속 위치 정보(EXIF)도 빠진다.

import { fitInquiryPhoto } from '@/components/ui/inquiry-rules';
import { UPLOAD_ALLOWED_TYPES } from '@/server/policy';

import { SHOP_IMAGE_LIMITS } from './shop-images';

const OUTPUT_TYPE = 'image/jpeg';
const OUTPUT_QUALITY = 0.85;

/** 줄일 크기. 긴 변이 기준보다 작으면 그대로 */
export function fitLongSide(
  width: number,
  height: number,
  longSide: number = SHOP_IMAGE_LIMITS.longSide,
): { width: number; height: number } {
  const scale = Math.min(1, longSide / Math.max(width, height));
  return { width: Math.round(width * scale), height: Math.round(height * scale) };
}

/**
 * 대표·스타일 사진을 줄일 크기(SHOW-60). 문의 사진(#1054)과 같은 기준이다. 보통 사진은 긴 변을 기준에 맞추고,
 * 전후 사진을 이어 붙인 것처럼 아주 긴 사진은 짧은 변이 800보다 작아지지 않게 덜 줄인다. 예: 1080×4050 → 800×3000
 */
export function fitShopImage(width: number, height: number): { width: number; height: number } {
  return fitInquiryPhoto(width, height);
}

/** 줄여서 올릴 수 있는 사진 종류(JPG·PNG·WEBP, 정책값)인지. 사업자등록증 올리기도 같이 쓴다 */
export function isAllowedImageType(type: string): boolean {
  return (UPLOAD_ALLOWED_TYPES as readonly string[]).includes(type);
}

/**
 * 사진을 줄여 JPG로 돌려준다. 열 수 없는 파일이면 null.
 * fit은 긴 변 기준(기본은 샵 사진 기준)이거나, 사진의 크기를 받아 줄일 크기를 돌려주는 함수다(문의 사진, #1054).
 * 메뉴판 사진(S-109)은 너무 크면 더 줄여 다시 만든다. quality는 JPG 품질이고, 글자가 많은 광고 그림(#1078)만 더 높게 넣는다
 */
export async function resizeImage(
  file: Blob,
  fit:
    | number
    | ((
        width: number,
        height: number,
      ) => { width: number; height: number }) = SHOP_IMAGE_LIMITS.longSide,
  quality: number = OUTPUT_QUALITY,
): Promise<Blob | null> {
  let bitmap: ImageBitmap;
  try {
    // 휴대폰 사진의 회전 정보(EXIF)를 반영해서 연다
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    return null;
  }
  const size =
    typeof fit === 'number'
      ? fitLongSide(bitmap.width, bitmap.height, fit)
      : fit(bitmap.width, bitmap.height);
  const canvas = document.createElement('canvas');
  canvas.width = size.width;
  canvas.height = size.height;
  const context = canvas.getContext('2d');
  if (!context) {
    bitmap.close();
    return null;
  }
  // 투명한 PNG는 JPG로 바꾸면 검게 나오므로 흰 바탕을 깐다
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, size.width, size.height);
  context.drawImage(bitmap, 0, 0, size.width, size.height);
  bitmap.close();
  return new Promise((resolve) => canvas.toBlob(resolve, OUTPUT_TYPE, quality));
}
