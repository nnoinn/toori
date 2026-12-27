import type { Page } from '@playwright/test';

/** 결과를 받지 못했을 때의 안내(ERR-05). src/app/owner/result-unknown.ts와 같은 문구 */
export const LOST_REPLY = '결과를 받지 못했어요. 연결을 확인하고 다시 눌러 주세요';

/** 그 화면(주소의 경로)에서 부르는 다음 저장은 서버에서 끝나게 두고 답만 끊는다 */
export async function loseNextReply(page: Page, path: string): Promise<void> {
  let lost = false;
  await page.route(
    (url) => url.pathname === path,
    async (route) => {
      if (lost || route.request().method() !== 'POST') return route.fallback();
      lost = true;
      await route.fetch();
      await route.abort();
    },
  );
}
