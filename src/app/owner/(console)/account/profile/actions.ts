'use server';

// 내 디자이너 프로필 저장 (S-415 권한 표 '자기 디자이너의 사진·직급·소개', DESIGNER-08). 화면(profile-form.tsx)에서 부른다.
// 디자이너에 연결된 계정(디자이너, 디자이너이면서 매니저)이 자기 디자이너의 사진·직급·소개만 고친다.
// 어느 디자이너인지는 화면이 보내지 않고 로그인한 계정의 연결(requireMember의 designerId)로 정한다. 그래서 다른 디자이너는 고칠 수 없다.
// 사진은 화면이 디자이너 업로드 주소(createMyDesignerPhotoUploadUrl, #929)로 그 디자이너 폴더에 올린 뒤 경로를 넘긴다.
// 서버는 그 디자이너 폴더 경로인지 확인하고(assertDesignerPhotoPath. 샵 대표 사진 경로를 넣어 지우지 못하게), 본인 사진이라
// 동의 9-3(원장님·매니저가 남의 사진을 올릴 때)은 받지 않는다. 바뀐 예전 사진은 지우고, 저장하지 못하면 확인한 새 사진만 지운다.

import { refresh } from 'next/cache';

import { getDb } from '@/db';
import { fail, type ResultError } from '@/lib/result';
import { requireMember } from '@/server/auth';
import { removeDesignerPhotos } from '@/server/designers/photos';
import { assertDesignerPhotoPath } from '@/server/storage';

import { updateDesignerProfile } from '../../settings/designers/designer-store';
import {
  type DesignerFieldErrors,
  parsePhotoChange,
  validateDesignerProfile,
} from '../../settings/designers/designers';
import { MY_PROFILE_TEXT } from './profile-rules';

export type SaveMyProfileResponse =
  { ok: true } | { ok: false; error: ResultError & { fieldErrors?: DesignerFieldErrors } };

/**
 * 내 디자이너의 사진·직급·소개를 저장한다. input: { title, intro } (비우면 없음),
 * photo: { kind: 'keep' } | { kind: 'set', path, consent } | { kind: 'remove' } (consent는 보지 않는다)
 */
export async function saveMyDesignerProfile(
  input: unknown,
  photo: unknown = { kind: 'keep' },
): Promise<SaveMyProfileResponse> {
  const change = parsePhotoChange(photo);
  // 그 디자이너 폴더로 확인한 새 사진. 저장하지 못하면 이것만 지운다(확인하지 못한 경로는 남의 사진일 수 있어서 건드리지 않는다)
  let verifiedUpload: string | null = null;
  const result = await save();
  if (!result.ok && verifiedUpload) await removeDesignerPhotos([verifiedUpload]);
  return result;

  async function save(): Promise<SaveMyProfileResponse> {
    const auth = await requireMember();
    if (!auth.ok) return auth;
    const { shopId, designerId } = auth.data;
    if (designerId === null) return fail('NOT_DESIGNER', MY_PROFILE_TEXT.notDesigner);
    if (!change) return fail('INVALID_INPUT', MY_PROFILE_TEXT.photoAgain);
    if (change.kind === 'set') {
      const path = await assertDesignerPhotoPath({ shopId, designerId }, change.path);
      if (!path.ok) return path;
      verifiedUpload = change.path;
    }

    const checked = validateDesignerProfile(input);
    if (!checked.ok) {
      return {
        ok: false,
        error: {
          code: 'INVALID_INPUT',
          message: '입력한 내용을 다시 확인해 주세요',
          fieldErrors: checked.fieldErrors,
        },
      };
    }
    const saved = await getDb().transaction((tx) =>
      updateDesignerProfile(tx, shopId, designerId, checked.data, change),
    );
    if (!saved.ok) return saved;
    if (saved.data.replacedPhotoPath) await removeDesignerPhotos([saved.data.replacedPhotoPath]);
    refresh();
    return { ok: true };
  }
}
