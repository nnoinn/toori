'use server';

// 문의하기 (C-109 고객·S-413 원장님, 연결 31 #719). 쓰기 창이 부른다. 고객·원장님이 같은 함수를 쓰고,
// 어느 계정인지는 세션(로그인 때 고른 모드)으로 정한다. 입력의 계정 id는 쓰지 않는다(X-102).
// 사진은 사업자등록증처럼 서버가 그 계정 폴더의 업로드 주소를 주고, 화면이 Storage에 바로 올린 뒤 경로만 보낸다.
// 올리고 보내지 않은 사진은 하루 뒤 매일 작업이 지운다(#702). 운영자 답변은 A-116이다.

import { refresh } from 'next/cache';
import { z } from 'zod';

import { getDb } from '@/db';
import type { Result } from '@/lib/result';
import { UPLOAD_ALLOWED_TYPES } from '@/server/policy';
import {
  isInquiryPhotoPath,
  newInquiryPhotoPath,
  STORAGE_BUCKETS,
  STORAGE_ERRORS,
} from '@/server/storage/paths';
import {
  checkFile,
  type FileInput,
  type SignedUpload,
  signUpload,
} from '@/server/storage/signed-upload';

import { INQUIRY_INPUT_MESSAGES, inquiryFail, type InquiryResult } from './errors';
import { checkInquiryInput } from './rules';
import { type InquirySender, requireInquirySender } from './sender';
import {
  findResentInquiry,
  type InquiryDraft,
  insertInquiry,
  lockInquirySender,
  readAttachedInquiryPhotos,
  readSenderReservation,
  readStoredInquiryPhotos,
} from './store';

const idSchema = z.uuid();

function photoOwner(sender: InquirySender) {
  return sender.kind === 'customer'
    ? { customerId: sender.customerId }
    : { ownerId: sender.ownerId };
}

/**
 * 문의 사진 한 장의 업로드 주소. 지금 계정 폴더(inquiry-photos/customers/{고객 id}/…, owners/{원장님 id}/…)에 올라간다.
 * 화면은 uploadToSignedUrl({ bucket: 'inquiry-photos', ...결과, file })로 올린다.
 * 실패: INVALID_FILE_TYPE(JPG·PNG·WEBP만), FILE_TOO_LARGE(5MB까지), UPLOAD_UNAVAILABLE, 로그인 실패는 그대로
 */
export async function createInquiryPhotoUploadUrl(input: FileInput): Promise<Result<SignedUpload>> {
  const auth = await requireInquirySender();
  if (!auth.ok) return auth;
  const file = checkFile(input, UPLOAD_ALLOWED_TYPES, STORAGE_ERRORS.INVALID_FILE_TYPE);
  if (!file.ok) return file;
  return signUpload(
    STORAGE_BUCKETS.inquiryPhotos,
    newInquiryPhotoPath(photoOwner(auth.data), file.data),
  );
}

/**
 * 문의를 보낸다. account는 쓰기 창을 연 계정('customer' 고객 화면, 'owner' 원장님 화면), category는 그 계정 종류의 유형,
 * body는 1~2,000자, photoPaths는 올린 사진 경로 0~3개, reservationId는 관련 예약(선택).
 * 실패: ACCOUNT_CHANGED(account와 지금 로그인한 계정이 다름. 쓰는 동안 다른 탭에서 계정을 바꾸면, #719),
 * INVALID_INPUT(유형·내용·사진 수), INVALID_PATH(내 폴더가 아니거나 파일이 없거나 겹치거나 이미 다른 문의에 붙음),
 * RESERVATION_NOT_FOUND(없는 예약, 남의 예약·남의 샵 예약), SAVE_FAILED. 로그인 실패는 그대로.
 * 답을 못 받아 똑같은 문의를 다시 보내면(INQUIRY_RESEND_MINUTES 안) 새로 만들지 않고 앞의 문의를 성공으로 돌려준다(#1127).
 * 저장하면 refresh()를 불러서, 뒤로 갔을 때 보내기 전에 열어 본 내 문의 목록이 그대로 나오지 않게 한다(#1127)
 */
export async function submitInquiry(input: {
  account: InquirySender['kind'];
  category: string;
  body: string;
  photoPaths?: string[];
  reservationId?: string | null;
}): Promise<InquiryResult<{ inquiryId: string; createdAt: Date }>> {
  const auth = await requireInquirySender();
  if (!auth.ok) return auth;
  const sender = auth.data;
  // 보내는 사람은 세션으로 정하되, 화면이 연 계정과 다르면 보내지 않는다(다른 계정의 문의로 저장되지 않게)
  if (input?.account !== sender.kind) return inquiryFail('ACCOUNT_CHANGED');
  const checked = checkInquiryInput(sender.kind, {
    category: input?.category,
    body: input?.body,
    photoPaths: input?.photoPaths,
  });
  if (!checked.ok) return inquiryFail('INVALID_INPUT', INQUIRY_INPUT_MESSAGES[checked.problem]);
  const { photoPaths: rawPaths } = checked.data;
  // 그 계정 폴더의, 서버가 만든 모양인 경로만. 같은 사진을 두 번 붙이지 않는다
  const owner = photoOwner(sender);
  if (!rawPaths.every((path) => isInquiryPhotoPath(owner, path)))
    return inquiryFail('INVALID_PATH');
  const photoPaths = rawPaths as string[];
  if (new Set(photoPaths).size !== photoPaths.length) return inquiryFail('INVALID_PATH');

  const rawReservationId = input?.reservationId ?? null;
  let reservationId: string | null = null;
  if (rawReservationId !== null) {
    const id = idSchema.safeParse(rawReservationId);
    if (!id.success) return inquiryFail('RESERVATION_NOT_FOUND');
    reservationId = id.data;
  }

  const draft: InquiryDraft = {
    sender,
    category: checked.data.category,
    body: checked.data.body,
    photoPaths,
    reservationId,
  };
  let saved: { id: string; createdAt: Date } | null;
  try {
    const db = getDb();
    if (reservationId !== null && !(await readSenderReservation(db, { sender, reservationId }))) {
      return inquiryFail('RESERVATION_NOT_FOUND');
    }
    saved = await db.transaction(async (tx) => {
      await lockInquirySender(tx, sender);
      // 사진보다 먼저 본다. 다시 보낸 문의의 사진은 앞의 문의에 이미 붙어 있다
      const resent = await findResentInquiry(tx, draft);
      if (resent) return resent;
      if (photoPaths.length > 0) {
        const [stored, attached] = await Promise.all([
          readStoredInquiryPhotos(tx, photoPaths),
          readAttachedInquiryPhotos(tx, photoPaths),
        ]);
        if (photoPaths.some((path) => !stored.has(path) || attached.has(path))) return null;
      }
      return insertInquiry(tx, draft);
    });
  } catch (error) {
    console.error('[inquiries] 문의를 저장하지 못했어요:', error);
    return inquiryFail('SAVE_FAILED');
  }
  if (!saved) return inquiryFail('INVALID_PATH');
  refresh();
  return { ok: true, data: { inquiryId: saved.id, createdAt: saved.createdAt } };
}
