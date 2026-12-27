// 열어 둔 화면을 저절로 새로 읽을 때를 정한다(12/25 nnoinn, #1034 원-26). AutoRefresh(auto-refresh.tsx)가 쓴다.
// 화면 안내(notification-toast.tsx)는 1분마다(푸시를 켠 기기와 다른 탭에서 돌아온 때는 바로) 서버에 새 알림을 묻는다. 그 답을 받을 때마다
// 화면도 새로 읽을지 정한다. 예약과 취소는 모두 알림이 가므로 1분 안에 보이고, 서버에 따로 묻는 것이 없어서 부하가 거의 늘지 않는다.
// 방금 답한 서버라서 연결이 끊겼거나 서버에 문제가 있는 동안에는 읽지 않고 보던 화면을 그대로 둔다(읽으면 오류 화면으로 바뀐다)

import { AUTO_REFRESH_SECONDS } from '@/server/policy';

/** 새 알림을 물어 서버의 답을 받을 때마다 탭에 알리는 이벤트. 새 알림이 없어도 보낸다. fresh는 이번에 새로 온 알림 수 */
const CHECKED_EVENT = 'toori:notifications-checked';
type Checked = { fresh: number };

/** 화면이 켜지는 데 걸리는 시간(밀리초). 화면 틀이 먼저 켜져서 새 알림을 묻고, 듣는 화면은 조금 뒤에 켜진다 */
const STARTING_MS = 10_000;

/** 듣는 화면이 없을 때 새 알림이 온 시각(탭마다). 화면이 켜지는 사이에 온 알림을 놓치지 않으려고 적어 둔다 */
const unheardAt = new WeakMap<object, number>();

/** 화면 안내(NotificationToaster)가 새 알림을 물어 서버의 답을 받을 때마다 부른다. 듣는 화면이 없으면 새 알림이 온 것을 적어 둔다 */
export function announceChecked(fresh: number, tab: Pick<EventTarget, 'dispatchEvent'> = window) {
  // 들은 화면은 preventDefault를 부르고, 그러면 dispatchEvent가 false를 돌려준다
  const unheard = tab.dispatchEvent(
    new CustomEvent<Checked>(CHECKED_EVENT, {
      detail: { fresh },
      cancelable: true,
    }),
  );
  if (unheard && fresh > 0) unheardAt.set(tab, Date.now());
}

/** 브라우저 탭(window)에서 쓰는 것만. 테스트는 가짜 탭을 넘긴다 */
type Tab = Pick<EventTarget, 'addEventListener' | 'removeEventListener'> & {
  readonly document: Pick<EventTarget, 'addEventListener' | 'removeEventListener'> &
    Pick<Document, 'visibilityState'>;
};

/**
 * 서버가 답했을 때 새 알림이 있거나, 다른 탭·앱에 갔다가 돌아온 뒤 처음이거나, 마지막으로 읽은 지 AUTO_REFRESH_SECONDS가 지났으면
 * refresh를 부른다. 앞에서 부른 것이 창이 닫히기를 기다리는 동안에는 또 부르지 않는다(기다리던 것이 그때의 화면을 읽는다).
 * 서버가 이 화면을 그린 뒤 듣기 시작하기 전에 온 새 알림이 있으면 시작할 때 읽는다.
 * shownAgain: 앱 안의 다른 화면에 갔다가 뒤로 돌아온 것인지. 떠나기 전 모습이 그대로 보이므로 바로 읽는다.
 * 그만 볼 때 부를 함수를 돌려준다
 */
export function watchForRefresh(
  refresh: () => Promise<void>,
  shownAgain: boolean,
  tab: Tab = window,
): () => void {
  // 컴퓨터가 잠들었던 시간도 세도록 이 기기 시계를 쓴다
  let readAt = Date.now();
  let returned = false;
  let reading = false;

  function read() {
    if (reading) return;
    reading = true;
    returned = false;
    void refresh().then(() => {
      reading = false;
      readAt = Date.now();
    });
  }

  function handleChecked(event: Event) {
    event.preventDefault();
    const { fresh } = (event as CustomEvent<Checked>).detail;
    if (fresh > 0 || returned || Date.now() - readAt >= AUTO_REFRESH_SECONDS * 1000) read();
  }

  function handleVisibility() {
    if (tab.document.visibilityState === 'visible') returned = true;
  }

  const missed = Date.now() - (unheardAt.get(tab) ?? -Infinity) < STARTING_MS;
  unheardAt.delete(tab);
  if (shownAgain || missed) read();
  tab.addEventListener(CHECKED_EVENT, handleChecked);
  tab.document.addEventListener('visibilitychange', handleVisibility);
  return () => {
    tab.removeEventListener(CHECKED_EVENT, handleChecked);
    tab.document.removeEventListener('visibilitychange', handleVisibility);
  };
}
