// 끝날 즈음 별점 창이 물어볼 예약을 묻는 주소(C-508, 3-1 공-9). 화면은 askServer(src/components/ui/ask-server.ts)로 부른다.
// 누구인지는 서버 함수가 확인한다. 로그인하지 않았거나 고객 계정이 아니면 null이다

import { getRatingPrompt } from '@/server/ratings/actions';

export async function GET() {
  return Response.json(await getRatingPrompt(), { headers: { 'Cache-Control': 'no-store' } });
}
