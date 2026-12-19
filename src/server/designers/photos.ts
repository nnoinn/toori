// 디자이너 사진 파일 지우기 (S-414). 사진을 바꾸거나 빼거나 디자이너를 숨긴 뒤(내보내며 숨긴 것 포함) 부른다.

import 'server-only';

import { STORAGE_BUCKETS } from '@/server/storage';
import { createSupabaseAdminClient } from '@/server/supabase/admin';

/**
 * Storage에서 사진 파일을 지운다. DB는 이미 바뀌었으므로 실패해도 화면에는 성공으로 보여주고 기록만 남긴다
 * (남은 파일은 어디서도 가리키지 않아 손님 화면에 나오지 않는다)
 */
export async function removeDesignerPhotos(paths: string[]): Promise<void> {
  const { error } = await createSupabaseAdminClient()
    .storage.from(STORAGE_BUCKETS.shopImages)
    .remove(paths);
  if (error) console.error('[designers] Storage 사진 지우기 실패:', paths.length, error.message);
}
