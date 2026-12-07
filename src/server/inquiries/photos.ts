// 문의 사진(비공개 버킷 inquiry-photos)을 잠깐 여는 주소. 서버에서만 부른다.
// 내 문의 상세(read.ts)와 운영자 문의 상세(/admin/inquiries/{id})가 같이 쓴다. 부른 쪽이 먼저 권한을 확인한다.

import 'server-only';

import { INQUIRY_PHOTO_URL_TTL_SECONDS } from '@/server/policy';
import { STORAGE_BUCKETS } from '@/server/storage/paths';
import { createSupabaseAdminClient } from '@/server/supabase/admin';

/** 사진을 INQUIRY_PHOTO_URL_TTL_SECONDS 동안 여는 주소들. 만들지 못한 사진(지워졌거나 Storage 오류)은 뺀다 */
export async function inquiryPhotoUrls(paths: readonly string[]): Promise<{ url: string }[]> {
  if (paths.length === 0) return [];
  const { data, error } = await createSupabaseAdminClient()
    .storage.from(STORAGE_BUCKETS.inquiryPhotos)
    .createSignedUrls([...paths], INQUIRY_PHOTO_URL_TTL_SECONDS);
  if (error || !data) {
    console.error('[inquiries] 문의 사진 주소를 만들지 못했어요:', error?.message);
    return [];
  }
  return data.flatMap((item) => (item.signedUrl ? [{ url: item.signedUrl }] : []));
}
