// 버튼을 누른 뒤 서버의 답을 기다리는 일 하나를 맡는다. 기다리는 동안 화면을 떠날 수 있어서, 떠난 뒤에 온 답은 화면을 바꾸지 못하게 한다.
// 화면에서는 use-leavable-task.ts의 훅으로 쓴다. 화면 없이 테스트할 수 있게 규칙만 여기 둔다

/** 기다리는 일. await 뒤마다 signal.aborted를 보고, 참이면 화면을 떠난 것이라 화면에 아무것도 하지 않고 끝낸다 */
export type LeavableWork = (signal: AbortSignal) => Promise<void>;

export function createLeavableTask(screen: {
  /** 기다리는 중인지. 그동안 버튼을 잠근다 */
  setWaiting: (waiting: boolean) => void;
  /** 일이 잡지 않은 오류. 가까운 오류 화면에 보낸다 */
  fail: (error: unknown) => void;
}) {
  /** 지금 기다리는 일. 떠나면 비워서 돌아왔을 때 새로 할 수 있다 */
  let current: AbortController | null = null;

  return {
    /** 일을 시작한다. 이미 기다리는 중이면 하지 않는다(빠르게 두 번 눌러도 한 번만). afterLeaving은 떠난 뒤에 일이 끝나면 부른다 */
    async run(work: LeavableWork, afterLeaving?: () => void): Promise<void> {
      if (current) return;
      const mine = new AbortController();
      current = mine;
      screen.setWaiting(true);
      try {
        await work(mine.signal);
      } catch (error) {
        if (!mine.signal.aborted) screen.fail(error);
      }
      if (mine.signal.aborted) {
        afterLeaving?.();
        return;
      }
      current = null;
      screen.setWaiting(false);
    },
    /** 화면을 떠났다. 서버에 이미 보낸 일은 취소되지 않는다 */
    leave() {
      if (!current) return;
      current.abort();
      current = null;
      screen.setWaiting(false);
    },
  };
}

/**
 * 링크를 눌러 앱 안의 화면으로 가는 중이면 그 주소의 경로, 아니면 undefined. Next.js의 링크는 브라우저 대신 스스로 옮기려고 누름을
 * 막아 둔다(defaultPrevented). 새 탭으로 열 때는 막지 않는다
 */
export function linkedPath(event: Pick<Event, 'defaultPrevented' | 'target'>): string | undefined {
  if (!event.defaultPrevented) return undefined;
  return (event.target as Element | null)?.closest?.<HTMLAnchorElement>('a[href]')?.pathname;
}
