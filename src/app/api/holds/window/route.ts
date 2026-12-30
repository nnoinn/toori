// 시간대 상세에서 빠져 있는 시각이 풀렸는지 묻는 주소(#1012, SHOW-41·SHOW-56). 화면은 askServer(src/components/ui/ask-server.ts)로 부른다.
// 결제 중이던 매물들은 쉼표로 이어 받는다. 누구인지와 번호가 맞는 값인지는 서버 함수가 확인한다. 로그인하지 않아도 답한다

import type { NextRequest } from 'next/server';

import { checkWindowHolds } from '@/app/(customer)/(tabs)/windows/[windowId]/actions';

export async function GET(request: NextRequest) {
  const query = request.nextUrl.searchParams;
  const windowId = query.get('windowId');
  const payingSlotIds = query.get('payingSlotIds')?.split(',');
  return Response.json(await checkWindowHolds({ windowId, payingSlotIds }), {
    headers: { 'Cache-Control': 'no-store' },
  });
}
