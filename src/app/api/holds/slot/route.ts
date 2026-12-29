// 매물 상세가 결제 중으로 보이는 동안 풀렸는지 묻는 주소(#1012, SHOW-41·SHOW-56). 화면은 askServer(src/components/ui/ask-server.ts)로 부른다.
// 누구인지와 매물 번호가 맞는 값인지는 서버 함수가 확인한다. 로그인하지 않아도 답한다

import type { NextRequest } from 'next/server';

import { checkSlotHold } from '@/app/(customer)/(tabs)/slots/[slotId]/actions';

export async function GET(request: NextRequest) {
  const slotId = request.nextUrl.searchParams.get('slotId');
  return Response.json(await checkSlotHold(slotId), { headers: { 'Cache-Control': 'no-store' } });
}
