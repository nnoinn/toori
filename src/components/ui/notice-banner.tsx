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

// 화면 위 공지 띠 (A-107, 공통 UI, 연결 24). 고객·원장님 화면 틀에서 NoticeBannerSlot(서버)이 지금 보일 공지를 읽어 이 부품을 그린다.
// 제목을 누르면 공지 본문 화면으로 가고, [닫기]를 누르면 이 기기 쿠키에 기억해서 그 공지는 다시 보이지 않는다(11/29 nnoinn (가)).
// 서버가 쿠키를 읽어 닫은 공지는 처음부터 그리지 않아서 화면이 깜빡이지 않는다.
// PC에만 보이는 [자세히 보기]도 제목과 같은 곳으로 간다. 키보드·화면 읽기 프로그램이 같은 곳에 두 번 멈추지 않게
// [자세히 보기]는 마우스로만 누르게 두고(tabIndex -1, aria-hidden) 제목 링크 하나로 간다.
// 그 공지의 본문 화면에서는 띠를 숨긴다(같은 제목이 위아래로 두 번 보이지 않게, #683).
// 높이는 한 줄 h-11(2.75rem)로 고정한다. 고객 화면 틀((customer)/(tabs)/layout.tsx)이 띠가 있는 동안 이 높이를 --notice-h에 넣어
// 화면 높이를 직접 정하는 홈이 그만큼 뺀다. 높이를 바꾸면 그 값도 같이 바꾼다

/** 이 기기 쿠키에 닫은 공지를 더한다. 서버가 다음 화면부터 이 공지를 그리지 않는다 */
function rememberDismissed(noticeId: string) {
  const current = document.cookie
    .split('; ')
    .find((item) => item.startsWith(`${NOTICE_DISMISSED_COOKIE}=`))
    ?.slice(NOTICE_DISMISSED_COOKIE.length + 1);
  const next = addDismissedNotice(current ? decodeURIComponent(current) : null, noticeId);
  document.cookie = `${NOTICE_DISMISSED_COOKIE}=${encodeURIComponent(next)}; path=/; max-age=${NOTICE_DISMISSED_COOKIE_MAX_AGE}; samesite=lax`;
}

/** 띠 바탕색을 화면 오른쪽 끝까지 이어 그린다(#729). 화면 틀이 가운데 폭(max-w)으로 묶여 있으면 넓은 화면에서 띠가 틀 끝에서
 *  잘려 보여서다. 테두리 그림(border-image)을 오른쪽 바깥으로 그려서 가로 스크롤은 생기지 않고, 글자·버튼 자리는 그대로다 */
const BLEED_RIGHT_STYLE = {
  borderImage: 'conic-gradient(var(--color-secondary) 0 0) fill 0 / 0 / 0 100vw 0 0',
} as const;

export type NoticeBannerBleed = 'right';

export function NoticeBanner({
  notice,
  bleed,
}: {
  notice: { id: string; title: string; href: string };
  /** 'right': 띠 바탕을 화면 오른쪽 끝까지 잇는다(원장님 화면 틀처럼 왼쪽에 메뉴가 있고 가운데 폭으로 묶인 화면). 없으면 자기 칸만 */
  bleed?: NoticeBannerBleed;
}) {
  const [closed, setClosed] = useState(false);
  const pathname = usePathname();
  if (closed || pathname === notice.href) return null;
  return (
    <div
      role="region"
      aria-label="공지"
      data-notice-banner
      className="flex h-11 shrink-0 items-center gap-2 border-b bg-secondary px-4 text-sm text-secondary-foreground"
      style={bleed === 'right' ? BLEED_RIGHT_STYLE : undefined}
    >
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
    </div>
  );
}
