import { Construction } from 'lucide-react';

import type { MaintenanceBannerView } from '@/server/maintenance';

import { MaintenanceRefresh } from './maintenance-refresh';
import { type NoticeBannerBleed, NoticeStrip } from './notice-strip';

// 화면 위 점검 배너 (A-117, 공통 UI). NoticeBannerSlot이 공지 띠 대신 그린다.
// 예약·결제를 하려는 손님이 꼭 알아야 하는 안내라 [닫기]가 없다. 점검이 끝나면 사라진다.
// 화면을 열어 둔 채 점검이 시작하거나 끝나도 스스로 새로 읽어서 배너와 막힌 버튼이 바뀐다(MaintenanceRefresh, #1053)
export function MaintenanceBanner({
  banner,
  bleed,
}: {
  banner: MaintenanceBannerView;
  bleed?: NoticeBannerBleed;
}) {
  const { text, serverNow, refreshAt } = banner;
  return (
    <NoticeStrip label="서비스 점검 안내" bleed={bleed}>
      <Construction aria-hidden className="size-4 shrink-0" />
      <p className="min-w-0 flex-1 truncate font-semibold">{text}</p>
      {refreshAt && <MaintenanceRefresh serverNow={serverNow} refreshAt={refreshAt} />}
    </NoticeStrip>
  );
}
