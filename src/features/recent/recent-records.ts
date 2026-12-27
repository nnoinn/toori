// 이 기기(localStorage)에 남기는 손님 기록 두 가지를 두는 곳과 한꺼번에 지우기: 최근 본 매물(C-212), 최근 검색어(C-210).
// 로그아웃(useSignOut)하거나 탈퇴(withdrawWithDevicePush)하면 지운다(#1012 49번, 12/26 정찬형). 같은 기기를 이어서 쓰는 사람에게
// 앞 사람이 본 매물과 찾은 말이 보이지 않게 한다. 로그인하지 않고 본 것도 같이 지운다.
// 처음 안내를 봤는지, 최근 로그인 방식, 푸시 알림 되살리기 기억 같은 다른 값은 그대로 둔다

/** 최근 본 매물을 남겨 두는 곳 */
export const RECENT_SLOTS_KEY = 'toori:recent-slots';

/** 최근 본 매물이 바뀌었다고 같은 화면의 버튼에 알리는 이벤트 이름 */
export const RECENT_SLOTS_EVENT = 'toori:recent-slots-changed';

/** 최근 검색어를 두는 곳 */
export const RECENT_SEARCH_KEY = 'toori:recent-searches';

/** 브라우저 탭(window)에서 쓰는 것만. 테스트는 가짜 탭을 넘긴다 */
type Tab = {
  readonly localStorage: Pick<Storage, 'removeItem'>;
  dispatchEvent(event: Event): boolean;
};

/** 최근 본 매물과 최근 검색어를 모두 지운다. 지우지 못해도 로그아웃·탈퇴는 그대로 끝난다 */
export function clearRecentRecords(tab: Tab = window) {
  try {
    tab.localStorage.removeItem(RECENT_SLOTS_KEY);
    tab.localStorage.removeItem(RECENT_SEARCH_KEY);
  } catch {
    // 저장소를 쓸 수 없는 브라우저에는 남긴 기록도 없다
  }
  tab.dispatchEvent(new Event(RECENT_SLOTS_EVENT));
}
