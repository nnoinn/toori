'use client';

import { useCallback } from 'react';
import { useRouter } from 'next/navigation';

import { afterClosing, type AfterClosingOptions } from './after-closing';

/**
 * 지금 연결돼 있으면 바로, 끊겨 있으면 다시 연결된 뒤에 run을 부른다. 끊긴 채 router.refresh()를 부르면 Next.js가 주소를 통째로 다시 열어서
 * 보던 화면이 브라우저의 '인터넷에 연결되지 않음' 화면으로 바뀐다
 */
function whenOnline(run: () => void) {
  if (navigator.onLine) run();
  else window.addEventListener('online', run, { once: true });
}

/**
 * 지금 화면을 서버에서 새로 읽는다. 화면 코드는 router.refresh()를 직접 부르지 않고 이것을 쓴다(tests/config/refresh.test.ts가 본다).
 * 닫는 창이 있으면 완전히 사라진 뒤에 읽는다. 바로 읽으면 창이 사라지다 말고 툭 끊긴다(after-closing.ts, ERR-07).
 *
 * - 창을 닫고 읽을 때: 닫으라고 한 다음에 부른다. `setOpen(false); void refresh();`
 * - startTransition 안에서는 기다린다. `setOpen(false); await refresh();` 새 화면이 올 때까지 pending이 이어져서 버튼이 잠겨 있다
 * - 화면이 스스로 읽을 때(시각이 됨 등): `void refresh({ waitForOpen: true })`. 열려 있는 창이 닫힌 뒤에 읽는다
 */
export function useRefresh(): (options?: AfterClosingOptions) => Promise<void> {
  const router = useRouter();
  return useCallback(
    (options) => afterClosing(() => whenOnline(() => router.refresh()), options),
    [router],
  );
}
