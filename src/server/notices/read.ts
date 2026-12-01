// 공지 띠와 공지 본문 화면이 부르는 조회 (A-107, 연결 24). 서버 컴포넌트에서만 부른다. 로그인하지 않은 손님도 부를 수 있다.
// 공지는 대상 계정 종류(전체·고객·원장님)만 맞으면 누구나 보는 글이라 계정마다 권한을 따로 보지 않는다.

import 'server-only';

import { cookies } from 'next/headers';

import { getDb } from '@/db';
import { getRequestNow } from '@/lib/request-time';

import { NOTICE_DISMISSED_COOKIE, parseDismissedNotices } from './dismissed';
import { type NoticeAccount, noticeHref } from './rules';
import { type NoticeDetail, readBannerNotice, readNoticeDetail } from './store';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** 화면 위 공지 띠 한 줄. href는 공지 본문 화면 */
export type NoticeBannerItem = { id: string; title: string; href: string };

/**
 * 그 계정 화면에 지금 보일 공지 띠. 없거나 이 기기에서 닫았으면 null.
 * 쿠키를 읽으므로 화면 틀에서 <Suspense> 안에 둔다(Cache Components)
 */
export async function getBannerNotice(account: NoticeAccount): Promise<NoticeBannerItem | null> {
  const store = await cookies();
  const dismissed = parseDismissedNotices(store.get(NOTICE_DISMISSED_COOKIE)?.value);
  const now = await getRequestNow();
  const notice = await readBannerNotice(getDb(), { account, now, dismissed });
  return notice ? { ...notice, href: noticeHref(account, notice.id) } : null;
}

/** 공지 본문 화면(고객 /notices/[id], 원장님 /owner/notices/[id])이 읽는 공지 하나. 대상이 아니거나 없으면 null(화면은 notFound) */
export async function getNotice(
  noticeId: string,
  account: NoticeAccount,
): Promise<NoticeDetail | null> {
  if (!UUID.test(noticeId)) return null;
  return readNoticeDetail(getDb(), { noticeId, account });
}

export type { NoticeDetail };
