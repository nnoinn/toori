// 광고 창(A-110)의 그림 다루기(#1078): 고른 파일을 줄여 원래 그림으로 만들고, 고른 영역을 다시 그리고, 저장할 때 올린다.
// 브라우저('use client')에서만 쓴다. 파일을 그대로 올리지 않아서 5MB보다 큰 파일도 고를 수 있고, 파일에 숨은 내용이 남지 않는다.

import {
  isAllowedImageType,
  resizeImage,
} from '@/app/owner/(console)/settings/images/resize-image';
import {
  drawCrop,
  type ImageCrop,
  type ImageSize,
  readImageSize,
} from '@/components/ui/image-crop';
import type { AdPlacement } from '@/db/schema/ads';
import { fail, ok, type Result } from '@/lib/result';
import { createAdImageUploadUrl } from '@/server/ads/admin';
import { UPLOAD_MAX_BYTES } from '@/server/policy';
import {
  AD_IMAGE_QUALITY,
  AD_IMAGE_RATIOS,
  AD_IMAGE_SIZES,
  AD_IMAGE_SOURCE_LONG_SIDE,
} from '@/server/policy/ads';
import { uploadToSignedUrl } from '@/server/storage/browser';

/** 그림 한 장. 이미 올린 것이면 path가 있고, 새로 만든 것이면 blob만 있어서 저장할 때 올린다 */
export type AdImageFile = { url: string; path: string | null; blob: Blob | null };

/** 창에 들어 있는 광고 그림 */
export type AdImage = {
  /** 손님에게 보일 그림(고른 영역) */
  shown: AdImageFile;
  /** 원래 그림. 예전 광고는 지금 그림이 원래 그림이다 */
  source: AdImageFile;
  /** 원래 그림에서 고른 영역. 예전 광고는 아직 고르지 않아서 null */
  crop: ImageCrop | null;
  /** 이 영역을 고를 때의 비율(가로 ÷ 세로). 자리를 바꿔 달라지면 다시 골라야 한다 */
  ratio: number;
};

/** 영역을 고르는 중인 원래 그림 */
export type AdImageSource = ImageSize & { file: AdImageFile; blob: Blob; url: string };

/** 저장된 광고의 그림 */
export function savedAdImage(ad: {
  placement: AdPlacement;
  imagePath: string;
  imageUrl: string;
  imageSourcePath: string | null;
  imageSourceUrl: string | null;
  imageCrop: ImageCrop | null;
}): AdImage {
  const shown = { url: ad.imageUrl, path: ad.imagePath, blob: null };
  return {
    shown,
    source:
      ad.imageSourcePath && ad.imageSourceUrl
        ? { url: ad.imageSourceUrl, path: ad.imageSourcePath, blob: null }
        : shown,
    crop: ad.imageCrop,
    ratio: AD_IMAGE_RATIOS[ad.placement],
  };
}

/** 이 자리에 쓰려면 영역을 다시 골라야 하는지(비율이 다른 자리로 바꾼 때) */
export function needsNewCrop(image: AdImage, placement: AdPlacement): boolean {
  return image.ratio !== AD_IMAGE_RATIOS[placement];
}

/** 5MB를 넘으면 차례로 더 줄여 본다 */
const SOURCE_TRIES = [
  { longSide: AD_IMAGE_SOURCE_LONG_SIDE, quality: AD_IMAGE_QUALITY },
  { longSide: AD_IMAGE_SOURCE_LONG_SIDE, quality: 0.8 },
  { longSide: AD_IMAGE_SOURCE_LONG_SIDE / 2, quality: 0.8 },
] as const;

/** 고른 파일을 줄여 원래 그림으로 만든다(아직 올리지 않는다) */
export async function readAdImageFile(picked: File): Promise<Result<AdImageSource>> {
  if (!isAllowedImageType(picked.type)) {
    return fail('INVALID_FILE_TYPE', 'JPG·PNG·WEBP 그림만 올릴 수 있어요');
  }
  for (const { longSide, quality } of SOURCE_TRIES) {
    const blob = await resizeImage(picked, longSide, quality);
    const size = blob && (await readImageSize(blob));
    if (!blob || !size) {
      return fail('UNREADABLE', '그림을 열 수 없어요. 다른 그림을 골라 주세요');
    }
    if (blob.size > UPLOAD_MAX_BYTES) continue;
    const url = URL.createObjectURL(blob);
    return ok({ ...size, blob, url, file: { url, path: null, blob } });
  }
  return fail('FILE_TOO_LARGE', '그림이 너무 커요. 다른 그림을 골라 주세요');
}

/** [편집]에서 고를 원래 그림. 이미 올린 그림이면 내려받는다 */
export async function openAdImageSource(file: AdImageFile): Promise<Result<AdImageSource>> {
  // 목록과 창이 먼저 받아 둔 그림은 다시 그릴 수 없는 응답일 수 있어서 새로 받는다
  const response = file.blob ? null : await fetch(file.url, { cache: 'no-store' });
  const blob = file.blob ?? (response?.ok ? await response.blob() : null);
  const size = blob && (await readImageSize(blob));
  if (!blob || !size) {
    return fail('UNREADABLE', '원래 그림을 열지 못했어요. 잠시 후 다시 시도해 주세요');
  }
  return ok({ ...size, blob, url: file.blob ? file.url : URL.createObjectURL(blob), file });
}

/** 고른 영역을 그 자리의 크기로 다시 그린다(아직 올리지 않는다) */
export async function cropAdImage(
  source: AdImageSource,
  crop: ImageCrop,
  placement: AdPlacement,
): Promise<AdImage | null> {
  const blob = await drawCrop(source.blob, crop, AD_IMAGE_SIZES[placement], AD_IMAGE_QUALITY);
  if (!blob) return null;
  return {
    shown: { url: URL.createObjectURL(blob), path: null, blob },
    source: source.file,
    crop,
    ratio: AD_IMAGE_RATIOS[placement],
  };
}

/** 아직 올리지 않은 그림이면 올리고 경로를 채운다. 이미 올린 그림은 그대로 */
async function uploadIfNew(file: AdImageFile): Promise<Result<AdImageFile>> {
  if (file.path !== null || !file.blob) return ok(file);
  const signed = await createAdImageUploadUrl({
    contentType: file.blob.type,
    size: file.blob.size,
  });
  if (!signed.ok) return signed;
  const uploaded = await uploadToSignedUrl({
    bucket: 'ad-images',
    path: signed.data.path,
    token: signed.data.token,
    file: file.blob,
  });
  return uploaded.ok ? ok({ ...file, path: uploaded.data.path }) : uploaded;
}

/** 보일 그림과 원래 그림 가운데 새로 만든 것만 올린다 */
export async function uploadAdImage(image: AdImage): Promise<Result<AdImage>> {
  const [shown, source] = await Promise.all([uploadIfNew(image.shown), uploadIfNew(image.source)]);
  if (!shown.ok) return shown;
  if (!source.ok) return source;
  return ok({ ...image, shown: shown.data, source: source.data });
}
