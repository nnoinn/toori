'use client';

// 디자이너 사진 고르기 (S-414, S-415). 원장님·매니저의 디자이너 추가·수정 창과 디자이너 본인의 내 프로필 화면이 같이 쓴다.
// 고르면 브라우저에서 줄여 미리 보여 주고, 올리기는 [저장]할 때 부르는 쪽이 정한 업로드 주소로 한다(uploadPickedPhoto).
// 원장님·매니저 창은 새 사진을 고르면 그 아래에 동의 9-3 체크칸을 children으로 넣는다. 디자이너 본인은 넣지 않는다.

import { type ReactNode, useEffect, useRef, useState } from 'react';
import Image from 'next/image';

import { Button } from '@/components/ui/button';
import { PhotoFrame } from '@/components/ui/photo-frame';
import type { Result } from '@/lib/result';
import { UPLOAD_MAX_BYTES } from '@/server/policy';
import { uploadToSignedUrl } from '@/server/storage/browser';

import { isAllowedImageType, resizeImage } from '../images/resize-image';
import { DESIGNER_PHOTO_LONG_SIDE } from './designers';

/** 새로 고른 사진(줄인 파일과 미리 보기 주소) */
export type PickedPhoto = { blob: Blob; previewUrl: string };

/** 새로 고른 사진. 바꾸거나 화면을 떠나면 미리 보기 주소를 돌려준다 */
export function usePickedPhoto() {
  const [picked, setPicked] = useState<PickedPhoto | null>(null);
  useEffect(
    () => () => {
      if (picked) URL.revokeObjectURL(picked.previewUrl);
    },
    [picked],
  );
  return [picked, setPicked] as const;
}

/**
 * 고른 사진을 업로드 주소로 올리고 경로를 돌려준다. 실패하면 보여 줄 문구.
 * sign: 원장님·매니저는 그 샵 폴더 주소(createShopImageUploadUrl), 디자이너 본인은 자기 폴더 주소(createMyDesignerPhotoUploadUrl)
 */
export async function uploadPickedPhoto(
  photo: PickedPhoto,
  sign: (file: {
    contentType: string;
    size: number;
  }) => Promise<Result<{ path: string; token: string }>>,
): Promise<{ path: string } | { error: string }> {
  const signed = await sign({ contentType: photo.blob.type, size: photo.blob.size });
  if (!signed.ok) return { error: signed.error.message };
  const uploaded = await uploadToSignedUrl({
    bucket: 'shop-images',
    path: signed.data.path,
    token: signed.data.token,
    file: photo.blob,
  });
  if (!uploaded.ok) return { error: uploaded.error.message };
  return { path: signed.data.path };
}

/**
 * 사진 칸. currentSrc는 지금 저장된 사진(뺐으면 null), picked는 새로 고른 사진.
 * 고르면 onPick, [사진 빼기]는 onClear, 고를 수 없는 파일이면 onError로 알린다. error는 칸 아래에 보여 준다
 */
export function DesignerPhotoPicker({
  currentSrc,
  currentAlt,
  picked,
  error,
  disabled,
  onPick,
  onClear,
  onError,
  children,
}: {
  currentSrc: string | null;
  currentAlt: string;
  picked: PickedPhoto | null;
  error: string | null;
  disabled: boolean;
  onPick: (photo: PickedPhoto) => void;
  onClear: () => void;
  onError: (message: string | null) => void;
  children?: ReactNode;
}) {
  const fileInput = useRef<HTMLInputElement>(null);
  const previewSrc = picked?.previewUrl ?? null;

  /** 사진을 고르면 줄여서 미리 보여 준다. 올리기는 [저장]할 때 한다 */
  async function pick(file: File | undefined) {
    onError(null);
    if (!file) return;
    if (!isAllowedImageType(file.type)) {
      onError('JPG·PNG·WEBP 사진만 올릴 수 있어요');
      return;
    }
    const blob = await resizeImage(file, DESIGNER_PHOTO_LONG_SIDE);
    if (!blob) {
      onError('사진을 열 수 없어요. 다른 사진을 골라 주세요');
      return;
    }
    if (blob.size > UPLOAD_MAX_BYTES) {
      onError(`${UPLOAD_MAX_BYTES / 1_000_000}MB 이하 사진만 올릴 수 있어요`);
      return;
    }
    onPick({ blob, previewUrl: URL.createObjectURL(blob) });
  }

  return (
    <>
      <div className="flex items-center gap-4">
        {previewSrc ? (
          <div className="relative size-24 shrink-0 overflow-hidden rounded-xl bg-muted">
            <Image
              src={previewSrc}
              alt="새로 고른 사진"
              fill
              sizes="96px"
              unoptimized
              className="object-cover"
            />
          </div>
        ) : (
          <PhotoFrame
            src={currentSrc}
            alt={currentSrc ? currentAlt : '사진 없음'}
            sizes="96px"
            className="size-24 shrink-0 rounded-xl"
          />
        )}
        <div className="flex flex-col items-start gap-2">
          <input
            ref={fileInput}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            className="sr-only"
            aria-label="디자이너 사진 고르기"
            onChange={(event) => {
              void pick(event.target.files?.[0]);
              event.target.value = '';
            }}
          />
          <div className="flex gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => fileInput.current?.click()}
              disabled={disabled}
            >
              {previewSrc || currentSrc ? '사진 바꾸기' : '사진 고르기'}
            </Button>
            {previewSrc || currentSrc ? (
              <Button type="button" variant="outline" onClick={onClear} disabled={disabled}>
                사진 빼기
              </Button>
            ) : null}
          </div>
          <p className="text-xs text-muted-foreground">
            JPG·PNG·WEBP, {UPLOAD_MAX_BYTES / 1_000_000}MB까지. 정사각형으로 잘라 보여요
          </p>
        </div>
      </div>
      {children}
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
    </>
  );
}
