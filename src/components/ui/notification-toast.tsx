'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Bell } from 'lucide-react';

import {
  type MyNotification,
  NOTIFICATIONS_CHANGED_EVENT,
  type NotificationAccount,
} from '@/server/notifications/inbox-types';
import { NOTIFICATION_CHECK_SECONDS, NOTIFICATION_TOAST_SECONDS } from '@/server/policy';

import { askServer } from './ask-server';
import {
  leaveHref,
  parseSeen,
  pickToastItems,
  pushToastAction,
  pushToastId,
  rememberSeen,
  toastedPush,
} from './notification-toast-rules';
import { announceChecked } from './refresh-watch';

// 화면 안내 (#371, 11/13 nnoinn). 고객·원장님 화면 틀이 한 번 둔다(예: 고객은 src/app/(customer)/layout.tsx).
// 이미 본 알림 id는 이 탭에서만 기억한다(sessionStorage). 새로 고침해도 같은 알림이 다시 뜨지 않게 하려는 것이라 못 읽어도 동작한다.
// 푸시 알림을 켠 기기는 서비스 워커(public/sw.js)가 푸시를 받자마자 열린 창에 모두 알려서 바로 묻는다(종 숫자와 화면 안내가 바로 바뀐다).
// 저절로 묻는 것이라 매물 목록과 화면 옮기기가 기다리지 않게 주소로 묻는다(askServer, 3-1 공-9).
// 지금 쓰고 있는 창은 그 알림을 띄웠으면 "띄웠다"고 답하고, 크롬 계열은 그때 기기 알림을 띄우지 않는다(두 번 뜨지 않게, #371)

function seenKey(account: NotificationAccount) {
  return `toori:notification-toast-seen:${account}`;
}

function readSeen(account: NotificationAccount): string[] {
  try {
    return parseSeen(sessionStorage.getItem(seenKey(account)));
  } catch {
    return [];
  }
}

function writeSeen(account: NotificationAccount, ids: string[]) {
  try {
    sessionStorage.setItem(seenKey(account), JSON.stringify(ids));
  } catch {
    // 기억하지 못해도 화면 안내는 뜬다
  }
}

type Shown = { item: MyNotification; more: number };

/**
 * 투리를 보고 있을 때 1분마다 새 알림을 확인해서, 새 알림이 있으면 화면 위 가운데에 5초 동안 보여 준다.
 * 푸시 알림을 켰는지와 상관없이 뜨고(NOTI-06), 누르면 알림함으로 간다. 지금 계정 모드의 알림만 본다.
 * 화면을 다시 보면(다른 앱에 갔다 오면) 바로 한 번 확인하고, 화면을 보고 있지 않으면 확인을 멈춘다.
 * 로그인하지 않았거나 다른 계정 모드면 확인을 멈추고, 화면을 다시 볼 때 한 번 더 묻는다.
 * 서비스 워커가 이 계정의 푸시를 받았다고 알리면(pushToastAction) 화면이 보일 때 기다리지 않고 바로 묻고,
 * 지금 쓰고 있는 화면이면 그 알림을 띄웠는지 답한다.
 * 샵 연결이 끝난 계정이라고 답하면 noShopHref로 옮긴다(leaveHref)
 */
export function NotificationToaster({
  account,
  inboxHref,
  noShopHref,
}: {
  account: NotificationAccount;
  /** 알림함 주소. 고객은 /notifications */
  inboxHref: string;
  /** 샵 연결이 끝난 계정이 옮겨 갈 주소. 원장님 화면 틀만 준다 */
  noShopHref?: string;
}) {
  const [shown, setShown] = useState<Shown | null>(null);
  // 다음 확인의 기준. 지난 확인의 서버 시각이고, 처음에는 이 기기 시각이다
  const since = useRef<string | null>(null);
  // 이 탭이 화면 안내로 띄운 알림 id. 서비스 워커에 "띄웠다"고 답할지 가른다(toastedPush)
  const toasted = useRef(new Set<string>());

  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | null = null;
    let disposed = false;

    function stop() {
      if (timer !== null) clearInterval(timer);
      timer = null;
    }

    /** 새 알림을 묻고 화면 안내를 띄운다. 이번에 새로 띄운 알림(없으면 빈 목록), 묻지 못했으면 null */
    async function check(): Promise<MyNotification[] | null> {
      try {
        const result = await askServer('/api/notifications/new', {
          since: since.current ?? new Date().toISOString(),
          account,
        });
        if (disposed) return null;
        if (!result.ok) {
          stop();
          // 뒤로 가기로 예전 화면이 되살아나지 않게 이 화면을 기록에서 바꿔 넣고, 새로 연다
          const href = leaveHref(result.error.code, noShopHref);
          if (href) window.location.replace(href);
          return null;
        }
        since.current = result.data.serverNow;
        const seen = readSeen(account);
        const fresh = pickToastItems(result.data.items, new Set(seen), result.data.serverNow);
        writeSeen(account, rememberSeen(seen, result.data.items));
        // 열어 둔 화면(AutoRefresh)이 이 답에 맞춰 새로 읽을지 정한다
        announceChecked(fresh.length);
        if (fresh.length === 0) return fresh;
        for (const item of fresh) toasted.current.add(item.id);
        setShown({ item: fresh[0], more: fresh.length - 1 });
        // 종이 안 읽은 수를 다시 묻는다
        window.dispatchEvent(new Event(NOTIFICATIONS_CHANGED_EVENT));
        return fresh;
      } catch {
        // 확인하지 못하면 다음 번에 다시 묻는다
        return null;
      }
    }

    /**
     * 서비스 워커가 이 계정의 푸시를 받았다고 알리면 화면이 보일 때 바로 묻는다. 같이 온 포트가 있으면(지금 쓰고 있는 창)
     * 그 알림을 띄웠는지 답한다. 다른 앱을 보는 중이면 창이 보여도 포커스가 없어서, 띄우되 기기 알림이 뜨게 아니라고 답한다
     */
    function handlePush(event: MessageEvent) {
      const action = pushToastAction(event.data, {
        account,
        visible: document.visibilityState === 'visible',
        focused: document.hasFocus(),
      });
      if (action === 'ignore') return;
      const port = event.ports[0];
      if (action !== 'ask') {
        port?.postMessage({ shown: false });
        if (action === 'show') void check();
        return;
      }
      const id = pushToastId(event.data);
      void check().then((fresh) =>
        port?.postMessage({
          shown: fresh !== null && toastedPush(id, { fresh, toasted: toasted.current }),
        }),
      );
    }

    function start() {
      if (timer !== null) return;
      void check();
      timer = setInterval(() => void check(), NOTIFICATION_CHECK_SECONDS * 1000);
    }

    function handleVisibility() {
      if (document.visibilityState === 'visible') start();
      else stop();
    }

    handleVisibility();
    document.addEventListener('visibilitychange', handleVisibility);
    // 서비스 워커를 쓰지 않는 브라우저면 1분마다 묻기만 한다
    const worker = 'serviceWorker' in navigator ? navigator.serviceWorker : null;
    worker?.addEventListener('message', handlePush);
    return () => {
      disposed = true;
      stop();
      document.removeEventListener('visibilitychange', handleVisibility);
      worker?.removeEventListener('message', handlePush);
    };
  }, [account, noShopHref]);

  useEffect(() => {
    if (!shown) return;
    const timeout = setTimeout(() => setShown(null), NOTIFICATION_TOAST_SECONDS * 1000);
    return () => clearTimeout(timeout);
  }, [shown]);

  if (!shown) return null;
  return (
    <div
      role="status"
      aria-live="polite"
      className="pointer-events-none fixed inset-x-0 top-[calc(0.75rem+env(safe-area-inset-top))] z-50 flex justify-center px-4"
    >
      <Link
        href={inboxHref}
        onClick={() => setShown(null)}
        className="pointer-events-auto flex w-full max-w-md items-start gap-3 rounded-xl bg-foreground px-4 py-3 text-sm text-background shadow-lg outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        <Bell className="mt-0.5 size-4 shrink-0" aria-hidden />
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="font-semibold">{shown.item.title}</span>
          {shown.item.body ? (
            <span className="line-clamp-2 opacity-80">{shown.item.body}</span>
          ) : null}
          {shown.more > 0 ? (
            <span className="text-xs opacity-70">새 알림이 {shown.more}개 더 있어요</span>
          ) : null}
        </span>
      </Link>
    </div>
  );
}
