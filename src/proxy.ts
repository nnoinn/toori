import { type NextRequest, NextResponse } from 'next/server';

import { decideSiteLock, NOINDEX_HEADER, SITE_ACCESS_COOKIE, siteLockCode } from '@/lib/site-lock';
import { ACCOUNT_MODE_COOKIE, parseAccountMode } from '@/server/auth/account-mode';
import { decideProxy, isServerAction } from '@/server/auth/proxy-rules';
import { fullMaintenanceAnswer, isApiPath } from '@/server/maintenance/full-rules';
import { getFullMaintenance } from '@/server/maintenance/full-status';
import { maintenanceNoticeHtml } from '@/server/maintenance/notice-page';
import { maintenanceMessage, retryAfterSeconds } from '@/server/maintenance/rules';
import { MAINTENANCE_ERROR_CODE } from '@/server/maintenance/status';
import { refreshSession } from '@/server/supabase/proxy-session';

// 화면 접근 1차 확인(로그인 세션과 account_mode 쿠키만 본다, #47 3장). Next.js 16의 proxy(예전 이름 middleware)다.
// 모든 화면에서 로그인 세션을 먼저 갱신한다. 그래야 Server Component가 만료되지 않은 세션을 읽는다.
// 2차 확인은 화면의 ensure…Page()와 서버 함수의 require…()가 DB를 보고 한다. proxy만 믿지 않는다.
// 버튼이 서버 함수를 부른 요청은 1차 확인에서 돌려보내지 않는다. 함수가 막고 왜 안 되는지 알려 준다(AUTH-35)
// 그보다 먼저 팀 접속 코드 잠금(#303)을 본다. 코드 없이 들어온 요청은 로그인 세션 갱신(Supabase)까지 가지 않는다.
// 그다음 전체 점검(A-117)을 본다. 로그인 세션 갱신보다 먼저라서 Supabase가 점검 중이어도 안내 화면이 나온다.
export async function proxy(request: NextRequest) {
  // /api는 전체 점검만 본다. 팀 접속 코드 잠금과 로그인 세션은 지금처럼 주소마다 각자 처리한다
  if (isApiPath(request.nextUrl.pathname)) {
    return (await answerFullMaintenance(request)) ?? NextResponse.next();
  }

  const code = siteLockCode();
  // 잠금 중에는 모든 화면을 검색에 나오지 않게 한다
  const finish = <T extends NextResponse>(res: T): T => {
    if (code !== null) res.headers.set(NOINDEX_HEADER.name, NOINDEX_HEADER.value);
    return res;
  };

  const lock = decideSiteLock({
    code,
    accessCookie: request.cookies.get(SITE_ACCESS_COOKIE)?.value,
    method: request.method,
    pathname: request.nextUrl.pathname,
    search: request.nextUrl.search,
  });
  if (lock.type === 'lock_screen') return finish(NextResponse.next());
  if (lock.type === 'redirect') return finish(NextResponse.redirect(new URL(lock.to, request.url)));

  const maintenance = await answerFullMaintenance(request);
  if (maintenance) return finish(maintenance);

  const { response, userId, unchecked } = await refreshSession(request);
  const decision = decideProxy({
    pathname: request.nextUrl.pathname,
    search: request.nextUrl.search,
    // 로그인 서버가 답하지 않아 확인하지 못했으면 로그인 화면으로 보내지 않는다(거기서도 로그인할 수 없다).
    // 화면이 2차 확인에서 막고 오류 화면을 보여 준다(LOGIN_UNCHECKED, 3-1 공-6)
    loggedIn: userId !== null || unchecked,
    mode: parseAccountMode(request.cookies.get(ACCOUNT_MODE_COOKIE)?.value),
    serverAction: isServerAction(request),
  });
  if (decision.type === 'next') return finish(response);

  const blocked =
    decision.type === 'redirect'
      ? NextResponse.redirect(new URL(decision.to, request.url))
      : NextResponse.rewrite(new URL('/404', request.url), { status: 404 });
  // 갱신된 로그인 쿠키를 다른 곳으로 보낼 때도 잃지 않게 옮긴다
  for (const cookie of response.cookies.getAll()) blocked.cookies.set(cookie);
  return finish(blocked);
}

/** 전체 점검(A-117) 중이면 이 요청의 답, 막지 않으면 null. 막은 답은 모두 503이고 다시 시도할 때(Retry-After)를 알린다 */
async function answerFullMaintenance(request: NextRequest): Promise<NextResponse | null> {
  const { pathname, search } = request.nextUrl;
  const answer = fullMaintenanceAnswer({
    pathname,
    search,
    method: request.method,
    accept: request.headers.get('accept'),
    serverAction: request.headers.has('next-action'),
  });
  // 늘 열어 두는 주소는 점검 표도 읽지 않는다. DB가 느려도 운영자 화면 앞에서 기다리지 않게
  if (answer === 'open') return null;

  const now = new Date();
  const full = await getFullMaintenance(now);
  if (!full) return null;

  const status = 503;
  const headers = {
    'Retry-After': String(retryAfterSeconds(full.endsAt, now)),
    // 점검이 끝난 뒤에도 브라우저가 기억한 안내를 보여 주지 않게 한다
    'Cache-Control': 'no-store',
  };
  if (answer !== 'page') {
    const pause = { mode: 'full', upcoming: false, endsAt: full.endsAt } as const;
    const message = maintenanceMessage(pause, now);
    if (answer === 'json') {
      const error = { code: MAINTENANCE_ERROR_CODE, message };
      return NextResponse.json({ ok: false, error }, { status, headers });
    }
    // charset을 붙이면 Next.js가 글자를 버리고 자기 문구를 넘긴다(server-action-reducer.js가 'text/plain'과 똑같은지 본다)
    return new NextResponse(message, {
      status,
      headers: { ...headers, 'Content-Type': 'text/plain' },
    });
  }
  // 주소는 그대로 두고 안내만 보여 준다. 끝난 뒤 새로고침하면 보던 화면이 열린다
  return new NextResponse(maintenanceNoticeHtml(full, now), {
    status,
    headers: { ...headers, 'Content-Type': 'text/html; charset=utf-8' },
  });
}

export const config = {
  matcher: [
    // 정적 파일·이미지·서비스 워커·매니페스트와 /api는 빼고 모든 화면에서 돈다
    '/((?!api/|_next/static|_next/image|favicon.ico|sw.js|manifest.webmanifest|.*\\.(?:png|jpg|jpeg|gif|svg|webp|ico)$).*)',
    // /api는 전체 점검 때 막으려고 돈다(A-117). PG 결제 웹훅은 늘 받아야 하고 예약 작업은 스스로 쉬어서 아예 거치지 않는다
    '/api/((?!webhooks/|cron/).*)',
  ],
};
