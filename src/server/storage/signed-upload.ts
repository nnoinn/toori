// 서명된 업로드 주소 만들기와 파일 형식·크기 확인(#47 6장). 서버에서만 부른다.
// 샵 사진·사업자등록증(upload.ts)과 문의 사진(@/server/inquiries/actions)이 같이 쓴다.
// 'use server' 파일은 함수만 내보낼 수 있어서 같이 쓰는 도우미를 여기에 둔다.

import 'server-only';

import { z } from 'zod';

import { fail, ok, type Result } from '@/lib/result';
import { UPLOAD_MAX_BYTES } from '@/server/policy';
import { createSupabaseAdminClient } from '@/server/supabase/admin';

import { STORAGE_ERRORS } from './paths';

export type SignedUpload = { path: string; token: string; signedUrl: string };

export type FileInput = { contentType: string; size: number };

/** 형식·크기 확인. 화면이 보낸 값이라 믿지 않고, 실제 파일은 버킷 설정이 한 번 더 막는다 */
export function checkFile<T extends string>(
  input: FileInput,
  types: readonly [T, ...T[]],
  typeError: string,
): Result<T> {
  const type = z.enum(types).safeParse(input?.contentType);
  if (!type.success) return fail('INVALID_FILE_TYPE', typeError);
  const size = z.number().int().positive().max(UPLOAD_MAX_BYTES).safeParse(input.size);
  if (!size.success) return fail('FILE_TOO_LARGE', STORAGE_ERRORS.FILE_TOO_LARGE);
  return ok(type.data);
}

/** 그 버킷의 그 경로에 올릴 서명된 주소. 화면은 uploadToSignedUrl(@/server/storage/browser)로 바로 올린다 */
export async function signUpload(bucket: string, path: string): Promise<Result<SignedUpload>> {
  const { data, error } = await createSupabaseAdminClient()
    .storage.from(bucket)
    .createSignedUploadUrl(path);
  if (error || !data) {
    console.error('[storage] 업로드 주소 만들기 실패:', bucket, error?.message);
    return fail('UPLOAD_UNAVAILABLE', STORAGE_ERRORS.UPLOAD_UNAVAILABLE);
  }
  return ok({ path: data.path, token: data.token, signedUrl: data.signedUrl });
}
