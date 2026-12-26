// 다른 손님이 결제 중이라 막힌 매물이 풀렸는지 언제 물을지 정한다(#1012 점검, 12/26 정찬형).
// 매물 상세와 시간대 상세가 결제 중으로 보이는 동안에만 쓴다(hold-watcher.tsx). 무엇이 풀린 것인지는 화면마다 서버가 정한다.
// 원장님 화면의 저절로 새로 읽기(refresh-watch.ts)는 로그인한 사람의 새 알림 확인(1분)에 얹혀 있다. 매물은 로그인 없이도 보고
// 결제는 10분이면 끝나서, 여기서는 가벼운 확인 하나만 더 자주 하고 바뀌었을 때만 화면을 새로 읽는다

import type { Result } from '@/lib/result';

/** 서버에 묻는 간격(초). 결제가 10분이라 한 번 기다리는 동안 많아야 40번쯤 묻는다 */
export const HOLD_CHECK_SECONDS = 15;

/**
 * 서버의 답.
 * - waiting: 아직 결제 중이다. 다음 차례에 다시 묻는다
 * - changed: 풀렸거나 예약할 수 없게 됐다. 화면을 새로 읽는다
 * - over: 더 기다릴 것이 없고 화면에서 바뀔 것도 없다. 그만 묻는다
 */
export type HoldCheck = 'waiting' | 'changed' | 'over';

/** 브라우저 화면(document)에서 쓰는 것만. 테스트는 가짜 화면을 넘긴다 */
type Page = Pick<EventTarget, 'addEventListener' | 'removeEventListener'> &
  Pick<Document, 'visibilityState'>;

/**
 * 화면이 보이는 동안 HOLD_CHECK_SECONDS마다 ask로 묻고, 바뀌었으면 changed를 부른다. 숨겨지면 쉬고, 다시 보이면 바로 한 번 묻는다.
 * 막 연 화면은 서버가 방금 그렸으니 바로 묻지 않는다. shownAgain: 앱 안의 다른 화면에 갔다가 돌아온 것인지(떠나기 전 모습이 보이므로 바로 묻는다).
 * 확인하지 못하면(연결이 끊김, 서버 문제) 보던 화면을 그대로 둔다. 그만 볼 때 부를 함수를 돌려준다
 */
export function watchHold(
  screen: {
    ask: () => Promise<Result<HoldCheck>>;
    changed: () => Promise<void>;
    shownAgain: boolean;
  },
  page: Page = document,
): () => void {
  let timer: ReturnType<typeof setInterval> | undefined;
  let asking = false;
  let stopped = false;

  async function check() {
    if (asking) return;
    asking = true;
    try {
      const answer = await screen.ask();
      if (stopped || !answer.ok) return;
      if (answer.data === 'over') stop();
      // 열려 있는 창이 닫히기를 기다렸다 읽으므로, 그동안 또 묻지 않게 끝날 때까지 기다린다
      if (answer.data === 'changed') await screen.changed();
    } catch {
      // 다음 차례에 다시 묻는다
    } finally {
      asking = false;
    }
  }

  function start() {
    clearInterval(timer);
    timer = setInterval(() => void check(), HOLD_CHECK_SECONDS * 1000);
  }

  function handleVisibility() {
    if (page.visibilityState !== 'visible') {
      clearInterval(timer);
      return;
    }
    start();
    void check();
  }

  function stop() {
    stopped = true;
    clearInterval(timer);
    page.removeEventListener('visibilitychange', handleVisibility);
  }

  page.addEventListener('visibilitychange', handleVisibility);
  if (page.visibilityState === 'visible') start();
  if (screen.shownAgain) void check();
  return stop;
}
