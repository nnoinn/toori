// 광고를 누르면 오는 주소 (A-110, 연결 27 #751). 누른 수를 1 더하고 운영자가 넣은 https 주소로 보낸다.
// 로그인 없이 누르는 주소다. 끝났거나 꺼진 광고는 세지 않고 투리 첫 화면으로 보낸다(followAdClick).

import { type NextRequest, NextResponse } from 'next/server';

import { followAdClick } from '@/server/ads/click';

export async function GET(request: NextRequest, ctx: RouteContext<'/api/ads/[adId]/click'>) {
  const { adId } = await ctx.params;
  const to = await followAdClick(adId);
  const response = NextResponse.redirect(new URL(to, request.url), 302);
  response.headers.set('Cache-Control', 'no-store');
  return response;
}
