'use server';

// 운영자가 샵에 연결된 계정을 끊는 서버 함수 (S-415, MEMBER-19). 운영자 샵 상세의 '연결된 계정'(강규민)에서 부른다.
// 신고·분쟁 때만 쓰고 사유가 필수다. 처리 기록은 같은 트랜잭션에서 남긴다(end-store.ts).
// 끊으면 그 사람과 원장님에게 알림이 간다. 운영자가 적은 사유는 두 사람에게 보이지 않는다

import { getDb } from '@/db';
import { getRequestNow } from '@/lib/request-time';
import { fail, type Result } from '@/lib/result';
import { isUuid } from '@/lib/uuid';
import { toAdminReason } from '@/server/admin/reason';
import { requireAdmin } from '@/server/auth';
import { notifyMemberDisconnected } from '@/server/notifications/alerts';

import { disconnectMemberInDb } from './end-store';
import { MEMBER_ERRORS } from './errors';

/**
 * 디자이너·매니저의 샵 연결을 끊는다(운영자만). 다음 요청부터 그 계정은 이 샵을 쓸 수 없고, 디자이너와 매물은 그대로다.
 * 원장님·끝난 연결·다른 샵이면 MEMBER_NOT_FOUND, 사유가 비면 REASON_REQUIRED, 너무 길면 REASON_TOO_LONG
 */
export async function disconnectMember(input: {
  shopId: string;
  memberId: string;
  reason: string;
}): Promise<Result<null>> {
  const auth = await requireAdmin();
  if (!auth.ok) return auth;
  const { shopId, memberId } = input ?? {};
  if (!isUuid(shopId) || !isUuid(memberId)) {
    return fail('MEMBER_NOT_FOUND', MEMBER_ERRORS.MEMBER_NOT_FOUND);
  }
  const reason = toAdminReason(input.reason);
  if (!reason.ok) return fail(reason.problem, MEMBER_ERRORS[reason.problem]);
  const now = await getRequestNow();
  const db = getDb();
  const ended = await db.transaction((tx) =>
    disconnectMemberInDb(tx, {
      shopId,
      memberId,
      adminId: auth.data.userId,
      reason: reason.reason,
      now,
    }),
  );
  if (ended.ok) notifyMemberDisconnected(db, memberId);
  return ended;
}
