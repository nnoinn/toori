'use server';

// 활동이 줄어든 샵(A-112, 3단계 3-B). 운영자 화면 /admin/shops/inactive에서 부른다. 운영자만(requireAdmin).
// [알림 보내기]: 그 샵 원장님 한 명에게 정보성 대상 알림을 보낸다(A-109와 같은 길, 운영자 처리 기록 notification.target_send).
//   문구는 정해 둔 양식 중에서 고르거나 직접 쓴다(12/15 nnoinn, checkInactiveShopNotice). 저절로 보내지 않는다.
// [선택한 샵에 알림 보내기](12/15 nnoinn): 체크 칸으로 고른 샵마다 위와 같은 알림을 한 번씩 보낸다. 샵마다 보내서
//   샵마다 처리 기록이 남고 목록의 '마지막 알림'도 샵마다 바뀐다. 보내지 못한 샵(승인이 풀림·원장님 탈퇴·저장 실패)은 건너뛰고 센다.
// [연락함]: 운영자가 원장님에게 연락한 것을 운영자 처리 기록(shop.contacted, 메모 선택)에 남긴다.

import { z } from 'zod';

import { getDb } from '@/db';
import { ok, type Result } from '@/lib/result';
import { recordAdminAction } from '@/server/admin/action-store';
import { requireAdmin } from '@/server/auth';
import { INACTIVE_SHOP_NOTICE_MAX } from '@/server/policy/admin';
import { deliverTargetNotification } from '@/server/target-notify/deliver';
import { selectTargetRecipients } from '@/server/target-notify/store';

import { inactiveShopFail } from './inactive-shops-errors';
import {
  checkInactiveShopNotice,
  type InactiveShopNotice,
  inactiveShopNoticeInput,
  SHOP_CONTACTED_ACTION,
  SHOP_TARGET_TYPE,
  toContactMemo,
} from './inactive-shops-rules';
import { readApprovedShopOwner } from './inactive-shops-store';

type Db = ReturnType<typeof getDb>;

const idSchema = z.uuid();
const shopIdsSchema = z.array(z.uuid()).min(1).max(INACTIVE_SHOP_NOTICE_MAX);

function readShopId(input: unknown): string | null {
  const parsed = idSchema.safeParse((input as { shopId?: unknown } | null)?.shopId);
  return parsed.success ? parsed.data : null;
}

/** 화면이 정한 보내기 번호(sendId). 같은 번호로는 한 원장님에게 한 번만 보낸다 */
function readSendId(input: unknown): string | null {
  const parsed = idSchema.safeParse((input as { sendId?: unknown } | null)?.sendId);
  return parsed.success ? parsed.data : null;
}

/** 화면이 보낸 알림 고르기(notice: 양식 또는 직접 쓰기)를 보낼 문구로 바꾼다 */
function readNotice(input: unknown) {
  return checkInactiveShopNotice((input as { notice?: unknown } | null)?.notice);
}

/** 그 샵 원장님 한 명에게 알림을 보낸다. 성공하면 푸시를 켜 둔 기기로도 보냈는지(pushed)를 돌려준다 */
async function noticeShop(
  db: Db,
  adminId: string,
  shopId: string,
  text: InactiveShopNotice,
  sendId: string,
): Promise<Result<{ pushed: boolean }>> {
  const shop = await readApprovedShopOwner(db, shopId);
  if (shop === null) return inactiveShopFail('SHOP_NOT_FOUND');
  const notice = inactiveShopNoticeInput(shop.ownerId, text);
  // 특정 원장님 한 명(탈퇴했으면 없다)
  const userIds = await selectTargetRecipients(db, notice, 1);
  if (userIds.length === 0) return inactiveShopFail('OWNER_NOT_FOUND');

  const sent = await deliverTargetNotification(db, { adminId, notice, userIds, sendId });
  if (!sent) return inactiveShopFail('ALREADY_SENT');
  return ok({ pushed: sent.pushCount > 0 });
}

/** 그 샵 원장님에게 알림을 보낸다({ shopId, notice, sendId }). 성공하면 푸시를 켜 둔 기기로도 보냈는지(pushed)를 돌려준다 */
export async function sendInactiveShopNotice(input: unknown): Promise<Result<{ pushed: boolean }>> {
  const auth = await requireAdmin();
  if (!auth.ok) return auth;
  const shopId = readShopId(input);
  if (shopId === null) return inactiveShopFail('SHOP_NOT_FOUND');
  const notice = readNotice(input);
  if (!notice.ok) return inactiveShopFail(notice.code);
  const sendId = readSendId(input);
  if (sendId === null) return inactiveShopFail('SEND_ID_INVALID');
  return noticeShop(getDb(), auth.data.userId, shopId, notice.notice, sendId);
}

/**
 * 체크 칸으로 고른 샵마다 같은 알림을 한 번씩 보낸다({ shopIds: 1~20개, 같은 샵은 한 번, notice, sendId }).
 * 알림 고르기가 틀리면 아무 샵에도 보내지 않는다.
 * 보낸 샵 수(sent), 보내지 못하고 건너뛴 샵 수(failed), 같은 번호로 이미 보내서 다시 보내지 않은 샵 수(already),
 * 보낸 샵 중 푸시를 켜 둔 기기로도 보낸 샵 수(pushed)를 돌려준다.
 * 한 샵에서 실패해도 나머지는 계속 보낸다
 */
export async function sendInactiveShopNotices(
  input: unknown,
): Promise<Result<{ sent: number; failed: number; already: number; pushed: number }>> {
  const auth = await requireAdmin();
  if (!auth.ok) return auth;
  const parsed = shopIdsSchema.safeParse((input as { shopIds?: unknown } | null)?.shopIds);
  if (!parsed.success) return inactiveShopFail('INVALID_SHOPS');
  const notice = readNotice(input);
  if (!notice.ok) return inactiveShopFail(notice.code);
  const sendId = readSendId(input);
  if (sendId === null) return inactiveShopFail('SEND_ID_INVALID');

  const db = getDb();
  const summary = { sent: 0, failed: 0, already: 0, pushed: 0 };
  for (const shopId of new Set(parsed.data)) {
    try {
      const result = await noticeShop(db, auth.data.userId, shopId, notice.notice, sendId);
      if (!result.ok) {
        if (result.error.code === 'ALREADY_SENT') summary.already += 1;
        else summary.failed += 1;
        continue;
      }
      summary.sent += 1;
      if (result.data.pushed) summary.pushed += 1;
    } catch (error) {
      summary.failed += 1;
      console.error(
        '[inactive-shops] 알림 보내기 실패:',
        shopId,
        error instanceof Error ? error.name : 'unknown',
      );
    }
  }
  return ok(summary);
}

/** [연락함] 표시를 남긴다. 메모는 선택이고 운영자 처리 기록에만 남는다 */
export async function markShopContacted(input: unknown): Promise<Result<null>> {
  const auth = await requireAdmin();
  if (!auth.ok) return auth;
  const shopId = readShopId(input);
  if (shopId === null) return inactiveShopFail('SHOP_NOT_FOUND');
  const memo = toContactMemo((input as { memo?: unknown } | null)?.memo);
  if (!memo.ok) return inactiveShopFail('MEMO_TOO_LONG');

  const db = getDb();
  const shop = await readApprovedShopOwner(db, shopId);
  if (shop === null) return inactiveShopFail('SHOP_NOT_FOUND');
  await recordAdminAction(db, {
    adminId: auth.data.userId,
    action: SHOP_CONTACTED_ACTION,
    targetType: SHOP_TARGET_TYPE,
    targetId: shopId,
    memo: memo.memo,
  });
  return ok(null);
}
