'use server';

// 운영자 대상 지정 알림 (A-109, 3단계 3-B). 운영자 화면 /admin/notify에서 부른다. 운영자만(requireAdmin).
// 받을 사람 수 확인: 조건을 검사하고 받을 사람 수와 지금이 광고성 알림을 보내지 않는 시간인지 돌려준다.
// 보내기: 보내기 직전에 받을 사람을 다시 고르고, 확인한 수와 다르면 보내지 않는다(COUNT_CHANGED).
//   알림함에 넣기 + 운영자 처리 기록(notification.target_send: 대상 조건·종류·받은 수·제목)을 한 트랜잭션으로 하고,
//   푸시는 응답 뒤에 보낸다(deliver.ts). 같은 보내기 번호(sendId)로는 한 번만 보낸다(ALREADY_SENT, 두 번 누름·다시 시도). 광고성은 밤 9시~아침 8시(한국 시간)에 보내지 않는다.

import { z } from 'zod';

import { getDb } from '@/db';
import { getRequestNow } from '@/lib/request-time';
import { requireAdmin } from '@/server/auth';
import { isQuietHour } from '@/server/notifications/digest';
import { TARGET_NOTIFY_RECIPIENTS_MAX } from '@/server/policy/target-notify';

import { targetNotifyFail, type TargetNotifyResult } from './errors';
import { deliverTargetNotification } from './deliver';
import { checkTargetFilter, checkTargetNotifyInput } from './rules';
import { countTargetRecipients, selectTargetRecipients } from './store';

const sendIdSchema = z.uuid();

/**
 * 받을 사람 수를 센다. 고른 계정(accountIds) 중 받을 수 있는 계정이 하나도 없으면 ACCOUNT_NOT_FOUND.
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
  if (filter.accountIds !== null && count === 0) return targetNotifyFail('ACCOUNT_NOT_FOUND');
  const now = await getRequestNow();
  return { ok: true, data: { count, quietHours: filter.kind === 'ad' && isQuietHour(now) } };
}

/**
 * 알림을 보낸다. expectedCount는 운영자가 확인 창에서 본 받을 사람 수다.
 * sendId는 화면이 정한 보내기 번호다(src/app/admin/notify/send-ticket.ts). 같은 번호로 다시 부르면 보내지 않고 ALREADY_SENT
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
  const sendId = sendIdSchema.safeParse((input as { sendId?: unknown } | null)?.sendId);
  if (!sendId.success) return targetNotifyFail('SEND_ID_INVALID');
  const expectedCount = (input as { expectedCount?: unknown } | null)?.expectedCount;
  const now = await getRequestNow();
  if (notice.kind === 'ad' && isQuietHour(now)) return targetNotifyFail('QUIET_HOURS');

  const db = getDb();
  const userIds = await selectTargetRecipients(db, notice, TARGET_NOTIFY_RECIPIENTS_MAX + 1);
  if (userIds.length === 0) {
    return targetNotifyFail(notice.accountIds !== null ? 'ACCOUNT_NOT_FOUND' : 'NO_RECIPIENTS');
  }
  if (userIds.length > TARGET_NOTIFY_RECIPIENTS_MAX) return targetNotifyFail('TOO_MANY_RECIPIENTS');
  if (expectedCount !== userIds.length) return targetNotifyFail('COUNT_CHANGED');

  const sent = await deliverTargetNotification(db, {
    adminId: auth.data.userId,
    notice,
    userIds,
    sendId: sendId.data,
  });
  if (!sent) return targetNotifyFail('ALREADY_SENT');
  return { ok: true, data: sent };
}
