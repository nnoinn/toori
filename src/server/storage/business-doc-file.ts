// 사업자등록증 파일 내려받기 (AI 입점 심사 A-115). 서버에서만 부른다.
// 비공개 버킷 business-docs에서 관리자 연결로 받는다. 부르는 쪽(심사 흐름)이 DB에 저장된 경로만 넘기고, 화면에서는 부르지 않는다.

import 'server-only';

import type { AiFile } from '@/server/ai/read-files';
import { createSupabaseAdminClient } from '@/server/supabase/admin';

import { businessDocContentType, STORAGE_BUCKETS } from './paths';

/** 등록증 파일을 받아 AI에게 넘길 모양으로. 형식을 모르거나, 파일이 없거나, 받지 못하면 null */
export async function downloadBusinessDoc(path: string): Promise<AiFile | null> {
  const mediaType = businessDocContentType(path);
  if (!mediaType) return null;
  const { data, error } = await createSupabaseAdminClient()
    .storage.from(STORAGE_BUCKETS.businessDocs)
    .download(path);
  if (error || !data) return null;
  return { bytes: new Uint8Array(await data.arrayBuffer()), mediaType };
}
