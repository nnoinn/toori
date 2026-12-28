'use client';

import { useEffect, useLayoutEffect, useState, useTransition } from 'react';

import { createLeavableTask, type LeavableWork, linkedPath } from './leavable-task';

export type LeavableTask = {
  /** 답을 기다리는 중이거나, 답을 받고 옮겨 갈 화면을 기다리는 중. 그동안 버튼을 잠근다 */
  pending: boolean;
  /** 버튼을 누르면 부른다. 이미 하는 중이면 아무것도 하지 않는다 */
  run: (work: LeavableWork) => void;
  /** 답을 받고 다른 화면으로 옮길 때 감싼다. 그 화면이 올 때까지 pending이 이어진다 */
  move: (go: () => void) => void;
};

/**
 * 버튼을 누른 뒤 서버의 답을 기다리는 동안에도 [뒤로]와 다른 링크로 바로 나갈 수 있게 한다(HOLD-21).
 * startTransition(async () => { await 서버 함수() })로 기다리면 답이 올 때까지 화면 이동도 모두 멈춘다. [뒤로]를 눌러도 주소만 바뀌고
 * 화면은 그대로이다가, 답이 오면 그제야 움직인다. 그래서 답이 오래 걸릴 수 있고 사용자가 떠나도 되는 버튼에 이것을 쓴다.
 *
 * ```tsx
 * const task = useLeavableTask();
 * const save = () =>
 *   task.run(async (signal) => {
 *     try {
 *       const result = await saveSomething(input);
 *       if (signal.aborted) return; // 떠난 뒤에 온 답: 안내·창·화면 이동을 하지 않는다
 *       if (result.ok) task.move(() => router.push('/next'));
 *       else setError(result.error.message);
 *     } catch (caught) {
 *       if (signal.aborted) return;
 *       unstable_rethrow(caught);
 *       setError('저장하지 못했어요. 잠시 후 다시 시도해 주세요');
 *     }
 *   });
 * <Button disabled={task.pending} onClick={save}>
 * ```
 *
 * 저장·취소·보내기처럼 떠났다 돌아와도 한 번만 해야 하는 버튼은 `useLeavableTask({ keepWaiting: true })`로 쓴다. 떠나도 답을 끝까지 기다리므로
 * 결과와 실패 이유는 signal을 보지 않고 그대로 적는다(돌아오면 보인다). 화면을 옮기는 것만 `if (!signal.aborted)`로 막는다.
 * 창을 닫을 때 새로 읽던 화면은 떠나면 닫을 일이 없으니, 답을 받은 뒤 `if (signal.aborted) void refresh();`로 새로 읽는다
 *
 * - 떠나도 서버에 보낸 일은 취소되지 않는다. 저장됐을 수 있으니 다른 곳에 보이는 값은 afterLeaving에서 다시 읽는다(예: 위의 '결제 중' 표시)
 * - Next.js는 떠난 화면을 숨겨 두었다가 그대로 다시 보여 준다. 떠날 때 버튼은 이 훅이 풀고, 안내 문구나 열린 창은 그 화면이
 *   useLayoutEffect의 정리에서 지운다
 */
export function useLeavableTask({
  keepWaiting = false,
  afterLeaving,
}: {
  /** 떠나도 버튼을 풀지 않고 답을 끝까지 기다린다. 화면을 옮겨도 남아 있는 것(화면 틀의 창)에도 쓴다. 처음 준 값을 계속 쓴다 */
  keepWaiting?: boolean;
  /** 떠난 뒤에 일이 끝나면 부른다(성공했는지는 따지지 않는다) */
  afterLeaving?: () => void;
} = {}): LeavableTask {
  const [waiting, setWaiting] = useState(false);
  const [moving, startTransition] = useTransition();
  const [task] = useState(() =>
    createLeavableTask(
      {
        setWaiting,
        // startTransition 안에서 난 오류는 가까운 오류 화면이 받는다
        fail: (error) =>
          startTransition(() => {
            throw error;
          }),
      },
      { keepWaiting },
    ),
  );
  // 화면이 숨겨질 때도, 지워질 때도 정리가 불린다
  useLayoutEffect(() => task.leave, [task]);
  // 인터넷이 느리면 링크나 [뒤로]를 눌러도 새 화면이 한참 뒤에 뜬다. 답이 먼저 와도 누른 곳으로 가게, 누른 순간 떠난 것으로 본다
  useEffect(() => {
    if (!waiting) return;
    const here = window.location.pathname;
    const goingTo = (path: string | undefined) => {
      if (path !== undefined && path !== here) task.leave();
    };
    const handleClick = (event: MouseEvent) => goingTo(linkedPath(event));
    const handleBack = () => goingTo(window.location.pathname);
    window.addEventListener('click', handleClick);
    window.addEventListener('popstate', handleBack);
    return () => {
      window.removeEventListener('click', handleClick);
      window.removeEventListener('popstate', handleBack);
    };
  }, [task, waiting]);

  return {
    pending: waiting || moving,
    run: (work) => void task.run(work, afterLeaving),
    move: (go) => startTransition(go),
  };
}
