'use client';

import { useEffect } from 'react';

import { rememberRecentEntry } from './recent-storage';
import type { RecentEntry } from './recent-rules';
import { trackReopenedPage } from './reopened-page';

let reopenedPage: ReturnType<typeof trackReopenedPage> | null = null;

/** 이 문서가 새로 고침·뒤로 가기로 열렸는지는 문서마다 한 번 정해지므로, 처음 볼 때 읽어 두고 같이 쓴다 */
function getReopenedPage() {
  reopenedPage ??= trackReopenedPage(
    performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined,
    () => window.location.pathname,
  );
  return reopenedPage;
}

/**
 * 매물·시간대 상세를 열면 이 기기의 최근 본 매물(C-212)에 남긴다. 그리는 것은 없다.
 * 볼 수 있는 매물(상세가 열린 매물)일 때만 상세 화면이 이 부품을 둔다.
 * 통째로 다시 열린 상세(새로 고침, 뒤로 가기)는 다시 남기지 않는다. 로그아웃해서 지운 기록이 되살아나지 않는다(reopened-page.ts)
 */
export function RecentRecorder({ kind, id }: RecentEntry) {
  useEffect(() => {
    const page = getReopenedPage();
    if (!page.isReopened()) rememberRecentEntry({ kind, id });
    return page.leave;
  }, [kind, id]);
  return null;
}
