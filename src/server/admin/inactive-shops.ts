'use server';

// 활동이 줄어든 샵(A-112, 3단계 3-B). 운영자 화면 /admin/shops/inactive에서 부른다. 운영자만(requireAdmin).
// [알림 보내기]: 그 샵 원장님 한 명에게 "이번 주 빈 시간을 올려 보세요" 정보성 대상 알림을 보낸다(A-109와 같은 길,
//   운영자 처리 기록 notification.target_send). 저절로 보내지 않는다.
// [연락함]: 운영자가 원장님에게 연락한 것을 운영자 처리 기록(shop.contacted, 메모 선택)에 남긴다.

import { z } from 'zod';

import { getDb } from '@/db';
import { ok, type Result } from '@/lib/result';
import { recordAdminAction } from '@/server/admin/action-store';
import { requireAdmin } from '@/server/auth';
import { deliverTargetNotification } from '@/server/target-notify/deliver';
import { selectTargetRecipients } from '@/server/target-notify/store';

import { inactiveShopFail } from './inactive-shops-errors';
import {
  inactiveShopNoticeInput,
  SHOP_CONTACTED_ACTION,
  SHOP_TARGET_TYPE,
  toContactMemo,
} from './inactive-shops-rules';
import { readApprovedShopOwner } from './inactive-shops-store';

const idSchema = z.uuid();

function readShopId(input: unknown): string | null {
  const parsed = idSchema.safeParse((input as { shopId?: unknown } | null)?.shopId);
  return parsed.success ? parsed.data : null;
}

/** 그 샵 원장님에게 알림을 보낸다. 성공하면 푸시를 켜 둔 기기로도 보냈는지(pushed)를 돌려준다 */
export async function sendInactiveShopNotice(input: unknown): Promise<Result<{ pushed: boolean }>> {
  const auth = await requireAdmin();
  if (!auth.ok) return auth;
  const shopId = readShopId(input);
  if (shopId === null) return inactiveShopFail('SHOP_NOT_FOUND');

  const db = getDb();
  const shop = await readApprovedShopOwner(db, shopId);
  if (shop === null) return inactiveShopFail('SHOP_NOT_FOUND');
  const notice = inactiveShopNoticeInput(shop.ownerId);
  // 특정 원장님 한 명(탈퇴했으면 없다)
  const userIds = await selectTargetRecipients(db, notice, 1);
  if (userIds.length === 0) return inactiveShopFail('OWNER_NOT_FOUND');

  const sent = await deliverTargetNotification(db, {
    adminId: auth.data.userId,
    notice,
    userIds,
  });
  return ok({ pushed: sent.pushCount > 0 });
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
