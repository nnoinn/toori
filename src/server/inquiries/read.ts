// 내 문의 목록·상세와 쓰기 창의 관련 예약 (C-109·S-413, 연결 31 #719). 서버 컴포넌트에서 부른다.
// 고객·원장님이 같은 함수를 쓰고, 어느 계정인지는 세션으로 정한다(입력에 계정 id를 받지 않는다).

import 'server-only';

import { z } from 'zod';

import type { InquiryCategory, InquiryStatus } from '@/db/schema/feedback';
import { getDb } from '@/db';
import { ok, type Result } from '@/lib/result';
import { INQUIRY_PHOTO_URL_TTL_SECONDS } from '@/server/policy';
import { STORAGE_BUCKETS } from '@/server/storage/paths';
import { createSupabaseAdminClient } from '@/server/supabase/admin';

import { inquiryFail } from './errors';
import { inquiryBodyPreview } from './rules';
import { requireInquirySender } from './sender';
import {
  type InquiryReservation,
  readSenderReservation,
  selectSenderInquiries,
  selectSenderInquiry,
} from './store';

export type { InquiryReservation } from './store';

/** 내 문의 목록 한 줄 */
export type MyInquirySummary = {
  id: string;
  category: InquiryCategory;
  /** 내용 앞부분(줄바꿈은 빈칸, 길면 '…') */
  bodyPreview: string;
  status: InquiryStatus;
  createdAt: Date;
  answeredAt: Date | null;
  reservation: InquiryReservation | null;
};

/** 내 문의 상세. 사진 주소는 잠깐(INQUIRY_PHOTO_URL_TTL_SECONDS) 열리는 주소다 */
export type MyInquiryDetail = {
  id: string;
  category: InquiryCategory;
  body: string;
  photos: { url: string }[];
  status: InquiryStatus;
  answer: string | null;
  answeredAt: Date | null;
  createdAt: Date;
  reservation: InquiryReservation | null;
};

const idSchema = z.uuid();

/** 지금 계정의 문의 전부(최근 것부터). 로그인 실패는 그대로 */
export async function listMyInquiries(): Promise<Result<MyInquirySummary[]>> {
  const auth = await requireInquirySender();
  if (!auth.ok) return auth;
  const rows = await selectSenderInquiries(getDb(), auth.data);
  return ok(
    rows.map((row) => ({
      id: row.id,
      category: row.category,
      bodyPreview: inquiryBodyPreview(row.body),
      status: row.status,
      createdAt: row.createdAt,
      answeredAt: row.answeredAt,
      reservation: row.reservation,
    })),
  );
}

/** 사진을 잠깐 여는 주소들. 만들지 못한 사진(지워졌거나 Storage 오류)은 뺀다 */
async function photoUrls(paths: readonly string[]): Promise<{ url: string }[]> {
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

/** 지금 계정의 문의 하나. 실패: INQUIRY_NOT_FOUND(없거나 남의 문의), 로그인 실패는 그대로 */
export async function getMyInquiry(inquiryId: string): Promise<Result<MyInquiryDetail>> {
  const auth = await requireInquirySender();
  if (!auth.ok) return auth;
  const id = idSchema.safeParse(inquiryId);
  if (!id.success) return inquiryFail('INQUIRY_NOT_FOUND');
  const row = await selectSenderInquiry(getDb(), { sender: auth.data, inquiryId: id.data });
  if (!row) return inquiryFail('INQUIRY_NOT_FOUND');
  return ok({
    id: row.id,
    category: row.category,
    body: row.body,
    photos: await photoUrls(row.photoPaths),
    status: row.status,
    answer: row.answer,
    answeredAt: row.answeredAt,
    createdAt: row.createdAt,
    reservation: row.reservation,
  });
}

/**
 * 쓰기 창에 붙일 관련 예약(예약 상세의 [문의하기]). 고객은 본인 예약, 원장님은 본인 샵 예약만.
 * 실패: RESERVATION_NOT_FOUND(없거나 남의 예약), 로그인 실패는 그대로
 */
export async function getInquiryReservation(
  reservationId: string,
): Promise<Result<InquiryReservation>> {
  const auth = await requireInquirySender();
  if (!auth.ok) return auth;
  const id = idSchema.safeParse(reservationId);
  if (!id.success) return inquiryFail('RESERVATION_NOT_FOUND');
  const row = await readSenderReservation(getDb(), { sender: auth.data, reservationId: id.data });
  return row ? ok(row) : inquiryFail('RESERVATION_NOT_FOUND');
}
