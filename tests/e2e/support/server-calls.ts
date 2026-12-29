import type { Page, Request, Route } from '@playwright/test';

/** 로그인 서버가 답하지 않을 때 서버 함수가 주는 안내(src/server/auth/require.ts AUTH_ERRORS.LOGIN_UNCHECKED) */
export const LOGIN_UNCHECKED_MESSAGE = '지금 연결이 원활하지 않아요. 잠시 후 다시 시도해 주세요';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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
    if (!isServerCall(request) || onlyArgument(request) !== slotId) return route.fallback();
    const response = await route.fetch({ postData: JSON.stringify(['not-a-slot-id']) });
    const body = await response.text();
    // 서버 함수의 답은 줄마다 "번호:값"이고, 돌려준 결과는 1번 줄이다
    const changed = body.replace(/^1:\{.*$/m, () => `1:${refused}`);
    if (changed !== body) calls += 1;
    await route.fulfill({ response, body: changed });
  };
  await page.route('**/*', handler);
  return {
    calls: () => calls,
    stop: () => page.unroute('**/*', handler),
  };
}

/**
 * 결제 결과 화면이 예약 내용을 불러오는 요청(loadCompletedReservation, 받는 값이 예약 id 하나)을 붙잡아 둔다.
 * 와이파이에서 LTE로 넘어갈 때처럼 답이 오지 않는 동안 화면이 어떻게 보이는지 본다(#1012 40번 뒤).
 * release()를 부르면 그때 서버로 보내 답을 받게 하고 붙잡기를 끈다. 붙잡은 횟수(held)를 준다
 */
export async function holdReservationDetails(page: Page) {
  let held = 0;
  let release: () => void = () => {};
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  const sent: Promise<void>[] = [];
  const handler = async (route: Route) => {
    const request = route.request();
    const onResult = new URL(request.url()).pathname === '/payment/result';
    if (!onResult || !isServerCall(request)) return route.fallback();
    const argument = onlyArgument(request);
    if (typeof argument !== 'string' || !UUID.test(argument)) return route.fallback();
    held += 1;
    const send = released.then(() => route.fallback());
    sent.push(send);
    await send;
  };
  await page.route('**/*', handler);
  return {
    held: () => held,
    release: async () => {
      release();
      await Promise.all(sent);
      await page.unroute('**/*', handler);
    },
  };
}

/**
 * 방금 가입한 손님처럼 안내 쿠키를 둔다(src/server/auth/consent-notice.ts의 CONSENT_NOTICE_COOKIE). 고객 화면 틀은 열릴 때 저절로 묻는 것을
 * 모두 주소로 묻지만(askServer, SHOW-56), 이 쿠키가 있으면 안내를 꺼내려고 서버 함수를 하나 부른다. 값에 맞는 사람이 없어서 안내는 뜨지 않는다
 */
export async function leaveConsentNotice(page: Page, baseURL: string): Promise<void> {
  await page
    .context()
    .addCookies([{ name: 'marketing_consent_notice', value: 'e2e', url: baseURL }]);
}

/**
 * 고객 화면을 열면서 그 화면이 부르는 서버 함수의 답을 붙잡아 둔다(느린 인터넷). 첫 서버 함수가 나가면 돌아오고, 돌려준 함수를 부르면 답이 온다.
 * 서버 함수는 한 번에 하나씩 나가서 뒤에 누른 것은 차례를 기다린다. 첫 답이 오기 전에는 화면이 스스로 동작하기 시작하지 않고, 누른 순간에 시작한다.
 * 방금 가입한 손님의 화면으로 본다(leaveConsentNotice)
 */
export async function openHoldingAnswers(
  page: Page,
  path: string,
  baseURL: string,
): Promise<() => void> {
  await leaveConsentNotice(page, baseURL);
  let answer: () => void = () => {};
  const answered = new Promise<void>((resolve) => {
    answer = resolve;
  });
  const asksHere = (request: Request) =>
    isServerCall(request) && new URL(request.url()).pathname === path;
  await page.route(`**${path}`, async (route) => {
    if (asksHere(route.request())) await answered;
    await route.fallback();
  });
  const asked = page.waitForRequest(asksHere);
  await page.goto(path);
  await asked;
  return answer;
}

/**
 * 보내는 값에 그 글자(contains)가 든 다음 서버 함수 요청의 답을 화면이 받지 못하게 한다(SLOT-21).
 * 서버에는 그대로 보내서 저장되게 하고, 답이 오기 전에 연결이 끊긴 것처럼 만든다. 한 번만 하고, 그 횟수(lost)를 준다
 */
export async function loseNextReply(page: Page, contains: string) {
  let lost = 0;
  await page.route('**/*', async (route) => {
    const request = route.request();
    if (lost > 0 || !isServerCall(request) || !request.postData()?.includes(contains)) {
      return route.fallback();
    }
    lost += 1;
    await route.fetch({ maxRedirects: 0 });
    await route.abort('connectionreset');
  });
  return { lost: () => lost };
}

/**
 * 보내는 값에 그 글자(contains)가 든 다음 서버 함수 요청을 한 번 붙잡아 둔다. 연결이 느려 답이 오지 않는 동안을 만든다(HOLD-21).
 * caught()는 화면이 그 요청을 보냈는지다. release()를 부르면 그때 서버로 보내고, 화면이 답을 받을 때까지 기다린다.
 * cut()을 부르면 서버에 닿지 못하고 연결이 끊긴다
 */
export async function holdNextCall(page: Page, contains: string) {
  let caught: Request | null = null;
  let finish: (how: 'send' | 'cut') => void = () => {};
  const finished = new Promise<'send' | 'cut'>((resolve) => {
    finish = resolve;
  });
  // 붙잡은 요청이 끝났을 때. 떠난 화면이 답을 끝까지 받았는데도 브라우저가 '취소'로 알릴 때가 있어서(GitHub에서 열 번에 한 번쯤, 12/29에
  // 답을 읽는 곳을 적어 보고 알았다) 끝났다는 신호와 취소됐다는 신호를 같이 듣는다. response.finished()는 취소되면 끝나지 않는다
  const ended = new Promise<void>((resolve) => {
    const end = (request: Request) => {
      if (request === caught) resolve();
    };
    page.on('requestfinished', end);
    page.on('requestfailed', end);
  });
  await page.route('**/*', async (route) => {
    const request = route.request();
    if (caught || !isServerCall(request) || !request.postData()?.includes(contains)) {
      return route.fallback();
    }
    caught = request;
    if ((await finished) === 'cut') await route.abort('connectionreset');
    else await route.fallback();
  });
  return {
    caught: () => caught !== null,
    release: async () => {
      finish('send');
      await ended;
    },
    cut: async () => {
      finish('cut');
      await ended;
    },
  };
}

/** 화면이 서버 함수를 부르는 요청인지(Next.js는 next-action 머리글을 붙여 POST로 보낸다) */
export function isServerCall(request: Request): boolean {
  return request.method() === 'POST' && 'next-action' in request.headers();
}

/** 광고가 보인 수를 적는 요청(recordAdImpressions, 받는 값이 광고 id 목록 하나)인지. 광고가 보이면 누르지 않아도 나간다 */
export function isAdImpression(request: Request): boolean {
  return isServerCall(request) && Array.isArray(onlyArgument(request));
}

/** 화면이 저절로 묻는 네 주소(askServer, src/components/ui/ask-server.ts) */
export const ASK_PATHS = {
  hold: '/api/holds/mine',
  newNotifications: '/api/notifications/new',
  unreadCount: '/api/notifications/unread',
  ratingPrompt: '/api/ratings/prompt',
} as const;

/** 화면이 그 주소로 묻는 요청인지 */
export function isAsk(request: Request, path: string): boolean {
  return new URL(request.url()).pathname === path;
}

/** 서버 함수 요청의 받는 값이 하나뿐이면 그 값. 아니면 undefined */
function onlyArgument(request: Request): unknown {
  try {
    const args: unknown = JSON.parse(request.postData() ?? '');
    return Array.isArray(args) && args.length === 1 ? args[0] : undefined;
  } catch {
    return undefined;
  }
}
