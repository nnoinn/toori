// 문의 정리 (A-116, #702 12/2 (가)·#703). 서버에서만 부른다.
// 매일 오후 1시 새 매물 알림 예약 작업(/api/cron/slot-digest)이 알림을 보내기 전에 부르고, 지운 수가 예약 작업 기록에 남는다.
// 1) 보내지 않은 사진: 문의를 쓰다 그만둬서 어느 문의에도 붙지 않은 사진을 올린 지 하루 뒤에 지운다
// 2) 보관 기간이 지난 문의: 답변한 때(없으면 받은 때)부터 3년이 지나면 사진을 먼저 지우고 문의를 지운다.
//    사진을 지우지 못하면 문의도 남긴다(문의를 먼저 지우면 어느 사진인지 알 수 없다). 다음 날 다시 한다.
//    운영자의 답변 기록(admin_actions)은 답변했다는 사실만 있어서 그대로 둔다
// 탈퇴 30일 뒤 정리(#154)는 문의를 지우지 않는다. 보관 기간 동안 남기고 여기서 지운다.
// 무엇이 실패해도 던지지 않고 결과에 남긴다. 사진 경로에는 계정 id가 있어서 로그에 남기지 않는다

import 'server-only';

import type { getDb } from '@/db';
import { STORAGE_BUCKETS } from '@/server/storage/paths';
import { createSupabaseAdminClient } from '@/server/supabase/admin';

import { deleteExpiredInquiry, selectExpiredInquiries, selectUnsentPhotos } from './cleanup-store';

type Db = ReturnType<typeof getDb>;

/** 한 번 실행에서 지우는 보내지 않은 사진 수(남으면 다음 날 이어서 한다) */
const UNSENT_LIMIT = 500;
/** 한 번 실행에서 지우는 문의 수(남으면 다음 날 이어서 한다) */
const EXPIRED_LIMIT = 100;
/** Storage API에 한 번에 지우라고 넘기는 파일 수 */
const REMOVE_BATCH = 100;

export type InquiryCleanup = {
  /** 지운, 보내지 않은 사진 */
  unsentPhotos: number;
  /** 지운, 보관 기간이 지난 문의 */
  inquiries: number;
  /** 지우지 못한, 보내지 않은 사진 */
  unsentPhotosFailed: number;
  /** 사진이나 문의를 지우지 못해서 남긴 문의 */
  inquiriesFailed: number;
  /** 지울 것을 읽지 못한 일(보내지 않은 사진, 보관 기간이 지난 문의)의 수 */
  unread: number;
  /** 시간이 다 돼서 다음 날로 미룬 사진·문의 수. 없으면 넣지 않는다 */
  postponed?: number;
};

/** 문의 사진 버킷에서 파일을 지운다. 지웠으면 true(이미 없는 파일도 지운 것으로 본다) */
export type RemovePhotos = (paths: readonly string[]) => Promise<boolean>;

const errorName = (error: unknown) => (error instanceof Error ? error.name : 'unknown');

const removePhotos: RemovePhotos = async (paths) => {
  const { error } = await createSupabaseAdminClient()
    .storage.from(STORAGE_BUCKETS.inquiryPhotos)
    .remove([...paths]);
  if (error) console.error('[inquiry-cleanup] 사진 지우기 실패:', paths.length, error.message);
  return !error;
};

/**
 * 보내지 않은 사진과 보관 기간이 지난 문의를 지운다.
 * hasTime이 false면 하던 한 묶음·한 건까지만 지우고 멈춘다. 남은 것은 다음 날 이어서 지운다
 */
export async function cleanUpInquiries(
  db: Db,
  now: Date,
  {
    remove = removePhotos,
    hasTime = () => true,
  }: { remove?: RemovePhotos; hasTime?: () => boolean } = {},
): Promise<InquiryCleanup> {
  const result: InquiryCleanup = {
    unsentPhotos: 0,
    inquiries: 0,
    unsentPhotosFailed: 0,
    inquiriesFailed: 0,
    unread: 0,
  };
  // 저장소에 연결하지 못해 던져도 못 지운 것으로 본다
  const removed = async (paths: readonly string[]) => {
    try {
      return await remove(paths);
    } catch (error) {
      console.error('[inquiry-cleanup] 사진 지우기 실패:', paths.length, errorName(error));
      return false;
    }
  };
  const read = async <T>(list: Promise<T[]>): Promise<T[]> => {
    try {
      return await list;
    } catch (error) {
      console.error('[inquiry-cleanup] 지울 목록 읽기 실패:', errorName(error));
      result.unread += 1;
      return [];
    }
  };

  const unsent = await read(selectUnsentPhotos(db, { now, limit: UNSENT_LIMIT }));
  for (let start = 0; start < unsent.length; start += REMOVE_BATCH) {
    if (!hasTime()) return { ...result, postponed: unsent.length - start };
    const batch = unsent.slice(start, start + REMOVE_BATCH);
    if (await removed(batch)) result.unsentPhotos += batch.length;
    else result.unsentPhotosFailed += batch.length;
  }

  const expired = await read(selectExpiredInquiries(db, { now, limit: EXPIRED_LIMIT }));
  for (const [index, { id, photoPaths }] of expired.entries()) {
    if (!hasTime()) return { ...result, postponed: expired.length - index };
    if (photoPaths.length > 0 && !(await removed(photoPaths))) {
      result.inquiriesFailed += 1;
      continue;
    }
    try {
      if (await deleteExpiredInquiry(db, { id, now })) result.inquiries += 1;
    } catch (error) {
      console.error('[inquiry-cleanup] 문의 지우기 실패:', errorName(error));
      result.inquiriesFailed += 1;
    }
  }
  return result;
}
