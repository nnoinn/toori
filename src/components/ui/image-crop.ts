// 그림의 보이는 영역 고르기(#1078)의 계산과 다시 그리기. 창은 image-crop-dialog.tsx.
// 영역은 원래 그림에 대한 퍼센트(0~100)라서 그림을 어떤 크기로 보여 주든 같은 곳을 가리킨다.

export type ImageSize = { width: number; height: number };

/** 원래 그림에서 고른 영역(퍼센트). 왼쪽 위 자리와 크기 */
export type ImageCrop = { x: number; y: number; width: number; height: number };

/** 그 비율(가로 ÷ 세로)로 그림 안에 들어가는 가장 큰 영역. 가운데에 둔다 */
export function largestCrop(size: ImageSize, ratio: number): ImageCrop {
  const width = Math.min(100, ((size.height * ratio) / size.width) * 100);
  const height = Math.min(100, (size.width / ratio / size.height) * 100);
  return roundCrop({ x: (100 - width) / 2, y: (100 - height) / 2, width, height });
}

function round(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}

/** 저장할 영역. 넷째 자리까지 반올림하고, 반올림 때문에 그림 밖으로 나가지 않게 한다 */
export function roundCrop(crop: ImageCrop): ImageCrop {
  const x = round(Math.max(0, crop.x));
  const y = round(Math.max(0, crop.y));
  return {
    x,
    y,
    width: round(Math.min(crop.width, 100 - x)),
    height: round(Math.min(crop.height, 100 - y)),
  };
}

/** 고른 영역이 원래 그림의 몇 px인지 */
export function cropPixels(size: ImageSize, crop: ImageCrop): ImageCrop {
  return {
    x: (size.width * crop.x) / 100,
    y: (size.height * crop.y) / 100,
    width: (size.width * crop.width) / 100,
    height: (size.height * crop.height) / 100,
  };
}

/** 고른 영역이 다시 그릴 크기보다 작은지(늘려 그려서 흐리게 보인다). 반올림으로 1px 모자란 것은 작다고 보지 않는다 */
export function isCropSmall(size: ImageSize, crop: ImageCrop, output: ImageSize): boolean {
  const picked = cropPixels(size, crop);
  return picked.width < output.width - 1 || picked.height < output.height - 1;
}

/** 그림의 크기. 열 수 없으면 null. 브라우저에서만 쓴다 */
export async function readImageSize(image: Blob): Promise<ImageSize | null> {
  try {
    const bitmap = await createImageBitmap(image);
    const size = { width: bitmap.width, height: bitmap.height };
    bitmap.close();
    return size;
  } catch {
    return null;
  }
}

/** 고른 영역만 output 크기의 JPG로 다시 그린다. 열 수 없는 그림이면 null. 브라우저에서만 쓴다 */
export async function drawCrop(
  image: Blob,
  crop: ImageCrop,
  output: ImageSize,
  quality: number,
): Promise<Blob | null> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(image);
  } catch {
    return null;
  }
  const canvas = document.createElement('canvas');
  canvas.width = output.width;
  canvas.height = output.height;
  const context = canvas.getContext('2d');
  if (!context) {
    bitmap.close();
    return null;
  }
  // 투명한 그림은 JPG로 바꾸면 검게 나오므로 흰 바탕을 깐다
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, output.width, output.height);
  context.imageSmoothingQuality = 'high';
  const from = cropPixels(bitmap, crop);
  context.drawImage(
    bitmap,
    from.x,
    from.y,
    from.width,
    from.height,
    0,
    0,
    output.width,
    output.height,
  );
  bitmap.close();
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
}
