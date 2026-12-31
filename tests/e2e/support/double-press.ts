import { expect, type Locator, type Page, type Route } from '@playwright/test';

import { isAdImpression, isServerCall } from './server-calls';

/** 빠르게 두 번 누를 때 첫 번째와 두 번째 사이 */
const GAP_MS = 100;
/** 느린 인터넷에서 답이 오기까지. 두 번째 누름과 "하는 중" 글자를 볼 만큼 길다 */
const SLOW_MS = 1_500;

/** 사람이 빠르게 두 번 누르듯 누른다. 첫 번째 뒤에 버튼이 바뀌거나 잠겨도 두 번째는 같은 자리를 누른다 */
export async function pressTwice(page: Page, button: Locator) {
  await expect(button).toBeEnabled();
  await button.hover();
  await press(page, 1);
  await page.waitForTimeout(GAP_MS);
  await press(page, 2);
}

/**
 * 빠르게 두 번 누른 두 번째만 이 버튼에 닿은 것처럼 누른다. 첫 번째를 누른 뒤 단계가 바뀌어 새로 나온 버튼에 쓴다.
 * 답이 언제 오는지, 새 버튼이 정확히 어디에 나오는지에 따라 결과가 달라지지 않게 이 버튼 위에서 누른다
 */
export async function pressSecond(page: Page, button: Locator) {
  await expect(button).toBeEnabled();
  await button.hover();
  await press(page, 2);
}

/** 브라우저는 이어서 누른 횟수(clickCount)를 화면에 event.detail로 준다 */
async function press(page: Page, clickCount: number) {
  await page.mouse.down({ clickCount });
  await page.mouse.up({ clickCount });
}

/**
 * 지금부터 화면이 부르는 서버 함수를 세고, 답을 늦춘다(느린 인터넷). 광고가 보인 수처럼 누르지 않아도 나가는 것은 세지 않는다.
 * cut이면 서버에 보내지 않고 끊어서 아무것도 저장되지 않게 한다. 되돌리기 어려운 처리(노쇼·취소)에서 몇 번 보냈는지만 볼 때 쓴다
 */
export async function slowServerCalls(page: Page, { cut = false }: { cut?: boolean } = {}) {
  let sent = 0;
  const slowDown = async (route: Route) => {
    const request = route.request();
    if (!isServerCall(request) || isAdImpression(request)) return route.fallback();
    sent += 1;
    await new Promise((resolve) => setTimeout(resolve, SLOW_MS));
    if (cut) await route.abort('connectionreset');
    else await route.fallback();
  };
  await page.route('**/*', slowDown);
  return { sent: () => sent, stop: () => page.unroute('**/*', slowDown) };
}
