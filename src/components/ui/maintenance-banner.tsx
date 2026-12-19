import { Construction } from 'lucide-react';

import { cn } from '@/lib/utils';
import type { MaintenanceBannerText } from '@/server/maintenance';

import { type NoticeBannerBleed, NoticeStrip } from './notice-strip';

// 화면 위 점검 배너 (A-117, 공통 UI). NoticeBannerSlot이 공지 띠 대신 그린다.
// 예약·취소를 하려는 손님이 꼭 알아야 하는 안내라 [닫기]가 없다. 점검이 끝나면 사라진다.
// 취소 안내(detail)까지 한 줄에 들어가지 않는 폰에서는 띠 높이(h-11) 안에서 작은 글자 두 줄로 보여 준다
export function MaintenanceBanner({
  title,
  detail,
  bleed,
}: MaintenanceBannerText & { bleed?: NoticeBannerBleed }) {
  return (
    <NoticeStrip label="서비스 점검 안내" bleed={bleed}>
      <Construction aria-hidden className="size-4 shrink-0" />
      <p
        className={cn(
          'min-w-0 flex-1',
          detail && 'flex flex-col text-xs md:block md:truncate md:text-sm',
          !detail && 'truncate',
        )}
      >
        <span className="truncate font-semibold">{title}</span>
        {detail ? (
          <span className="truncate">
            <span className="hidden md:inline"> · </span>
            {detail}
          </span>
        ) : null}
      </p>
    </NoticeStrip>
  );
}
