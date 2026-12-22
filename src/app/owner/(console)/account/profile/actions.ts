'use server';

// 내 디자이너 프로필 저장 (S-415 권한 표 '자기 디자이너의 사진·직급·소개', DESIGNER-08). 화면(profile-form.tsx)에서 부른다.
// 디자이너에 연결된 계정(디자이너, 디자이너이면서 매니저)이 자기 디자이너의 직급·소개만 고친다.
// 어느 디자이너인지는 화면이 보내지 않고 로그인한 계정의 연결(requireMember의 designerId)로 정한다. 그래서 다른 디자이너는 고칠 수 없다.
// 사진은 디자이너 계정이 받을 업로드 주소가 아직 없어서(createShopImageUploadUrl은 원장님·매니저만) 다음에 더한다.

import { refresh } from 'next/cache';

import { getDb } from '@/db';
import { fail, type ResultError } from '@/lib/result';
import { requireMember } from '@/server/auth';

import { updateDesignerProfile } from '../../settings/designers/designer-store';
import {
  type DesignerFieldErrors,
  validateDesignerProfile,
} from '../../settings/designers/designers';
import { MY_PROFILE_TEXT } from './profile-rules';

export type SaveMyProfileResponse =
  { ok: true } | { ok: false; error: ResultError & { fieldErrors?: DesignerFieldErrors } };

/** 내 디자이너의 직급·소개를 저장한다. input: { title, intro } (비우면 없음) */
export async function saveMyDesignerProfile(input: unknown): Promise<SaveMyProfileResponse> {
  const auth = await requireMember();
  if (!auth.ok) return auth;
  const { shopId, designerId } = auth.data;
  if (designerId === null) return fail('NOT_DESIGNER', MY_PROFILE_TEXT.notDesigner);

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
  const saved = await updateDesignerProfile(getDb(), shopId, designerId, checked.data);
  if (!saved.ok) return saved;
  refresh();
  return { ok: true };
}
