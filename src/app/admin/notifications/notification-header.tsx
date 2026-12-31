import { Suspense } from 'react';

import { getDb } from '@/db';
import { getRequestNow } from '@/lib/request-time';
import { ensureAdminPage } from '@/server/auth';
import { countNotificationIssues } from '@/server/admin/notification-issues-store';

import { SectionTabs } from '../section-tabs';
import { type NotificationSection, notificationSections, NOTIFICATIONS_TITLE } from './format';

/**
 * '알림' 메뉴의 두 화면(보내기·목록)이 같이 쓰는 머리(#1075 ⑥): 제목, 탭, 그 탭의 설명(children).
 * 목록 탭의 수는 보내지 못한 알림 수(최근 90일)다. 예전에는 화면 위 알림 종에 있었다(NOTI-08)
 */
export function NotificationHeader({
  section,
  children,
}: {
  section: NotificationSection;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-3">
      <h1 className="text-xl font-bold">{NOTIFICATIONS_TITLE}</h1>
      <Suspense fallback={<Tabs section={section} failedCount={null} />}>
        <CountedTabs section={section} />
      </Suspense>
      <p className="text-sm text-muted-foreground">{children}</p>
    </div>
  );
}

async function CountedTabs({ section }: { section: NotificationSection }) {
  await ensureAdminPage();
  const { failed } = await countNotificationIssues(getDb(), await getRequestNow());
  return <Tabs section={section} failedCount={failed} />;
}

function Tabs({
  section,
  failedCount,
}: {
  section: NotificationSection;
  failedCount: number | null;
}) {
  return (
    <SectionTabs
      label={NOTIFICATIONS_TITLE}
      active={section}
      tabs={notificationSections(failedCount)}
    />
  );
}
