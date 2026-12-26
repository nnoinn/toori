// 알림함(#371) 공통 규칙과 문구. 알림함 목록(notification-inbox.tsx)과 계정 알림 종(account-notification-bell.tsx)이 쓴다.
// 원장님 화면(11/17 정민석)과 고객 알림함(src/app/(customer)/(tabs)/notifications/, 11/20 정찬형)이 같이 쓴다.
// 알림 모양(MyNotification)은 알림함 함수(@/server/notifications/inbox)의 모양 그대로다.

import { ok, type Result } from '@/lib/result';
import { safeNextPath } from '@/lib/safe-next';
import { kstDateKey, startOfKstDay, utcToKst } from '@/lib/time';
import {
  type MyNotification,
  NOTIFICATIONS_PAGE_MAX,
  NOTIFICATIONS_PAGE_SIZE,
} from '@/server/notifications/inbox-types';
import { NOTIFICATION_INBOX_DAYS } from '@/server/policy';

export const NOTIFICATION_INBOX_TEXTS = {
  TITLE: '알림',
  MARK_ALL: '모두 읽음',
  MARKING_ALL: '읽음으로 바꾸는 중…',
  MORE: '더 보기',
  LOADING: '불러오는 중…',
  EMPTY: `최근 ${NOTIFICATION_INBOX_DAYS}일 동안 받은 알림이 없어요`,
  LOAD_FAILED: '알림을 불러오지 못했어요',
  MORE_FAILED: '더 불러오지 못했어요. 다시 눌러 주세요.',
  MARK_ALL_FAILED: '읽음으로 바꾸지 못했어요. 잠시 후 다시 시도해 주세요.',
  RETRY: '다시 시도',
  UNREAD: '안 읽음',
} as const;

/** 알림함 한 쪽(listMyNotifications의 결과) */
export type InboxPage = {
  items: MyNotification[];
  /** 다음 쪽의 기준. 더 없으면 null */
  nextCursor: string | null;
  /** 시각 문구("3분 전")의 기준. 첫 쪽을 불러올 때의 서버 시각 */
  serverNow: string;
};

/**
 * 알림함을 첫 쪽부터 받는다. [더 보기]로 펼쳐 보고 있었으면(shown개) 펼친 쪽만큼 이어 받아 한 목록으로 준다.
 * 알림을 보고 돌아오면 남아 있던 화면이 목록을 새로 받는데(Activity), 첫 쪽만 받으면 펼친 알림이 접히고 보던 자리가 위로 튄다(#1012).
 * 한 쪽이라도 받지 못하면 실패다
 */
export async function loadShownInbox(
  loadPage: (input: { cursor?: string; limit: number }) => Promise<Result<InboxPage>>,
  /** 지금 보이는 알림 수. 받는 동안에도 [더 보기]로 늘 수 있어 쪽마다 다시 묻는다 */
  shown: () => number,
): Promise<Result<InboxPage>> {
  const wanted = () =>
    Math.max(1, Math.ceil(shown() / NOTIFICATIONS_PAGE_SIZE)) * NOTIFICATIONS_PAGE_SIZE;
  const limitFor = (count: number) => Math.min(count, NOTIFICATIONS_PAGE_MAX);

  const first = await loadPage({ limit: limitFor(wanted()) });
  if (!first.ok) return first;
  const page = { ...first.data };
  while (page.nextCursor && page.items.length < wanted()) {
    const limit = limitFor(wanted() - page.items.length);
    const next = await loadPage({ cursor: page.nextCursor, limit });
    if (!next.ok) return next;
    page.items = [...page.items, ...next.data.items];
    page.nextCursor = next.data.nextCursor;
  }
  return ok(page);
}

/**
 * [더 보기]로 받은 쪽(cursor 다음)을 붙인다. 받는 사이 목록을 새로 받아 끝이 달라졌으면 붙이지 않는다.
 * 그대로 붙이면 사이에 있는 알림이 빠진다. 다시 누르면 새 끝에서 이어 받는다
 */
export function appendInboxPage<T extends InboxPage>(inbox: T, cursor: string, page: InboxPage): T {
  if (inbox.nextCursor !== cursor) return inbox;
  return { ...inbox, items: [...inbox.items, ...page.items], nextCursor: page.nextCursor };
}

export type Inbox = InboxPage & {
  /** 안 읽은 수(아직 불러오지 않은 아래쪽 알림 포함). [모두 읽음]을 누를 수 있는지 정한다 */
  unread: number;
};

export type InboxState =
  { kind: 'loading' } | { kind: 'error'; message: string } | { kind: 'ready'; inbox: Inbox };

/**
 * 알림함을 새로 받은 뒤 보여 줄 것. next가 null이면 서버에 닿지 못한 것이라(인터넷이 끊김 등) 보던 알림을 그대로 두고,
 * 보던 것이 없을 때만 실패를 알린다. 서버가 거절했으면(로그아웃, 다른 계정) 보던 알림을 남기지 않는다
 */
export function renewInbox(prev: InboxState, next: InboxState | null): InboxState {
  if (next) return next;
  if (prev.kind === 'ready') return prev;
  return { kind: 'error', message: NOTIFICATION_INBOX_TEXTS.LOAD_FAILED };
}

/** 알림을 누르면 갈 주소. 투리 안 주소가 아니면 null(이동하지 않고 읽음으로만 바꾼다) */
export function notificationHref(url: string): string | null {
  const path = safeNextPath(url, '');
  return path === '' ? null : path;
}

/**
 * 알림이 온 시각 문구. 서버 시각(serverNow) 기준이다.
 * 1분 안: "방금", 1시간 안: "N분 전", 24시간 안: "N시간 전", 그보다 전인데 한국 날짜로 어제면 "어제",
 * 그 밖에는 "11월 2일"(올해) 또는 "2025년 11월 2일"(지난해)
 */
export function notificationTimeText(createdAt: string, serverNow: string): string {
  const created = new Date(createdAt);
  const now = new Date(serverNow);
  const minutes = Math.floor((now.getTime() - created.getTime()) / 60_000);
  if (minutes < 1) return '방금';
  if (minutes < 60) return `${minutes}분 전`;
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)}시간 전`;
  const yesterday = new Date(startOfKstDay(now).getTime() - 1);
  if (kstDateKey(created) === kstDateKey(yesterday)) return '어제';
  const c = utcToKst(created);
  if (c.year === utcToKst(now).year) return `${c.month}월 ${c.day}일`;
  return `${c.year}년 ${c.month}월 ${c.day}일`;
}
