import { Construction } from 'lucide-react';

import { type NoticeBannerBleed, NoticeStrip } from './notice-strip';

// 화면 위 점검 배너 (A-117, 공통 UI). NoticeBannerSlot이 공지 띠 대신 그린다.
// 예약·결제를 하려는 손님이 꼭 알아야 하는 안내라 [닫기]가 없다. 점검이 끝나면 사라진다
export function MaintenanceBanner({ text, bleed }: { text: string; bleed?: NoticeBannerBleed }) {
  return (
    <NoticeStrip label="서비스 점검 안내" bleed={bleed}>
      <Construction aria-hidden className="size-4 shrink-0" />
      <p className="min-w-0 flex-1 truncate font-semibold">{text}</p>
    </NoticeStrip>
  );
}
