// 화면을 모두 여는 E2E(all-screens·admin-screens)가 같이 쓴다: page.tsx 목록 만들기, 화면 하나에서 빨간 오류와 안 열린 사진 모으기

import { readdirSync, statSync } from 'node:fs';
import path from 'node:path';

import type { ConsoleMessage, Page } from '@playwright/test';

/** 폴더 아래 page.tsx가 있는 곳을 주소로 바꾼 것. 괄호 폴더는 주소에 나타나지 않는다 */
export function screenRoutes(dir: string, route = ''): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) {
      return screenRoutes(full, /^\(.*\)$/.test(name) ? route : `${route}/${name}`);
    }
    return name === 'page.tsx' ? [route || '/'] : [];
  });
}

/** 화면 하나를 열고 빨간 오류와 안 열린 사진을 모은다 */
export async function problemsOn(page: Page, url: string): Promise<string[]> {
  const problems: string[] = [];
  // 없는 파일을 부른 오류의 글에는 주소가 없어서, 어디서 났는지 같이 적는다
  const onConsole = (message: ConsoleMessage) => {
    if (message.type() !== 'error') return;
    problems.push(`Console 오류: ${message.text()} (${message.location().url})`);
  };
  const onPageError = (error: Error) => problems.push(`화면 오류: ${error.message}`);
  page.on('console', onConsole);
  page.on('pageerror', onPageError);
  try {
    await page.goto(url);
    await page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => undefined);
    // 아래쪽 사진도 불러오게 끝까지 내린 뒤 본다
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => undefined);
    const broken = await page.evaluate(() =>
      [...document.images]
        .filter((image) => image.complete && image.currentSrc !== '' && image.naturalWidth === 0)
        .map((image) => image.currentSrc),
    );
    problems.push(...broken.map((src) => `안 열린 사진: ${src}`));
  } finally {
    page.off('console', onConsole);
    page.off('pageerror', onPageError);
  }
  return problems.map((problem) => `${url} → ${problem}`);
}

/** 저장소(Supabase)의 그림. 예시 광고의 그림 파일은 테스트 DB에 없어서 투리 그림으로 대신 보여 준다(admin-manual.spec.ts와 같다) */
export function fakeStoredImages(page: Page) {
  return page.route(/\/_next\/image\?url=[^&]*storage/, (route) =>
    route.fulfill({ path: 'public/brand/sns/cover-light-1500x500.png' }),
  );
}
