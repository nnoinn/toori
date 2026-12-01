'use client';

import { useState } from 'react';
import { Megaphone, X } from 'lucide-react';
import Link from 'next/link';

import {
  addDismissedNotice,
  NOTICE_DISMISSED_COOKIE,
  NOTICE_DISMISSED_COOKIE_MAX_AGE,
} from '@/server/notices/dismissed';

import { Button } from './button';

// 화면 위 공지 띠 (A-107, 공통 UI, 연결 24). 고객·원장님 화면 틀에서 NoticeBannerSlot(서버)이 지금 보일 공지를 읽어 이 부품을 그린다.
// 제목을 누르면 공지 본문 화면으로 가고, [닫기]를 누르면 이 기기 쿠키에 기억해서 그 공지는 다시 보이지 않는다(11/29 nnoinn (가)).
// 서버가 쿠키를 읽어 닫은 공지는 처음부터 그리지 않아서 화면이 깜빡이지 않는다.

/** 이 기기 쿠키에 닫은 공지를 더한다. 서버가 다음 화면부터 이 공지를 그리지 않는다 */
function rememberDismissed(noticeId: string) {
  const current = document.cookie
    .split('; ')
    .find((item) => item.startsWith(`${NOTICE_DISMISSED_COOKIE}=`))
    ?.slice(NOTICE_DISMISSED_COOKIE.length + 1);
  const next = addDismissedNotice(current ? decodeURIComponent(current) : null, noticeId);
  document.cookie = `${NOTICE_DISMISSED_COOKIE}=${encodeURIComponent(next)}; path=/; max-age=${NOTICE_DISMISSED_COOKIE_MAX_AGE}; samesite=lax`;
}

export function NoticeBanner({ notice }: { notice: { id: string; title: string; href: string } }) {
  const [closed, setClosed] = useState(false);
  if (closed) return null;
  return (
    <div
      role="region"
      aria-label="공지"
      data-notice-banner
      className="flex items-center gap-2 border-b bg-secondary px-4 py-2 text-sm text-secondary-foreground"
    >
      <Megaphone aria-hidden className="size-4 shrink-0" />
      <span className="shrink-0 font-semibold">공지</span>
      <Link href={notice.href} className="min-w-0 flex-1 truncate hover:underline">
        {notice.title}
      </Link>
      <Link
        href={notice.href}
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
    </div>
  );
}
