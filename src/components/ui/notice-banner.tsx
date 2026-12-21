'use client';

import { useState } from 'react';
import { Megaphone, X } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';

import {
  addDismissedNotice,
  NOTICE_DISMISSED_COOKIE,
  NOTICE_DISMISSED_COOKIE_MAX_AGE,
} from '@/server/notices/dismissed';

import { Button } from './button';
import { type NoticeBannerBleed, NoticeStrip } from './notice-strip';

// 화면 위 공지 띠 (A-107, 공통 UI, 연결 24). 고객·원장님 화면 틀에서 NoticeBannerSlot(서버)이 지금 보일 공지를 읽어 이 부품을 그린다.
// 제목을 누르면 공지 본문 화면으로 가고, [닫기]를 누르면 이 기기 쿠키에 기억해서 그 공지는 다시 보이지 않는다(11/29 nnoinn (가)).
// 서버가 쿠키를 읽어 닫은 공지는 처음부터 그리지 않아서 화면이 깜빡이지 않는다.
// PC에만 보이는 [자세히 보기]도 제목과 같은 곳으로 간다. 키보드·화면 읽기 프로그램이 같은 곳에 두 번 멈추지 않게
// [자세히 보기]는 마우스로만 누르게 두고(tabIndex -1, aria-hidden) 제목 링크 하나로 간다.
// 그 공지의 본문 화면에서는 띠를 숨긴다(같은 제목이 위아래로 두 번 보이지 않게, #683).
// 띠의 틀(높이·바탕색)은 점검 배너와 같이 쓴다(notice-strip.tsx)

/** 이 기기 쿠키에 닫은 공지를 더한다. 서버가 다음 화면부터 이 공지를 그리지 않는다 */
function rememberDismissed(noticeId: string) {
  const current = document.cookie
    .split('; ')
    .find((item) => item.startsWith(`${NOTICE_DISMISSED_COOKIE}=`))
    ?.slice(NOTICE_DISMISSED_COOKIE.length + 1);
  const next = addDismissedNotice(current ? decodeURIComponent(current) : null, noticeId);
  document.cookie = `${NOTICE_DISMISSED_COOKIE}=${encodeURIComponent(next)}; path=/; max-age=${NOTICE_DISMISSED_COOKIE_MAX_AGE}; samesite=lax`;
}

export function NoticeBanner({
  notice,
  bleed,
}: {
  notice: { id: string; title: string; href: string };
  bleed?: NoticeBannerBleed;
}) {
  const [closed, setClosed] = useState(false);
  const pathname = usePathname();
  if (closed || pathname === notice.href) return null;
  return (
    <NoticeStrip label="공지" bleed={bleed}>
      <Megaphone aria-hidden className="size-4 shrink-0" />
      <span className="shrink-0 font-semibold">공지</span>
      <Link href={notice.href} className="min-w-0 flex-1 truncate hover:underline">
        {notice.title}
      </Link>
      <Link
        href={notice.href}
        tabIndex={-1}
        aria-hidden
        className="hidden shrink-0 text-xs text-muted-foreground hover:underline md:inline"
      >
        자세히 보기
      </Link>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label="공지 닫기"
        onClick={() => {
          rememberDismissed(notice.id);
          setClosed(true);
        }}
      >
        <X />
      </Button>
    </NoticeStrip>
  );
}
