// 공지(A-107) 저장·조회. 서버에서만 부른다. 쓰기·내리기는 운영자 함수(admin.ts)가 트랜잭션 안에서 부른다.

import 'server-only';

import { and, desc, eq, gt, inArray, sql } from 'drizzle-orm';

import type { getDb } from '@/db';
import { customers, notices, owners } from '@/db/schema';
import type { NoticeAudience } from '@/db/schema/notifications';

import {
  NOTICE_EVENT,
  type NoticeAccount,
  type NoticeInput,
  noticeAudiencesFor,
  noticeBannerEndsAt,
  noticeHref,
  noticeInboxTitle,
  noticePreview,
} from './rules';

type Db = ReturnType<typeof getDb>;
type DbReader = Pick<Db, 'select'>;
type DbWriter = Pick<Db, 'insert' | 'update' | 'select' | 'execute'>;

/**
 * 공지를 화면이 정한 번호(noticeId)로 저장하고, 지금 있는 대상 계정(탈퇴하지 않은 고객·원장님)마다 알림함에 "[공지] 제목"을 한 줄씩 넣는다.
 * 푸시는 보내지 않는다(inbox_only). 대상 계정이 많아도 한 문장(insert … select)으로 넣는다.
 * 넣은 알림 수를 돌려준다. 공지를 쓴 뒤 가입한 계정은 띠로만 본다.
 * 그 번호로 이미 올린 공지가 있으면(두 번 누름, 연결이 끊긴 뒤 다시 누름) 아무것도 넣지 않고 null을 돌려준다
 */
export async function insertNoticeWithInbox(
  db: DbWriter,
  input: NoticeInput & { noticeId: string; createdBy: string; now: Date },
): Promise<{ noticeId: string; inboxCount: number } | null> {
  const [notice] = await db
    .insert(notices)
    .values({
      id: input.noticeId,
      title: input.title,
      body: input.body,
      audience: input.audience,
      bannerEndsAt: noticeBannerEndsAt(input.now, input.bannerDays),
      createdBy: input.createdBy,
    })
    .onConflictDoNothing({ target: notices.id })
    .returning({ id: notices.id });
  if (!notice) return null;

  const wantCustomers = input.audience !== 'owner';
  const wantOwners = input.audience !== 'customer';
  // dedupe_key는 rules.ts noticeDedupeKey와 같은 모양이다: notice.posted:공지:계정 종류:로그인
  const keyPrefix = `${NOTICE_EVENT}:${notice.id}:`;
  const [inserted] = await db.execute<{ count: number }>(sql`
    with inserted as (
      insert into notifications (user_id, account_type, event, channel, dedupe_key, payload, status)
      select
        target.user_id,
        target.account_type,
        ${NOTICE_EVENT},
        'web_push',
        ${keyPrefix} || target.account_type || ':' || target.user_id,
        jsonb_build_object(
          'title', ${noticeInboxTitle(input.title)}::text,
          'body', ${noticePreview(input.body)}::text,
          'url', case when target.account_type = 'owner'
            then ${noticeHref('owner', notice.id)}::text
            else ${noticeHref('customer', notice.id)}::text end
        ),
        'inbox_only'
      from (
        select ${customers.userId} as user_id, 'customer'::text as account_type
        from ${customers}
        where ${customers.withdrawnAt} is null and ${wantCustomers}::boolean
        union all
        select ${owners.userId} as user_id, 'owner'::text as account_type
        from ${owners}
        where ${owners.withdrawnAt} is null and ${wantOwners}::boolean
      ) as target
      on conflict (dedupe_key, user_id, account_type) do nothing
      returning 1
    )
    select count(*)::int as count from inserted
  `);
  return { noticeId: notice.id, inboxCount: Number(inserted?.count ?? 0) };
}

/**
 * 띠를 지금 내린다(banner_ends_at을 지금으로). 이미 끝났으면 바꾸지 않는다.
 * 'ended': 내림, 'already_ended': 이미 끝남(다른 운영자가 먼저 내렸거나 기간이 지남), 'not_found': 없는 공지
 */
export async function endNoticeBanner(
  db: DbWriter,
  input: { noticeId: string; now: Date },
): Promise<'ended' | 'already_ended' | 'not_found'> {
  const ended = await db
    .update(notices)
    .set({ bannerEndsAt: input.now, updatedAt: input.now })
    .where(and(eq(notices.id, input.noticeId), gt(notices.bannerEndsAt, input.now)))
    .returning({ id: notices.id });
  if (ended.length > 0) return 'ended';
  const [found] = await db
    .select({ id: notices.id })
    .from(notices)
    .where(eq(notices.id, input.noticeId));
  return found ? 'already_ended' : 'not_found';
}

/** 공지 띠 한 줄 */
export type BannerNotice = { id: string; title: string };

/**
 * 그 계정 화면에 지금 보일 띠. 대상이 맞고 끝나지 않은 공지 중 가장 최근 하나다.
 * 그 공지를 이 기기에서 닫았으면(dismissed) 띠를 보이지 않는다. 겹치는 예전 공지를 대신 띄우지 않는다(11/30)
 */
export async function readBannerNotice(
  db: DbReader,
  input: { account: NoticeAccount; now: Date; dismissed: readonly string[] },
): Promise<BannerNotice | null> {
  const [latest] = await db
    .select({ id: notices.id, title: notices.title })
    .from(notices)
    .where(
      and(
        inArray(notices.audience, noticeAudiencesFor(input.account)),
        gt(notices.bannerEndsAt, input.now),
      ),
    )
    .orderBy(desc(notices.createdAt), desc(notices.id))
    .limit(1);
  if (!latest || input.dismissed.includes(latest.id)) return null;
  return latest;
}

/** 공지 본문 화면 한 건 */
export type NoticeDetail = {
  id: string;
  title: string;
  body: string;
  audience: NoticeAudience;
  createdAt: Date;
};

/** 그 계정 종류가 볼 수 있는 공지 하나(띠가 끝난 공지도 알림함에서 연다). 대상이 아니거나 없으면 null */
export async function readNoticeDetail(
  db: DbReader,
  input: { noticeId: string; account: NoticeAccount },
): Promise<NoticeDetail | null> {
  const [row] = await db
    .select({
      id: notices.id,
      title: notices.title,
      body: notices.body,
      audience: notices.audience,
      createdAt: notices.createdAt,
    })
    .from(notices)
    .where(
      and(
        eq(notices.id, input.noticeId),
        inArray(notices.audience, noticeAudiencesFor(input.account)),
      ),
    );
  return row ? { ...row, audience: row.audience as NoticeAudience } : null;
}
