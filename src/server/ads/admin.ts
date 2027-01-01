'use server';

// 운영자 광고 관리 (A-110 ②, 3단계 3-B). 운영자 화면 /admin/ads에서 부른다. 운영자만(requireAdmin).
// 그림은 서버가 만든 경로(ad-images/ads/무작위.jpg·png·webp)의 서명 주소로 화면이 바로 올리고, 저장할 때 경로 모양과
// 버킷에 실제로 있는지 본다. 보이는 그림과 원래 그림을 따로 올리고, 원래 그림에서 고른 영역도 남긴다(#1078). 광고는 지우지 않고 끈다. 등록·고치기·켜고 끄기는 같은 트랜잭션에서 운영자 처리 기록을 남긴다
// (ad.create·ad.update·ad.enable·ad.disable).

import { z } from 'zod';

import { getDb } from '@/db';
import { fail, ok, type Result } from '@/lib/result';
import { getRequestNow } from '@/lib/request-time';
import { recordAdminAction } from '@/server/admin/action-store';
import { requireAdmin } from '@/server/auth';
import { UPLOAD_ALLOWED_TYPES } from '@/server/policy';
import { newAdImagePath, STORAGE_BUCKETS, STORAGE_ERRORS } from '@/server/storage/paths';
import {
  checkFile,
  type FileInput,
  type SignedUpload,
  signUpload,
} from '@/server/storage/signed-upload';

import { AD_INPUT_MESSAGES, AD_PLACEMENT_LABELS } from './admin-labels';
import { type AdCurrentImages, type AdFields, checkAdInput } from './admin-rules';
import {
  insertAdRow,
  isAdImageStored,
  readAdImages,
  updateAdEnabled,
  updateAdRow,
} from './admin-store';

const idSchema = z.uuid();

/** 광고를 찾을 수 없을 때의 문구 */
const AD_NOT_FOUND = '광고를 찾을 수 없어요. 목록을 새로 고쳐 주세요';

/** 화면이 새 광고의 번호(adId)를 주지 않았을 때의 문구(배포 전에 열어 둔 화면) */
const AD_ID_MISSING = '화면이 오래됐어요. 새로 고친 뒤 다시 저장해 주세요';

function adMemo(fields: AdFields): string {
  return `${AD_PLACEMENT_LABELS[fields.placement]}: ${fields.title}`;
}

/** 새로 올린 그림(보이는 그림, 원래 그림)이 모두 버킷에 있는지. 고치기 전부터 쓰던 경로는 묻지 않는다 */
async function areNewImagesStored(
  db: ReturnType<typeof getDb>,
  fields: AdFields,
  current: AdCurrentImages | null,
): Promise<boolean> {
  const kept = [current?.imagePath, current?.imageSourcePath];
  for (const path of [fields.imagePath, fields.imageSourcePath]) {
    if (path === null || kept.includes(path)) continue;
    if (!(await isAdImageStored(db, path))) return false;
  }
  return true;
}

/**
 * 광고 그림 한 장의 업로드 주소(ad-images/ads/…). 화면은 uploadToSignedUrl({ bucket: 'ad-images', ...결과, file })로 올린다.
 * 실패: INVALID_FILE_TYPE(JPG·PNG·WEBP만), FILE_TOO_LARGE(5MB까지), UPLOAD_UNAVAILABLE, 운영자 확인 실패는 그대로
 */
export async function createAdImageUploadUrl(input: FileInput): Promise<Result<SignedUpload>> {
  const auth = await requireAdmin();
  if (!auth.ok) return auth;
  const file = checkFile(input, UPLOAD_ALLOWED_TYPES, STORAGE_ERRORS.INVALID_FILE_TYPE);
  if (!file.ok) return file;
  return signUpload(STORAGE_BUCKETS.adImages, newAdImagePath(file.data));
}

/**
 * 광고를 등록한다. 값은 checkAdInput 모양(시각은 시간대가 붙은 ISO 문자열)이고, 끝나는 때는 지금보다 뒤여야 한다.
 * adId는 화면이 정한 광고 번호다. 같은 번호로 다시 부르면(연결이 끊긴 뒤 다시 누름) 더 넣지 않고 그 번호를 돌려준다.
 * 실패: INVALID_INPUT(무엇이 틀렸는지 문구), INVALID_PATH(서버가 만든 그림 경로가 아니거나 버킷에 없음), 운영자 확인 실패는 그대로
 */
export async function createAd(input: Record<string, unknown>): Promise<Result<{ adId: string }>> {
  const auth = await requireAdmin();
  if (!auth.ok) return auth;
  const checked = checkAdInput(input, null);
  if (!checked.ok) return fail('INVALID_INPUT', AD_INPUT_MESSAGES[checked.problem]);
  const fields = checked.data;
  if (fields.endsAt <= (await getRequestNow())) {
    return fail('INVALID_INPUT', AD_INPUT_MESSAGES.PERIOD_PAST);
  }
  const id = idSchema.safeParse(input.adId);
  if (!id.success) return fail('INVALID_INPUT', AD_ID_MISSING);
  const adId = id.data;
  const db = getDb();
  if (!(await areNewImagesStored(db, fields, null))) {
    return fail('INVALID_PATH', STORAGE_ERRORS.INVALID_PATH);
  }
  await db.transaction(async (tx) => {
    const added = await insertAdRow(tx, { ...fields, id: adId, createdBy: auth.data.userId });
    if (!added) return;
    await recordAdminAction(tx, {
      adminId: auth.data.userId,
      action: 'ad.create',
      targetType: 'ad',
      targetId: adId,
      memo: adMemo(fields),
    });
  });
  return ok({ adId });
}

/**
 * 광고를 고친다(켜짐은 바꾸지 않는다. 켜고 끄기는 setAdEnabled). 그림을 바꾸지 않았으면 원래 값을 그대로 보낸다(시드 광고처럼 서버가 만든 모양이 아닌 경로도 그대로 둘 수 있다).
 * 실패: AD_NOT_FOUND, INVALID_INPUT, INVALID_PATH, 운영자 확인 실패는 그대로
 */
export async function updateAd(
  input: Record<string, unknown> & { adId?: unknown },
): Promise<Result<{ adId: string }>> {
  const auth = await requireAdmin();
  if (!auth.ok) return auth;
  const id = idSchema.safeParse(input?.adId);
  if (!id.success) return fail('AD_NOT_FOUND', AD_NOT_FOUND);
  const adId = id.data;
  const db = getDb();
  const current = await readAdImages(db, adId);
  if (current === null) return fail('AD_NOT_FOUND', AD_NOT_FOUND);
  const checked = checkAdInput(input, current);
  if (!checked.ok) return fail('INVALID_INPUT', AD_INPUT_MESSAGES[checked.problem]);
  const fields = checked.data;
  if (!(await areNewImagesStored(db, fields, current))) {
    return fail('INVALID_PATH', STORAGE_ERRORS.INVALID_PATH);
  }
  const now = await getRequestNow();
  const updated = await db.transaction(async (tx) => {
    if (!(await updateAdRow(tx, { ...fields, adId, now }))) return false;
    await recordAdminAction(tx, {
      adminId: auth.data.userId,
      action: 'ad.update',
      targetType: 'ad',
      targetId: adId,
      memo: adMemo(fields),
    });
    return true;
  });
  if (!updated) return fail('AD_NOT_FOUND', AD_NOT_FOUND);
  return ok({ adId });
}

/**
 * 광고를 켜거나 끈다. 이미 그 상태면 바꾸지 않고 기록도 남기지 않는다(changed: false).
 * 실패: AD_NOT_FOUND, 운영자 확인 실패는 그대로
 */
export async function setAdEnabled(input: {
  adId: string;
  enabled: boolean;
}): Promise<Result<{ adId: string; changed: boolean }>> {
  const auth = await requireAdmin();
  if (!auth.ok) return auth;
  const id = idSchema.safeParse(input?.adId);
  if (!id.success || typeof input.enabled !== 'boolean') return fail('AD_NOT_FOUND', AD_NOT_FOUND);
  const adId = id.data;
  const now = await getRequestNow();
  const outcome = await getDb().transaction(async (tx) => {
    const result = await updateAdEnabled(tx, { adId, enabled: input.enabled, now });
    if (result === 'changed') {
      await recordAdminAction(tx, {
        adminId: auth.data.userId,
        action: input.enabled ? 'ad.enable' : 'ad.disable',
        targetType: 'ad',
        targetId: adId,
        memo: null,
      });
    }
    return result;
  });
  if (outcome === 'not_found') return fail('AD_NOT_FOUND', AD_NOT_FOUND);
  return ok({ adId, changed: outcome === 'changed' });
}
