'use server';

// 운영자 공지 쓰기·띠 내리기 (A-107, 3단계 3-A). 운영자 화면 /admin/notices에서 부른다. 운영자만(requireAdmin).
// 쓰기: 공지 저장 + 대상 계정마다 알림함 "[공지] 제목"(푸시 없음) + 운영자 처리 기록(notice.create)을 한 트랜잭션으로.
// 내리기: 띠 끝나는 때를 지금으로 + 운영자 처리 기록(notice.end). 제목·본문은 쓴 뒤 고치지 않는다(틀렸으면 내리고 새로 쓴다).

import { z } from 'zod';

import { getDb } from '@/db';
import { getRequestNow } from '@/lib/request-time';
import { recordAdminAction } from '@/server/admin/action-store';
import { requireAdmin } from '@/server/auth';

import { noticeFail, type NoticeResult } from './errors';
import { checkNoticeInput } from './rules';
import { endNoticeBanner, insertNoticeWithInbox } from './store';

const idSchema = z.uuid();

/** 처리 기록 memo에 쓰는 대상 이름 */
const AUDIENCE_MEMO = { all: '전체', customer: '고객만', owner: '원장님만' } as const;

/**
 * 공지를 쓴다. 입력이 틀리면 그 실패 코드(TITLE_REQUIRED 등)를 돌려주고 아무것도 저장하지 않는다.
 * noticeId는 화면이 정한 공지 번호다(src/app/admin/notify/send-ticket.ts). 같은 번호로 다시 부르면(연결이 끊긴 뒤 다시 누름)
 * 공지도 알림도 더 넣지 않고 ALREADY_POSTED.
 * 성공하면 공지 번호와 알림함에 넣은 계정 수를 돌려준다
 */
export async function createNotice(input: {
  noticeId: string;
  title: string;
  body: string;
  audience: string;
  bannerDays: number;
}): Promise<NoticeResult<{ noticeId: string; inboxCount: number }>> {
  const auth = await requireAdmin();
  if (!auth.ok) return auth;
  const checked = checkNoticeInput(input);
  if (!checked.ok) return noticeFail(checked.code);
  const noticeId = idSchema.safeParse(input.noticeId);
  if (!noticeId.success) return noticeFail('NOTICE_ID_INVALID');
  const notice = checked.data;
  const now = await getRequestNow();

  const result = await getDb().transaction(async (tx) => {
    const saved = await insertNoticeWithInbox(tx, {
      ...notice,
      noticeId: noticeId.data,
      createdBy: auth.data.userId,
      now,
    });
    if (!saved) return null;
    await recordAdminAction(tx, {
      adminId: auth.data.userId,
      action: 'notice.create',
      targetType: 'notice',
      targetId: saved.noticeId,
      memo: `${AUDIENCE_MEMO[notice.audience]}, 띠 ${notice.bannerDays}일, 알림함 ${saved.inboxCount.toLocaleString('ko-KR')}명`,
    });
    return saved;
  });
  return result ? { ok: true, data: result } : noticeFail('ALREADY_POSTED');
}

/** 띠를 지금 내린다. 없는 공지면 NOTICE_NOT_FOUND, 이미 끝났으면 ALREADY_ENDED(처리 기록을 남기지 않는다) */
export async function endNotice(input: {
  noticeId: string;
}): Promise<NoticeResult<{ noticeId: string }>> {
  const auth = await requireAdmin();
  if (!auth.ok) return auth;
  if (!idSchema.safeParse(input?.noticeId).success) return noticeFail('NOTICE_NOT_FOUND');
  const now = await getRequestNow();

  const outcome = await getDb().transaction(async (tx) => {
    const ended = await endNoticeBanner(tx, { noticeId: input.noticeId, now });
    if (ended === 'ended') {
      await recordAdminAction(tx, {
        adminId: auth.data.userId,
        action: 'notice.end',
        targetType: 'notice',
        targetId: input.noticeId,
        memo: null,
      });
    }
    return ended;
  });
  if (outcome === 'not_found') return noticeFail('NOTICE_NOT_FOUND');
  if (outcome === 'already_ended') return noticeFail('ALREADY_ENDED');
  return { ok: true, data: { noticeId: input.noticeId } };
}
