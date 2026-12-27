'use client';

import 'react-image-crop/dist/ReactCrop.css';

import { useState } from 'react';
import Image from 'next/image';
import { ReactCrop } from 'react-image-crop';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

import { type ImageCrop, type ImageSize, isCropSmall, largestCrop, roundCrop } from './image-crop';

/** 끌어서 만들 수 있는 가장 작은 틀(화면의 px) */
const MIN_CROP = 24;

const CROP_LABELS = {
  cropArea: '보이는 영역. 방향키로 옮길 수 있어요',
  nwDragHandle: '왼쪽 위 모서리. 방향키로 크기를 바꿀 수 있어요',
  nDragHandle: '위쪽 변. 방향키로 크기를 바꿀 수 있어요',
  neDragHandle: '오른쪽 위 모서리. 방향키로 크기를 바꿀 수 있어요',
  eDragHandle: '오른쪽 변. 방향키로 크기를 바꿀 수 있어요',
  seDragHandle: '오른쪽 아래 모서리. 방향키로 크기를 바꿀 수 있어요',
  sDragHandle: '아래쪽 변. 방향키로 크기를 바꿀 수 있어요',
  swDragHandle: '왼쪽 아래 모서리. 방향키로 크기를 바꿀 수 있어요',
  wDragHandle: '왼쪽 변. 방향키로 크기를 바꿀 수 있어요',
};

/**
 * 그림의 보이는 영역을 고르는 창(#1078, 광고 그림). 그림 전체를 보이고 잘리는 곳은 어둡게 한다.
 * 틀은 정해진 비율로만 옮기고 키우고 줄인다. 열 때마다 새로 그려서(부르는 쪽이 열 때만 놓는다) 앞에 고르던 영역이 남지 않는다.
 * output은 고른 영역을 다시 그릴 크기이고, 고른 곳이 그보다 작으면 흐리게 보일 수 있다고 알린다(막지 않는다)
 */
export function ImageCropDialog({
  image,
  ratio,
  output,
  initialCrop,
  onDone,
  onClose,
}: {
  image: ImageSize & { url: string };
  /** 가로 ÷ 세로 */
  ratio: number;
  output: ImageSize;
  /** 앞에 고른 영역. 없으면 가운데의 가장 큰 영역에서 시작한다 */
  initialCrop?: ImageCrop | null;
  onDone: (crop: ImageCrop) => void;
  onClose: () => void;
}) {
  const [crop, setCrop] = useState<ImageCrop>(() => initialCrop ?? largestCrop(image, ratio));
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>보이는 영역 고르기</DialogTitle>
          <DialogDescription>
            틀을 끌어서 옮기고, 모서리를 끌어서 크기를 바꿔요. 어두운 곳은 잘려요.
          </DialogDescription>
        </DialogHeader>
        <div className="flex justify-center rounded-lg bg-muted">
          <ReactCrop
            className="max-h-[55vh] [--rc-focus-color:var(--ring)]"
            crop={{ unit: '%', ...crop }}
            aspect={ratio}
            minWidth={MIN_CROP}
            minHeight={MIN_CROP}
            keepSelection
            ariaLabels={CROP_LABELS}
            onChange={(_, { x, y, width, height }) => setCrop({ x, y, width, height })}
          >
            <Image
              src={image.url}
              alt="고르는 그림 전체"
              width={image.width}
              height={image.height}
              unoptimized
              className="h-auto w-auto"
            />
          </ReactCrop>
        </div>
        {isCropSmall(image, crop, output) ? (
          <p role="status" className="text-xs text-warning-foreground">
            고른 영역이 {output.width}×{output.height}보다 작아서 흐리게 보일 수 있어요.
          </p>
        ) : null}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>
            취소
          </Button>
          <Button type="button" onClick={() => onDone(roundCrop(crop))}>
            이 영역으로 정하기
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
