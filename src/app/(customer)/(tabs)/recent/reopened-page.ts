// 통째로 다시 열린 화면(새로 고침, 뒤로 가기)인지 본다. 최근 본 매물을 남길 때 쓴다(recent-recorder.tsx).
// 로그아웃하면 이 기기의 기록을 지우고, 매물 상세를 열어 둔 다른 탭은 저절로 새로 열린다(AUTH-25). 그때 상세가 매물을 다시 남기면
// 방금 지운 기록이 되살아난다. 다시 열린 상세는 처음 열었을 때 이미 남겼으므로 남기지 않아도 된다

/** 브라우저가 알려 주는, 이 문서를 연 방법과 주소(PerformanceNavigationTiming에서 쓰는 것만) */
type PageLoad = { type: string; name: string };

function reopenedPath(load: PageLoad | undefined): string | null {
  if (load?.type !== 'reload' && load?.type !== 'back_forward') return null;
  // 주소를 알려 주지 않는 브라우저에서는 새로 본 것으로 남긴다
  return URL.canParse(load.name) ? new URL(load.name).pathname : null;
}

/** 다시 열린 화면을 기억한다. currentPath: 지금 주소의 경로 */
export function trackReopenedPage(load: PageLoad | undefined, currentPath: () => string) {
  let path = reopenedPath(load);
  return {
    /** 지금 화면이 통째로 다시 열린 그 화면인지. 앱 안에서 옮겨 온 화면은 아니다 */
    isReopened: () => path !== null && path === currentPath(),
    /** 화면을 떠날 때 부른다. 그 뒤에 같은 매물을 다시 열면 새로 본 것이다 */
    leave: () => {
      if (path !== currentPath()) path = null;
    },
  };
}
