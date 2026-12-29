// 화면 안내가 새 알림을 묻는 주소(#371, 3-1 공-9). 화면은 askServer(src/components/ui/ask-server.ts)로 부른다.
// 누구인지, 지금 그 계정으로 들어와 있는지, since와 account가 맞는 값인지는 서버 함수가 확인한다

import type { NextRequest } from 'next/server';

import { listMyNotificationsSince } from '@/server/notifications/inbox';
import type { NotificationAccount } from '@/server/notifications/inbox-types';

export async function GET(request: NextRequest) {
  const query = request.nextUrl.searchParams;
  const since = query.get('since') ?? '';
  const account = query.get('account') as NotificationAccount;
  return Response.json(await listMyNotificationsSince(since, account), {
    headers: { 'Cache-Control': 'no-store' },
  });
}
