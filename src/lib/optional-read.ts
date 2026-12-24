import 'server-only';

import { unstable_rethrow } from 'next/navigation';

/**
 * 화면에 덧붙는 것(공지 띠, 첫 안내 등)을 서버에서 읽는다. 실패하면 null이라 그 부분만 빠지고 화면은 그대로 열린다.
 * 잡지 않으면 덧붙는 것 하나 때문에 화면 전체가 오류 화면(error.tsx)으로 바뀐다. 그 화면의 본문을 읽을 때는 쓰지 않는다
 */
export async function optionalRead<T>(what: string, read: () => Promise<T>): Promise<T | null> {
  try {
    return await read();
  } catch (error) {
    // redirect()·notFound()처럼 Next.js가 던지는 신호는 그대로 보낸다
    unstable_rethrow(error);
    console.error(`[${what}] 읽기 실패:`, error instanceof Error ? error.name : 'unknown');
    return null;
  }
}
