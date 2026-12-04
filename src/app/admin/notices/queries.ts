// 운영자 공지 화면(A-107)의 조회. 공지는 개인정보가 없어서 열람 기록을 남기지 않는다.

import 'server-only';

import { count, desc, eq } from 'drizzle-orm';

import type { getDb } from '@/db';
import { adminProfiles, notices } from '@/db/schema';
import type { NoticeAudience } from '@/db/schema/notifications';

import { ADMIN_PAGE_SIZE, type PageResult, toPage } from '../lookup';

type DbReader = Pick<ReturnType<typeof getDb>, 'select'>;

export type AdminNoticeRow = {
  id: string;
  title: string;
  body: string;
  audience: NoticeAudience;
  createdAt: Date;
  bannerEndsAt: Date;
  /** 쓴 운영자 이름. 운영자 프로필이 없으면 null */
  authorName: string | null;
};

/** 공지를 최신 순으로 한 쪽(20줄)씩 */
export async function selectAdminNotices(
  db: DbReader,
  input: { page: number },
): Promise<PageResult<AdminNoticeRow>> {
  const [{ total }] = await db.select({ total: count() }).from(notices);
  const { page, pageCount, offset } = toPage(total, input.page);
  const rows = await db
    .select({
      id: notices.id,
      title: notices.title,
      body: notices.body,
      audience: notices.audience,
      createdAt: notices.createdAt,
      bannerEndsAt: notices.bannerEndsAt,
      authorName: adminProfiles.name,
    })
    .from(notices)
    .leftJoin(adminProfiles, eq(adminProfiles.userId, notices.createdBy))
    .orderBy(desc(notices.createdAt), desc(notices.id))
    .limit(ADMIN_PAGE_SIZE)
    .offset(offset);
  return {
    rows: rows.map((row) => ({ ...row, audience: row.audience as NoticeAudience })),
    total,
    page,
    pageCount,
  };
}
