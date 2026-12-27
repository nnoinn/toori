// 광고 창의 그림 다루기(#1078): 무엇을 언제 올리는지, 언제 영역을 다시 골라야 하는지, 큰 파일을 어떻게 줄이는지.
// 그림을 여는 일과 다시 그리기는 가짜로 둔다(진짜는 tests/e2e/admin-ads.spec.ts).

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ok } from '@/lib/result';
import { UPLOAD_MAX_BYTES } from '@/server/policy';

const state = vi.hoisted(() => ({
  sizes: [] as number[],
  resized: [] as [number, number][],
  uploads: [] as string[],
  failUpload: false,
}));

vi.mock('@/server/ads/admin', () => ({
  createAdImageUploadUrl: async ({ size }: { size: number }) =>
    ok({ path: `ads/${size}.jpg`, token: 't', signedUrl: 'u' }),
}));
vi.mock('@/server/storage/browser', () => ({
  uploadToSignedUrl: async ({ path }: { path: string }) => {
    if (state.failUpload)
      return { ok: false, error: { code: 'UPLOAD_FAILED', message: '못 올렸어요' } };
    state.uploads.push(path);
    return ok({ path });
  },
}));
vi.mock('@/app/owner/(console)/settings/images/resize-image', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/app/owner/(console)/settings/images/resize-image')>()),
  resizeImage: async (_file: Blob, longSide: number, quality: number) => {
    state.resized.push([longSide, quality]);
    const size = state.sizes.shift();
    return size === undefined ? null : ({ size, type: 'image/jpeg' } as Blob);
  },
}));
vi.mock('@/components/ui/image-crop', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/components/ui/image-crop')>()),
  readImageSize: async () => ({ width: 2400, height: 1200 }),
}));

const { needsNewCrop, readAdImageFile, savedAdImage, uploadAdImage } = await import('./ad-image');

const CROP = { x: 0, y: 10, width: 100, height: 60 };
const SAVED = {
  placement: 'home_banner',
  imagePath: 'ads/shown.jpg',
  imageUrl: 'https://img/shown.jpg',
  imageSourcePath: 'ads/source.jpg',
  imageSourceUrl: 'https://img/source.jpg',
  imageCrop: CROP,
} as const;

beforeEach(() => {
  state.sizes = [];
  state.resized = [];
  state.uploads = [];
  state.failUpload = false;
  URL.createObjectURL = () => 'blob:new';
});

describe('저장된 광고의 그림', () => {
  it('원래 그림과 고른 영역에서 다시 시작한다', () => {
    expect(savedAdImage(SAVED)).toEqual({
      shown: { url: 'https://img/shown.jpg', path: 'ads/shown.jpg', blob: null },
      source: { url: 'https://img/source.jpg', path: 'ads/source.jpg', blob: null },
      crop: CROP,
      ratio: 3,
    });
  });

  it('예전 광고는 지금 그림이 원래 그림이고 고른 영역이 없다', () => {
    const image = savedAdImage({
      ...SAVED,
      imageSourcePath: null,
      imageSourceUrl: null,
      imageCrop: null,
    });
    expect(image.source).toEqual(image.shown);
    expect(image.crop).toBeNull();
  });

  it('비율이 다른 자리로 바꾸면 다시 골라야 하고, 배너끼리는 그대로 쓴다', () => {
    const image = savedAdImage(SAVED);
    expect(needsNewCrop(image, 'list_card')).toBe(true);
    expect(needsNewCrop(image, 'owner_benefit')).toBe(false);
    expect(needsNewCrop(image, 'home_banner')).toBe(false);
  });
});

describe('파일 고르기', () => {
  const file = (type: string) => ({ type }) as File;

  it('긴 변 2,400px, 품질 0.92로 줄이고 아직 올리지 않는다', async () => {
    state.sizes = [UPLOAD_MAX_BYTES];
    const result = await readAdImageFile(file('image/png'));
    expect(result).toMatchObject({ ok: true, data: { width: 2400, height: 1200 } });
    expect(state.resized).toEqual([[2400, 0.92]]);
    expect(state.uploads).toEqual([]);
  });

  it('줄여도 5MB가 넘으면 더 줄이고, 그래도 넘으면 알린다', async () => {
    const big = UPLOAD_MAX_BYTES + 1;
    state.sizes = [big, big, 100];
    expect((await readAdImageFile(file('image/png'))).ok).toBe(true);
    expect(state.resized).toEqual([
      [2400, 0.92],
      [2400, 0.8],
      [1200, 0.8],
    ]);
    state.sizes = [big, big, big];
    expect(await readAdImageFile(file('image/png'))).toMatchObject({
      error: { code: 'FILE_TOO_LARGE' },
    });
  });

  it('JPG·PNG·WEBP가 아니거나 열 수 없는 파일은 알린다', async () => {
    expect(await readAdImageFile(file('image/gif'))).toMatchObject({
      error: { code: 'INVALID_FILE_TYPE' },
    });
    expect(state.resized).toEqual([]);
    expect(await readAdImageFile(file('image/png'))).toMatchObject({
      error: { code: 'UNREADABLE' },
    });
  });
});

describe('저장할 때 올리기', () => {
  const fresh = (size: number) => ({ url: 'blob:x', path: null, blob: { size } as Blob });

  it('새로 고른 그림은 보일 그림과 원래 그림을 모두 올린다', async () => {
    const result = await uploadAdImage({
      shown: fresh(1),
      source: fresh(2),
      crop: CROP,
      ratio: 3,
    });
    expect(result).toMatchObject({
      ok: true,
      data: { shown: { path: 'ads/1.jpg' }, source: { path: 'ads/2.jpg' }, crop: CROP },
    });
    expect(state.uploads.sort()).toEqual(['ads/1.jpg', 'ads/2.jpg']);
  });

  it('영역만 다시 고르면 원래 그림은 다시 올리지 않고, 바꾸지 않으면 아무것도 올리지 않는다', async () => {
    const saved = savedAdImage(SAVED);
    const recropped = await uploadAdImage({ ...saved, shown: fresh(3) });
    expect(recropped).toMatchObject({
      data: { shown: { path: 'ads/3.jpg' }, source: { path: 'ads/source.jpg' } },
    });
    expect(state.uploads).toEqual(['ads/3.jpg']);
    state.uploads = [];
    expect(await uploadAdImage(saved)).toEqual(ok(saved));
    expect(state.uploads).toEqual([]);
  });

  it('올리지 못하면 이유를 돌려준다', async () => {
    state.failUpload = true;
    const result = await uploadAdImage({
      shown: fresh(1),
      source: fresh(2),
      crop: CROP,
      ratio: 3,
    });
    expect(result).toMatchObject({ ok: false, error: { code: 'UPLOAD_FAILED' } });
  });
});
