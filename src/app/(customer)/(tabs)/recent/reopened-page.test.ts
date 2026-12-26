import { describe, expect, it } from 'vitest';

import { trackReopenedPage } from './reopened-page';

// 통째로 다시 열린 매물 상세(새로 고침, 뒤로 가기)는 최근 본 매물에 다시 남기지 않는다(#1012 49번).
// 다른 탭에서 로그아웃하면 열어 둔 상세가 저절로 새로 열리는데(AUTH-25), 그때 남기면 지운 기록이 되살아난다
const X = '/slots/x';
const at = (path: string) => `https://toori.kr${path}`;

function openPage(type: string, url: string) {
  let here = new URL(url).pathname;
  const page = trackReopenedPage({ type, name: url }, () => here);
  return { ...page, goTo: (path: string) => void (here = path) };
}

describe('trackReopenedPage (다시 열린 화면인지)', () => {
  it.each(['reload', 'back_forward'])('%s로 다시 열린 화면이면 그렇다고 한다', (type) => {
    expect(openPage(type, at(X)).isReopened()).toBe(true);
  });

  it('주소로 바로 들어왔거나 링크로 연 화면은 새로 본 것이다', () => {
    expect(openPage('navigate', at(X)).isReopened()).toBe(false);
  });

  it('주소에 값이 붙어 있어도 같은 화면으로 본다', () => {
    expect(openPage('reload', at(`${X}?from=list`)).isReopened()).toBe(true);
  });

  it('새로 고친 뒤 앱 안에서 연 다른 매물은 새로 본 것이다', () => {
    const page = openPage('reload', at('/home'));
    page.goTo(X);
    expect(page.isReopened()).toBe(false);
  });

  it('다시 열린 화면을 떠났다가 앱 안에서 다시 열면 새로 본 것이다', () => {
    const page = openPage('reload', at(X));
    page.goTo('/home');
    page.leave();
    page.goTo(X);
    expect(page.isReopened()).toBe(false);
  });

  it('떠나지 않았는데 정리만 한 번 더 돌면(개발 모드) 그대로 다시 열린 화면이다', () => {
    const page = openPage('reload', at(X));
    page.leave();
    expect(page.isReopened()).toBe(true);
  });

  it('브라우저가 여는 방법이나 주소를 알려 주지 않으면 새로 본 것으로 남긴다', () => {
    expect(trackReopenedPage(undefined, () => X).isReopened()).toBe(false);
    expect(trackReopenedPage({ type: 'reload', name: 'document' }, () => X).isReopened()).toBe(
      false,
    );
  });
});
