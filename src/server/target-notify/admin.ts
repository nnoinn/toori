'use server';

// 운영자 대상 지정 알림 (A-109, 3단계 3-B). 운영자 화면 /admin/notify에서 부른다. 운영자만(requireAdmin).
// 받을 사람 수 확인: 조건을 검사하고 받을 사람 수와 지금이 광고성 알림을 보내지 않는 시간인지 돌려준다.
// 보내기: 보내기 직전에 받을 사람을 다시 고르고, 확인한 수와 다르면 보내지 않는다(COUNT_CHANGED).
//   알림함에 넣기 + 운영자 처리 기록(notification.target_send: 대상 조건·종류·받은 수·제목)을 한 트랜잭션으로 하고,
//   푸시는 응답 뒤에 보낸다(send.ts). 광고성은 밤 9시~아침 8시(한국 시간)에 보내지 않는다.

import { after } from 'next/server';

import { getDb } from '@/db';
import { getRequestNow } from '@/lib/request-time';
import { recordAdminAction } from '@/server/admin/action-store';
import { requireAdmin } from '@/server/auth';
import { isQuietHour } from '@/server/notifications/digest';
import { TARGET_NOTIFY_RECIPIENTS_MAX } from '@/server/policy/target-notify';

import { targetNotifyFail, type TargetNotifyResult } from './errors';
import {
  checkTargetFilter,
  checkTargetNotifyInput,
  TARGET_NOTIFY_ACTION,
  TARGET_NOTIFY_TARGET_TYPE,
  targetNotifyMemo,
  targetNotifyMessage,
} from './rules';
import { pushTargetNotifications } from './send';
import { countTargetRecipients, insertTargetNotifications, selectTargetRecipients } from './store';

/**
 * 받을 사람 수를 센다. 특정 계정이 없거나 탈퇴했으면 ACCOUNT_NOT_FOUND.
 * quietHours는 광고성 알림이고 지금이 밤 9시~아침 8시인지다(화면이 [보내기]를 막는다)
 */
export async function previewTargetNotification(
  input: unknown,
): Promise<TargetNotifyResult<{ count: number; quietHours: boolean }>> {
  const auth = await requireAdmin();
  if (!auth.ok) return auth;
  const checked = checkTargetFilter(input);
  if (!checked.ok) return targetNotifyFail(checked.code);
  const filter = checked.data;
  const count = await countTargetRecipients(getDb(), filter);
  if (filter.accountId !== null && count === 0) return targetNotifyFail('ACCOUNT_NOT_FOUND');
  const now = await getRequestNow();
  return { ok: true, data: { count, quietHours: filter.kind === 'ad' && isQuietHour(now) } };
}

/**
 * 알림을 보낸다. expectedCount는 운영자가 확인 창에서 본 받을 사람 수다.
 * 성공하면 보낸 번호(sendId)와 알림함에 넣은 수, 그중 푸시를 켜 둔 사람 수를 돌려준다
 */
export async function sendTargetNotification(
  input: unknown,
): Promise<TargetNotifyResult<{ sendId: string; count: number; pushCount: number }>> {
  const auth = await requireAdmin();
  if (!auth.ok) return auth;
  const checked = checkTargetNotifyInput(input);
  if (!checked.ok) return targetNotifyFail(checked.code);
  const notice = checked.data;
  const expectedCount = (input as { expectedCount?: unknown } | null)?.expectedCount;
  const now = await getRequestNow();
  if (notice.kind === 'ad' && isQuietHour(now)) return targetNotifyFail('QUIET_HOURS');

  const db = getDb();
  const userIds = await selectTargetRecipients(db, notice, TARGET_NOTIFY_RECIPIENTS_MAX + 1);
  if (userIds.length === 0) {
    return targetNotifyFail(notice.accountId !== null ? 'ACCOUNT_NOT_FOUND' : 'NO_RECIPIENTS');
  }
  if (userIds.length > TARGET_NOTIFY_RECIPIENTS_MAX) return targetNotifyFail('TOO_MANY_RECIPIENTS');
  if (expectedCount !== userIds.length) return targetNotifyFail('COUNT_CHANGED');

  const sendId = crypto.randomUUID();
  const message = targetNotifyMessage(notice);
  const rows = await db.transaction(async (tx) => {
    const inserted = await insertTargetNotifications(tx, {
      sendId,
      audience: notice.audience,
      userIds,
      message,
    });
    await recordAdminAction(tx, {
      adminId: auth.data.userId,
      action: TARGET_NOTIFY_ACTION,
      // 특정 계정이면 그 계정(고객·원장님 상세로 간다), 여러 사람이면 이 보내기
      targetType: notice.accountId !== null ? notice.audience : TARGET_NOTIFY_TARGET_TYPE,
      targetId: notice.accountId ?? sendId,
      memo: targetNotifyMemo(notice, inserted.length),
    });
    return inserted;
  });

  const pushCount = rows.filter((row) => row.status === 'sent').length;
  if (pushCount > 0) {
    after(async () => {
      try {
        await pushTargetNotifications(getDb(), { audience: notice.audience, rows, message });
      } catch (error) {
        console.error(
          '[target-notify] 푸시 실패:',
          error instanceof Error ? error.name : 'unknown',
        );
      }
    });
  }
  return { ok: true, data: { sendId, count: rows.length, pushCount } };
}
