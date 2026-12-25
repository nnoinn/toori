import type { Page, Route } from '@playwright/test';

/** 로그인 서버가 답하지 않을 때 서버 함수가 주는 안내(src/server/auth/require.ts AUTH_ERRORS.LOGIN_UNCHECKED) */
export const LOGIN_UNCHECKED_MESSAGE = '지금 연결이 원활하지 않아요. 잠시 후 다시 시도해 주세요';

/**
 * 이 매물의 홀딩 풀기(releaseHold)에 서버가 실패(ok: false, LOGIN_UNCHECKED)라고 답한 것처럼 만든다(손-5).
 * 요청은 모양이 틀린 매물 id로 바꿔 보내서 서버가 아무것도 풀지 않게 하고(그런 id는 아무것도 하지 않고 성공한다),
 * 받은 답의 결과 줄만 실패로 바꾼다. 바꾼 횟수(calls)와 끄는 함수(stop)를 준다
 */
export async function refuseReleaseHold(page: Page, slotId: string) {
  let calls = 0;
  const refused = JSON.stringify({
    ok: false,
    error: { code: 'LOGIN_UNCHECKED', message: LOGIN_UNCHECKED_MESSAGE },
  });
  const handler = async (route: Route) => {
    const request = route.request();
    const serverCall = request.method() === 'POST' && 'next-action' in request.headers();
    if (!serverCall || !isOnlyArgument(request.postData(), slotId)) return route.fallback();
    const response = await route.fetch({ postData: JSON.stringify(['not-a-slot-id']) });
    const body = await response.text();
    // 서버 함수의 답은 줄마다 "번호:값"이고, 돌려준 결과는 1번 줄이다
    const changed = body.replace(/^1:\{.*$/m, `1:${refused}`);
    if (changed !== body) calls += 1;
    await route.fulfill({ response, body: changed });
  };
  await page.route('**/*', handler);
  return {
    calls: () => calls,
    stop: () => page.unroute('**/*', handler),
  };
}

/** 서버 함수 요청의 받는 값이 이 매물 id 하나뿐인지 */
function isOnlyArgument(postData: string | null, slotId: string): boolean {
  try {
    const args: unknown = JSON.parse(postData ?? '');
    return Array.isArray(args) && args.length === 1 && args[0] === slotId;
  } catch {
    return false;
  }
}
