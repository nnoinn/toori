// 광고 배너·보인 수 세기(A-110, 연결 27 #751)의 순수 규칙. 화면 부품(ad-banner.tsx)과 테스트가 같이 쓴다. 브라우저를 보지 않는다.

/** 배너 자리에 광고가 여러 개면 다음 광고로 넘어가는 간격(#751 12/6 nnoinn "예: 5초") */
export const AD_ROTATE_MS = 5000;
/** 광고 칸이 이만큼 화면에 보이면 '보였다'로 센다(12/10 기본값: 절반 이상) */
export const AD_VISIBLE_RATIO = 0.5;
/** 보인 광고를 모았다가 한 번에 보내는 간격 */
export const AD_IMPRESSION_FLUSH_MS = 1000;

/** 돌아가며 보여 줄 다음(step 1)·이전(step -1) 광고 자리. 끝에서 처음으로, 처음에서 끝으로 돈다 */
export function nextAdIndex(index: number, count: number, step: 1 | -1): number {
  if (count <= 0) return 0;
  return (((index + step) % count) + count) % count;
}

/** 몇 번째 광고인지("1 / 3") */
export function adPositionLabel(index: number, count: number): string {
  return `${index + 1} / ${count}`;
}

/**
 * 저절로 넘겨도 되는지: 광고가 둘 이상이고, 마우스·키보드 초점이 없고, 기기의 '동작 줄이기'가 꺼져 있고,
 * 배너가 화면에 보이는 동안만(안 보이는 동안 넘기면 손님이 못 본 광고가 '보인 수'에 들어갈 수 있다)
 */
export function shouldAutoRotate(state: {
  count: number;
  paused: boolean;
  reducedMotion: boolean;
  onScreen: boolean;
}): boolean {
  return state.count > 1 && !state.paused && !state.reducedMotion && state.onScreen;
}

/** 보인 광고 id를 한 번에 보낼 수(max)씩 나눈다 */
export function chunkAdIds(ids: string[], max: number): string[][] {
  const chunks: string[][] = [];
  for (let start = 0; start < ids.length; start += max) chunks.push(ids.slice(start, start + max));
  return chunks;
}

export type ImpressionTracker = {
  /**
   * 광고 칸 하나가 화면(주소 page)에 들어왔다. 주소가 바뀌었으면 센 기록을 비운다.
   * 돌려준 함수는 칸이 빠질 때 부른다. 칸이 모두 빠지면(다른 화면으로 가면) 센 기록을 비운다
   */
  mount(page: string): () => void;
  /** 광고가 보였다. 이 화면에서 처음 보인 광고면 보낼 줄에 넣고 true, 이미 셌으면 false */
  seen(adId: string): boolean;
};

/**
 * 보인 수 세기(#751 12/5): 한 화면(주소를 한 번 연 동안)에서 같은 광고는 한 번만 세고, flushMs 동안 모아 batchMax개씩 보낸다.
 * 화면을 다시 열거나 다른 화면으로 가면 다시 센다. 같은 화면에서 목록 카드가 바뀌며 칸이 잠깐 모두 빠졌다 들어오는 경우는
 * 다음 차례(setTimer 0)까지 기다려 보고 그때도 칸이 없을 때만 비운다
 */
export function createImpressionTracker(options: {
  send: (adIds: string[]) => void;
  flushMs: number;
  batchMax: number;
  setTimer: (run: () => void, ms: number) => void;
}): ImpressionTracker {
  let page: string | null = null;
  let mounted = 0;
  let counted = new Set<string>();
  let queue: string[] = [];
  let flushScheduled = false;

  function reset() {
    counted = new Set();
  }

  function flush() {
    flushScheduled = false;
    const ids = queue;
    queue = [];
    for (const chunk of chunkAdIds(ids, options.batchMax)) options.send(chunk);
  }

  return {
    mount(nextPage) {
      if (page !== nextPage) {
        page = nextPage;
        reset();
      }
      mounted += 1;
      let released = false;
      return () => {
        if (released) return;
        released = true;
        mounted -= 1;
        if (mounted > 0) return;
        options.setTimer(() => {
          if (mounted > 0) return;
          page = null;
          reset();
        }, 0);
      };
    },
    seen(adId) {
      if (counted.has(adId)) return false;
      counted.add(adId);
      queue.push(adId);
      if (!flushScheduled) {
        flushScheduled = true;
        options.setTimer(flush, options.flushMs);
      }
      return true;
    },
  };
}
