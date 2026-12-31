// 운영자 알림 목록과 알림 상세 화면(#373 ⑤, #1240)의 조회. 다시 보내기는 '@/server/admin/notification-resend'가 한다.
// 목록은 알림함 기간(최근 NOTIFICATION_INBOX_DAYS일) 안의 보내지 못함·기기 없음 알림만 본다. 받는 사람은 이름과 샵만 읽는다(연락처는 읽지 않는다).
// '알림' 메뉴 탭의 수(거르지 않은 모두)는 '@/server/admin/notification-issues-store'가 센다

import 'server-only';

import { and, count, eq, isNull, like, ne, not, or, type SQL, sql } from 'drizzle-orm';

import type { getDb } from '@/db';
import {
  customers,
  notifications,
  owners,
  pushSubscriptions,
  shopMembers,
  shops,
} from '@/db/schema';
import { issuesIn } from '@/server/admin/notification-issues-store';
import { readNotificationPayload } from '@/server/notifications/inbox-store';
import { QUEUED_PREFIX, SENDING_PREFIX } from '@/server/notifications/push-sending';
import { notSendingNow } from '@/server/notifications/push-sending-store';

import { isWithin, sortedBy } from '../filter-condition';
import type { InquirySenderRef } from '../inquiries/format';
import { toSender } from '../inquiries/queries';
import type { DateRange } from '../list-filter';
import type { ListSort } from '../list-sort';
import { ADMIN_PAGE_SIZE, type PageResult, toPage } from '../lookup';
import { searchCondition, textMatches } from '../search-condition';
import type { IssueReason, NotificationIssueTab } from './format';
import { ISSUE_SORT_RULE, type IssueSortColumn, type RecipientKind } from './list-params';

type DbReader = Pick<ReturnType<typeof getDb>, 'select'>;

export type NotificationIssueRow = {
  notificationId: string;
  createdAt: Date;
  /** 받는 계정. 계정을 찾지 못하면 null */
  recipient: InquirySenderRef | null;
  title: string;
  body: string;
  /** 보내지 못함이면 기기마다 결과(쉼표로) */
  error: string | null;
  /** 알림함에서 읽은 시각. 읽었으면 다시 보낼 필요가 적다 */
  readAt: Date | null;
  /** 지금 그 계정의 푸시 알림 기기 수. 0이면 다시 보낼 수 없다 */
  devices: number;
};

/** 알림 하나(상세 화면). 목록에 없는 알림(다시 보내서 간 것, 지금 보내는 중)도 볼 수 있다 */
export type NotificationDetail = NotificationIssueRow & {
  status: string;
  /** 지금 보내는 중이거나 차례를 기다리는 중. 목록은 이 알림을 뺀다 */
  inProgress: boolean;
};

/** 목록의 검색어와 거르기(#1075). 기간은 알림이 생긴 날(한국 날짜) */
export type IssueSearch = Partial<DateRange> & {
  query?: string;
  recipient?: RecipientKind | null;
  /** 보내지 못한 이유. '기기 없음' 알림에는 이유가 없어서 보지 않는다 */
  reason?: IssueReason | null;
};

/**
 * 알림을 받은 계정 하나. 알림에는 로그인 정보만 있고, 탈퇴한 뒤 다시 가입하면 한 로그인에 계정이 여러 줄이다.
 * 쓰고 있는 계정을, 없으면 마지막에 탈퇴한 계정을 붙인다. 모두 붙이면 같은 알림이 여러 번 나온다
 */
const receivingCustomer = and(
  eq(notifications.accountType, 'customer'),
  sql`${customers.id} = (
    select c.id from ${customers} c where c.user_id = ${notifications.userId}
    order by c.withdrawn_at desc nulls first, c.id limit 1
  )`,
);
const receivingOwner = and(
  eq(notifications.accountType, 'owner'),
  sql`${owners.id} = (
    select o.id from ${owners} o where o.user_id = ${notifications.userId}
    order by o.withdrawn_at desc nulls first, o.id limit 1
  )`,
);

/** 받은 원장님 쪽 계정의 끝나지 않은 샵 연결. 원장님도 매니저·디자이너도 이 표에 있고, 한 계정에 하나다(S-415) */
const receivingMembership = and(eq(shopMembers.ownerId, owners.id), isNull(shopMembers.endedAt));

/** 목록과 상세가 같이 읽는 칸 */
const issueColumns = {
  notificationId: notifications.id,
  createdAt: notifications.createdAt,
  account: {
    customerId: customers.id,
    customerName: customers.name,
    ownerId: owners.id,
    ownerName: owners.name,
    senderShopName: shops.name,
    memberRole: shopMembers.role,
    isManager: shopMembers.isManager,
  },
  payload: notifications.payload,
  error: notifications.error,
  readAt: notifications.readAt,
  devices: sql<number>`(
    select count(*)::int from ${pushSubscriptions} p
    where p.user_id = ${notifications.userId} and p.account_type = ${notifications.accountType}
  )`,
};

/** 읽은 줄에서 받는 사람과 제목·내용을 꺼낸다 */
function toIssue<Row extends { account: Parameters<typeof toSender>[0]; payload: unknown }>({
  account,
  payload,
  ...row
}: Row) {
  const { title, body } = readNotificationPayload(payload);
  const recipient = account.customerId || account.ownerId ? toSender(account) : null;
  return { ...row, recipient, title, body };
}

/** 이유 → 조건. 기기가 여러 대면 결과가 쉼표로 이어져 있어서 하나라도 같으면 맞는 것이다 */
function hasReason(reason: IssueReason): SQL {
  if (reason === 'stopped') return like(notifications.error, `${SENDING_PREFIX}%`);
  if (reason === 'queued') return like(notifications.error, `${QUEUED_PREFIX}%`);
  return sql`${reason} = any(string_to_array(${notifications.error}, ','))`;
}

/** 검색어와 거르기에 모두 맞는 알림. 목록과 탭의 수가 이 조건을 같이 써서 수가 어긋나지 않는다 */
function matchesIssue(now: Date, search: IssueSearch): SQL | undefined {
  return and(
    issuesIn(now),
    isWithin(notifications.createdAt, search),
    search.recipient ? eq(notifications.accountType, search.recipient) : undefined,
    search.reason ? or(ne(notifications.status, 'failed'), hasReason(search.reason)) : undefined,
    searchCondition(search.query ?? '', {
      word: (term) => textMatches(term, customers.name, owners.name, shops.name),
    }),
  );
}

/** 검색어와 거르기에 맞는 알림 수를 종류마다 */
export async function countMatchingIssues(
  db: DbReader,
  now: Date,
  search: IssueSearch,
): Promise<Record<NotificationIssueTab, number>> {
  const rows = await db
    .select({ status: notifications.status, total: count() })
    .from(notifications)
    .leftJoin(customers, receivingCustomer)
    .leftJoin(owners, receivingOwner)
    .leftJoin(shopMembers, receivingMembership)
    .leftJoin(shops, eq(shops.id, shopMembers.shopId))
    .where(matchesIssue(now, search))
    .groupBy(notifications.status);
  const totalOf = (tab: NotificationIssueTab) =>
    rows.find(({ status }) => status === tab)?.total ?? 0;
  return { failed: totalOf('failed'), no_device: totalOf('no_device') };
}

/** 한 종류의 알림을 한 쪽(20줄)씩. 정렬을 안 주면 최근 순. total은 같은 조건으로 센 countMatchingIssues */
export async function selectNotificationIssues(
  db: DbReader,
  input: IssueSearch & {
    tab: NotificationIssueTab;
    sort?: ListSort<IssueSortColumn>;
    page: number;
    now: Date;
    total: number;
  },
): Promise<PageResult<NotificationIssueRow>> {
  const { page, pageCount, offset } = toPage(input.total, input.page);
  const { direction } = input.sort ?? ISSUE_SORT_RULE.initial;
  const rows = await db
    .select(issueColumns)
    .from(notifications)
    .leftJoin(customers, receivingCustomer)
    .leftJoin(owners, receivingOwner)
    .leftJoin(shopMembers, receivingMembership)
    .leftJoin(shops, eq(shops.id, shopMembers.shopId))
    .where(and(eq(notifications.status, input.tab), matchesIssue(input.now, input)))
    // 생긴 시각이 같으면 번호로 정해서 쪽을 넘길 때 겹치거나 빠지지 않는다
    .orderBy(sortedBy(notifications.createdAt, direction), sortedBy(notifications.id, direction))
    .limit(ADMIN_PAGE_SIZE)
    .offset(offset);
  return { rows: rows.map(toIssue), total: input.total, page, pageCount };
}

/** 알림 하나. 없거나 알림함 기간이 지나 지웠으면 null */
export async function selectNotificationDetail(
  db: DbReader,
  notificationId: string,
  now: Date,
): Promise<NotificationDetail | null> {
  const [row] = await db
    .select({
      ...issueColumns,
      status: notifications.status,
      inProgress: sql<boolean>`${not(notSendingNow(now))}`,
    })
    .from(notifications)
    .leftJoin(customers, receivingCustomer)
    .leftJoin(owners, receivingOwner)
    .leftJoin(shopMembers, receivingMembership)
    .leftJoin(shops, eq(shops.id, shopMembers.shopId))
    .where(eq(notifications.id, notificationId));
  return row ? toIssue(row) : null;
}
