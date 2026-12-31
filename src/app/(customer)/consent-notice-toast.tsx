'use client';

import { useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { cn } from 'cn';
import { X } from 'lucide-react';

import { consentResultMessage } from '@/app/(customer)/(tabs)/me/profile-rules';
import { takeConsentNotices } from '@/server/auth/customer-account';

import { hasReserveBar } from './reserve-bar';

/**
 * 가입 때 고른 선택 동의의 처리 결과를 가입 직후 처음 보이는 화면에 동의마다 한 줄씩 한 번 보여준다
 * (동의 문구 6-1장, 10/27 결정, #115, #267). pending은 안내 쿠키가 있는지(ConsentNoticeGate).
 * 꺼내면서 서버가 지우므로 다시 보이지 않는다. 닫기 전까지 남아서, 손님이 눌러야 하는 버튼을 덮지 않게 둔다(AUTH-34):
 * 메뉴가 있는 화면에만 둔다(예약 확인의 [결제하기]). 폰은 화면 아래이고, 매물·시간대 상세에서는 [예약하기] 막대 위다.
 * PC는 어느 화면이든 위쪽 메뉴와 공지 띠 바로 아래 가운데다(12/29 nnoinn). 새 알림의 화면 안내(NotificationToaster)도 위 가운데에 떠서,
 * 그 안내가 떠 있는 5초 동안은 그 아래(top-36)로 비킨다. 화면 안내가 가장 높을 때(제목·내용 두 줄, 남은 개수)의 끝이 136px이다
 */
export function ConsentNoticeToast({ pending }: { pending: boolean }) {
  const pathname = usePathname();
  const [messages, setMessages] = useState<string[]>([]);
  // 꺼내는 중에 다시 부르지 않는다(개발 모드에서 효과가 두 번 돌 때 등). 쿠키가 사라지면 다음 가입을 위해 푼다
  const taking = useRef(false);

  useEffect(() => {
    if (!pending) {
      taking.current = false;
      return;
    }
    if (taking.current) return;
    taking.current = true;
    takeConsentNotices()
      .then((result) => {
        if (result.ok && result.data.length > 0) {
          setMessages(
            result.data.map((notice) =>
              consentResultMessage(notice.type, true, new Date(notice.agreedAt)),
            ),
          );
        }
      })
      .catch(() => {
        // 못 꺼내도 화면은 그대로 쓴다. 쿠키가 남아 있으면 다음 화면에서 다시 시도한다
        taking.current = false;
      });
  }, [pending]);

  if (messages.length === 0) return null;
  return (
    <div
      role="status"
      className={cn(
        'fixed inset-x-0 z-40 mx-auto flex w-[calc(100%-2rem)] max-w-md items-start gap-3 rounded-xl bg-foreground px-4 py-3 text-sm text-background shadow-lg',
        hasReserveBar(pathname)
          ? 'bottom-[calc(8.5rem+env(safe-area-inset-bottom))]'
          : 'bottom-[calc(4rem+env(safe-area-inset-bottom))]',
        'md:top-[calc(4.75rem+var(--notice-h,0px))] md:bottom-auto md:group-has-[[data-notification-toast]]/customer:top-36',
      )}
    >
      <div className="flex flex-1 flex-col gap-1">
        {messages.map((message) => (
          <p key={message}>{message}</p>
        ))}
      </div>
      <button
        type="button"
        // 보이는 X는 16px 그대로 두고 누르는 자리만 44px로 넓힌다(design-checklist.md 전략 23)
        className="-m-3.5 shrink-0 p-3.5 opacity-80 hover:opacity-100"
        aria-label="안내 닫기"
        onClick={() => setMessages([])}
      >
        <X className="size-4" aria-hidden />
      </button>
    </div>
  );
}
