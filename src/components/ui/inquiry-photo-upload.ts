// 문의 사진 한 장 올리기 (C-109 고객·S-413 원장님, 연결 31 #719). 브라우저('use client')에서만 쓴다.
// 사진은 샵 사진·사업자등록증처럼 줄여서(긴 변 1600px JPG, 사진 속 위치 정보 지움) 올린다. 세로로 긴 캡처는 글자를 읽을 수 있게 덜 줄인다.
// 줄이는 함수는 원장님 사진 올리기(O6, 정민석)의 것을 고치지 않고 가져다 쓴다.
// 서버(createInquiryPhotoUploadUrl)가 지금 계정 폴더의 업로드 주소를 주고, 비공개 버킷(inquiry-photos)에 바로 올린 뒤 경로를 돌려준다.
// 형식·크기 검사는 서버가 하고 그 문구를 그대로 보여 준다(JPG·PNG·WEBP, 5MB까지).

import {
  isAllowedImageType,
  resizeImage,
} from '@/app/owner/(console)/settings/images/resize-image';
import { createInquiryPhotoUploadUrl } from '@/server/inquiries/actions';
import { uploadToSignedUrl } from '@/server/storage/browser';

import { fitInquiryPhoto, INQUIRY_PHOTO_OPEN_FAILED } from './inquiry-rules';

/** 성공하면 blob은 실제로 올린 파일(줄인 사진)이다. 미리보기에 쓴다 */
export type InquiryPhotoUpload =
  { ok: true; path: string; blob: Blob } | { ok: false; code: string; message: string };

/** 사진 한 장을 줄여 올린다. 성공하면 문의에 붙일 경로, 실패하면 코드와 보여 줄 문구 */
export async function uploadInquiryPhoto(file: File): Promise<InquiryPhotoUpload> {
  let blob: Blob = file;
  // 올릴 수 있는 사진 종류만 줄인다. 그 밖의 파일은 그대로 서버에 물어 서버 문구("JPG·PNG·WEBP 사진만…")를 보여 준다
  if (isAllowedImageType(file.type)) {
    const resized = await resizeImage(file, fitInquiryPhoto);
    if (!resized) return { ok: false, code: 'OPEN_FAILED', message: INQUIRY_PHOTO_OPEN_FAILED };
    blob = resized;
  }
  const signed = await createInquiryPhotoUploadUrl({ contentType: blob.type, size: blob.size });
  if (!signed.ok) return { ok: false, ...signed.error };
  const uploaded = await uploadToSignedUrl({
    bucket: 'inquiry-photos',
    path: signed.data.path,
    token: signed.data.token,
    file: blob,
  });
  if (!uploaded.ok) return { ok: false, ...uploaded.error };
  return { ok: true, path: signed.data.path, blob };
}
