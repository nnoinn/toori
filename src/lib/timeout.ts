// 바깥 서비스의 답을 정한 시간까지만 기다리기 (3-1 공-6). 숫자는 정책 파일(src/server/policy/connections.ts)에 둔다.

/**
 * 요청마다 ms를 넘기면 끊는 fetch. 서비스 라이브러리(Supabase 등)에 fetch 대신 넘긴다. 답의 내용을 받는 시간도 같이 잰다.
 * stop이 끊기면 보내던 요청을 끊고 그 뒤 요청은 보내지 않는다
 */
export function fetchWithTimeout(ms: number, stop?: AbortSignal): typeof fetch {
  return (input, init) => {
    const signals = [AbortSignal.timeout(ms), stop, init?.signal].filter(
      (signal): signal is AbortSignal => signal instanceof AbortSignal,
    );
    return fetch(input, { ...init, signal: AbortSignal.any(signals) });
  };
}

/**
 * work를 stop이 끊길 때까지만 기다린다. 먼저 끝나면 그 값, 끊기면 null.
 * 요청만 끊어서는 라이브러리가 안에서 하는 다시 시도까지 멈추지 못해서, 기다리는 쪽에서 한 번 더 자른다
 */
export async function beforeStop<T>(work: Promise<T>, stop: AbortSignal): Promise<T | null> {
  let onStop = () => {};
  const stopped = new Promise<null>((resolve) => {
    onStop = () => resolve(null);
    if (stop.aborted) onStop();
    else stop.addEventListener('abort', onStop, { once: true });
  });
  try {
    return await Promise.race([work, stopped]);
  } finally {
    stop.removeEventListener('abort', onStop);
  }
}
