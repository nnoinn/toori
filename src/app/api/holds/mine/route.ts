// 고객 화면의 결제 중 칩·알약이 지금 내 홀딩을 묻는 주소(#363, 3-1 공-9). 화면은 askServer(src/components/ui/ask-server.ts)로 부른다.
// 누구인지는 서버 함수가 확인한다. 로그인하지 않았거나 고객 계정이 아니면 null이다

import { getMyActiveHold } from '@/server/payments/checkout';

export async function GET() {
  return Response.json(await getMyActiveHold(), { headers: { 'Cache-Control': 'no-store' } });
}
