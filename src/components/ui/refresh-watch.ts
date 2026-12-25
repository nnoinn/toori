// 열어 둔 화면을 저절로 새로 읽을 때를 정한다(12/25 nnoinn, #1034 원-26). AutoRefresh(auto-refresh.tsx)가 쓴다.
// 화면 안내(notification-toast.tsx)는 1분마다(푸시를 켠 기기와 다른 탭에서 돌아온 때는 바로) 서버에 새 알림을 묻는다. 그 답을 받을 때마다
// 화면도 새로 읽을지 정한다. 예약과 취소는 모두 알림이 가므로 1분 안에 보이고, 서버에 따로 묻는 것이 없어서 부하가 거의 늘지 않는다.
// 방금 답한 서버라서 연결이 끊겼거나 서버에 문제가 있는 동안에는 읽지 않고 보던 화면을 그대로 둔다(읽으면 오류 화면으로 바뀐다)

import {
  NOTIFICATIONS_CHECKED_EVENT,
  type NotificationsChecked,
} from '@/server/notifications/inbox-types';
import { AUTO_REFRESH_SECONDS } from '@/server/policy';

/** 브라우저 탭(window)에서 쓰는 것만. 테스트는 가짜 탭을 넘긴다 */
type Tab = Pick<EventTarget, 'addEventListener' | 'removeEventListener'> & {
  readonly document: Pick<EventTarget, 'addEventListener' | 'removeEventListener'> &
    Pick<Document, 'visibilityState'>;
};

/**
 * 서버가 답했을 때 새 알림이 있거나, 다른 탭·앱에 갔다가 돌아온 뒤 처음이거나, 마지막으로 읽은 지 AUTO_REFRESH_SECONDS가 지났으면
 * refresh를 부른다. 앞에서 부른 것이 창이 닫히기를 기다리는 동안에는 또 부르지 않는다(기다리던 것이 그때의 화면을 읽는다).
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
    const { fresh } = (event as CustomEvent<NotificationsChecked>).detail;
    if (fresh > 0 || returned || Date.now() - readAt >= AUTO_REFRESH_SECONDS * 1000) read();
  }

  function handleVisibility() {
    if (tab.document.visibilityState === 'visible') returned = true;
  }

  if (shownAgain) read();
  tab.addEventListener(NOTIFICATIONS_CHECKED_EVENT, handleChecked);
  tab.document.addEventListener('visibilitychange', handleVisibility);
  return () => {
    tab.removeEventListener(NOTIFICATIONS_CHECKED_EVENT, handleChecked);
    tab.document.removeEventListener('visibilitychange', handleVisibility);
  };
}
