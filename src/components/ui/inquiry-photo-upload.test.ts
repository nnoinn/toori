// 문의 사진 한 장 올리기 (C-109·S-413, 연결 31 #719). 사진 줄이기(브라우저 canvas), 업로드 주소(서버 함수),
// Storage 올리기(브라우저)는 가짜로 바꾸고, 어떤 순서로 무엇을 넘기는지와 실패 문구를 본다.
// 기댓값의 근거: #719(createInquiryPhotoUploadUrl → uploadToSignedUrl({ bucket: 'inquiry-photos' })),
// 사진은 샵 사진·사업자등록증처럼 줄여서 올린다(#702), 열 수 없는 사진 문구는 사업자등록증 올리기와 같다

import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  resizeImage: vi.fn(),
  createInquiryPhotoUploadUrl: vi.fn(),
  uploadToSignedUrl: vi.fn(),
}));

vi.mock('@/app/owner/(console)/settings/images/resize-image', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/app/owner/(console)/settings/images/resize-image')>()),
  resizeImage: state.resizeImage,
}));
vi.mock('@/server/inquiries/actions', () => ({
  createInquiryPhotoUploadUrl: state.createInquiryPhotoUploadUrl,
}));
vi.mock('@/server/storage/browser', () => ({ uploadToSignedUrl: state.uploadToSignedUrl }));

const { uploadInquiryPhoto } = await import('./inquiry-photo-upload');
const { fitInquiryPhoto } = await import('./inquiry-rules');

const SIGNED = { path: 'customers/c-1/photo-1.jpg', token: 'token-1', signedUrl: 'https://x' };

beforeEach(() => {
  vi.clearAllMocks();
  state.createInquiryPhotoUploadUrl.mockResolvedValue({ ok: true, data: SIGNED });
  state.uploadToSignedUrl.mockResolvedValue({ ok: true, data: { path: SIGNED.path } });
});

describe('uploadInquiryPhoto', () => {
  it('JPG·PNG·WEBP 사진은 줄인 파일의 형식·크기로 주소를 받아 문의 사진 버킷에 올리고 경로를 돌려준다', async () => {
    const resized = new Blob(['0123456789'], { type: 'image/jpeg' });
    state.resizeImage.mockResolvedValue(resized);
    const file = new File(['원본 사진'], 'shot.png', { type: 'image/png' });

    const result = await uploadInquiryPhoto(file);

    expect(state.resizeImage).toHaveBeenCalledWith(file, fitInquiryPhoto);
    expect(state.createInquiryPhotoUploadUrl).toHaveBeenCalledWith({
      contentType: 'image/jpeg',
      size: 10,
    });
    expect(state.uploadToSignedUrl).toHaveBeenCalledWith({
      bucket: 'inquiry-photos',
      path: SIGNED.path,
      token: SIGNED.token,
      file: resized,
    });
    expect(result).toEqual({ ok: true, path: SIGNED.path, blob: resized });
  });

  it('열 수 없는 사진이면 서버에 묻지 않고 다른 파일을 고르라고 한다', async () => {
    state.resizeImage.mockResolvedValue(null);

    const result = await uploadInquiryPhoto(new File(['x'], 'broken.jpg', { type: 'image/jpeg' }));

    expect(result).toEqual({
      ok: false,
      code: 'OPEN_FAILED',
      message: '사진을 열 수 없어요. 다른 파일을 골라 주세요',
    });
    expect(state.createInquiryPhotoUploadUrl).not.toHaveBeenCalled();
    expect(state.uploadToSignedUrl).not.toHaveBeenCalled();
  });

  it('사진이 아닌 파일은 줄이지 않고 그대로 서버에 물어 서버 문구를 보여 준다', async () => {
    state.createInquiryPhotoUploadUrl.mockResolvedValue({
      ok: false,
      error: { code: 'INVALID_FILE_TYPE', message: 'JPG·PNG·WEBP 사진만 올릴 수 있어요' },
    });
    const file = new File(['GIF89a'], 'move.gif', { type: 'image/gif' });

    const result = await uploadInquiryPhoto(file);

    expect(state.resizeImage).not.toHaveBeenCalled();
    expect(state.createInquiryPhotoUploadUrl).toHaveBeenCalledWith({
      contentType: 'image/gif',
      size: file.size,
    });
    expect(result).toEqual({
      ok: false,
      code: 'INVALID_FILE_TYPE',
      message: 'JPG·PNG·WEBP 사진만 올릴 수 있어요',
    });
    expect(state.uploadToSignedUrl).not.toHaveBeenCalled();
  });

  it('업로드 주소를 받지 못하면(로그인 풀림 등) 올리지 않고 서버 문구를 돌려준다', async () => {
    state.resizeImage.mockResolvedValue(new Blob(['x'], { type: 'image/jpeg' }));
    state.createInquiryPhotoUploadUrl.mockResolvedValue({
      ok: false,
      error: { code: 'UNAUTHENTICATED', message: '로그인이 필요해요' },
    });

    const result = await uploadInquiryPhoto(new File(['x'], 'a.jpg', { type: 'image/jpeg' }));

    expect(result).toEqual({ ok: false, code: 'UNAUTHENTICATED', message: '로그인이 필요해요' });
    expect(state.uploadToSignedUrl).not.toHaveBeenCalled();
  });

  it('Storage에 올리지 못하면 올리기 실패 문구를 돌려준다', async () => {
    state.resizeImage.mockResolvedValue(new Blob(['x'], { type: 'image/jpeg' }));
    state.uploadToSignedUrl.mockResolvedValue({
      ok: false,
      error: { code: 'UPLOAD_FAILED', message: '파일을 올리지 못했어요. 다시 시도해 주세요' },
    });

    const result = await uploadInquiryPhoto(new File(['x'], 'a.jpg', { type: 'image/jpeg' }));

    expect(result).toEqual({
      ok: false,
      code: 'UPLOAD_FAILED',
      message: '파일을 올리지 못했어요. 다시 시도해 주세요',
    });
  });
});
