// 전체 점검(A-117) 때 손님·원장님이 보는 안내 한 장. 프록시(src/proxy.ts)가 이 HTML을 503으로 바로 돌려준다.
//
// 화면 파일(page.tsx)로 만들지 않은 이유: 프록시가 화면 파일로 넘기면서 503을 주어도, 배포용 빌드는 미리 그려 둔 화면을 200으로 내보낸다.
// 200이면 검색 엔진이 점검 안내를 원래 화면의 내용으로 알 수 있다.
// 그래서 화면 부품을 쓰지 않고, globals.css의 색 이름을 쓸 수 없어 값을 여기에 적는다. 값이 달라지면 notice-page.test.ts가 실패한다.

import { KAKAO_CHANNEL_URL, SITE_NAME } from '@/lib/site';

import { type FullMaintenance, reopenMessage } from './rules';

/** 안내에 쓰는 색(이름은 src/app/globals.css의 테마 토큰) */
export const NOTICE_COLORS = {
  background: '#f3f4f6',
  foreground: 'oklch(0.145 0 0)',
  card: '#ffffff',
  border: 'oklch(0.922 0 0)',
  'muted-foreground': 'oklch(0.556 0 0)',
  kakao: '#fee500',
  'kakao-foreground': 'rgb(0 0 0 / 0.85)',
} as const;

const DEFAULT_MESSAGE = '점검하는 동안에는 예약과 매물 등록을 잠시 쉬어요.';

const STYLE = `
  * { box-sizing: border-box; margin: 0; }
  body { display: flex; min-height: 100dvh; align-items: center; justify-content: center; padding: 48px 16px;
    background: ${NOTICE_COLORS.background}; color: ${NOTICE_COLORS.foreground}; line-height: 1.5; word-break: keep-all; overflow-wrap: anywhere;
    font-family: 'Pretendard Variable', Pretendard, -apple-system, BlinkMacSystemFont, 'Apple SD Gothic Neo', 'Malgun Gothic', system-ui, sans-serif; }
  main { display: flex; flex-direction: column; gap: 32px; width: 100%; max-width: 480px; padding: 32px;
    background: ${NOTICE_COLORS.card}; border: 1px solid ${NOTICE_COLORS.border}; border-radius: 18px; box-shadow: 0 1px 3px rgb(0 0 0 / 0.1); }
  img { height: 32px; align-self: flex-start; }
  section { display: flex; flex-direction: column; gap: 12px; }
  h1 { font-size: 24px; }
  .reopen { font-size: 18px; font-weight: 600; }
  .message { white-space: pre-line; }
  .paid { font-size: 14px; color: ${NOTICE_COLORS['muted-foreground']}; }
  a { display: flex; height: 44px; align-items: center; justify-content: center; border-radius: 10px; font-weight: 500; text-decoration: none;
    background: ${NOTICE_COLORS.kakao}; color: ${NOTICE_COLORS['kakao-foreground']}; }
`;

/** 점검 안내 화면 전체(HTML). 예: "서비스 점검 중이에요 · 04:00에 다시 열어요" */
export function maintenanceNoticeHtml(full: FullMaintenance, now: Date): string {
  return `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${SITE_NAME} 서비스 점검 중</title>
<style>${STYLE}</style>
</head>
<body>
<main>
<img src="/brand/wordmark/toori-wordmark-light.svg" alt="${SITE_NAME}">
<section>
<h1>서비스 점검 중이에요</h1>
<p class="reopen">${reopenMessage(full.endsAt, now)}</p>
<p class="message">${escapeHtml(full.message ?? DEFAULT_MESSAGE)}</p>
<p class="paid">방금 결제했다면 점검이 끝난 뒤 내 예약에서 확인해 주세요.</p>
</section>
<a href="${KAKAO_CHANNEL_URL}" target="_blank" rel="noopener noreferrer">카카오톡 채널로 문의하기</a>
</main>
</body>
</html>
`;
}

/** 운영자가 쓴 문구가 태그로 읽히지 않게 글자로 바꾼다. 화면 부품(React)을 거치지 않아서 직접 한다 */
function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}
