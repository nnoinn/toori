type ServerAction = (...args: never[]) => Promise<unknown>;

/**
 * 서버 함수를 이 틀을 쓰는 모든 화면에 붙여 둔다. 화면에는 아무것도 그리지 않는다 (#1012 손-8).
 * 서버 함수는 한 번에 하나씩 나간다. 목록을 불러오는 동안 고른 동네는 그 답을 기다리다가, 그사이 매물로 들어가면 매물 화면에서 나간다.
 * 나간 화면에 없는 서버 함수는 Next.js가 그 함수가 있는 화면으로 넘겨서 부르는데, 넘겨받은 답에서는 쿠키를 뺀다.
 * 답은 성공인데 고른 동네가 저장되지 않았다. [로그아웃]을 누르고 바로 다른 메뉴로 가면 로그인이 그대로 남기도 했다(AUTH-31).
 * 그래서 쿠키를 쓰거나 지우면서 화면을 옮긴 뒤에 나갈 수 있는 함수는 여기에 붙인다
 */
export function AttachActions({ actions }: { actions: readonly ServerAction[] }) {
  // 빌드가 쓰지 않는 함수로 보고 빼지 않게 받아만 둔다
  void actions;
  return null;
}
