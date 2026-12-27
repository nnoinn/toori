// 닫는 창이 화면에서 완전히 사라진 뒤에 할 일을 한다. 화면을 새로 읽는 useRefresh(use-refresh.ts)가 쓴다.
//
// 창을 닫으면서 바로 화면을 새로 읽으면, 창이 흐려지며 사라지는 동안(0.1~0.2초) 새 화면이 와서 창이 든 칸이 바뀔 때가 있다.
// 그러면 창이 사라지다 말고 툭 끊긴다. 창이 다 사라진 뒤에 읽으면 그런 일이 없다.
//
// 닫은 창이 가끔 화면에 그대로 남던 문제는 이것 때문이 아니었다. 나란한 두 칸의 key가 겹쳐서 React가 한 칸을 지우지 못한 것이라,
// key 앞에 칸 이름을 붙여 고쳤다(ERR-08, tests/config/sibling-keys.test.ts).

/** 닫으면 흐려지다가 사라지는 것: 창과 옆에서 나오는 창, 그 뒤의 어두운 바탕, 작은 상자. 메뉴(dropdown-menu)는 바로 사라져서 뺀다 */
const LAYERS = [
  'dialog-content',
  'dialog-overlay',
  'sheet-content',
  'sheet-overlay',
  'popover-content',
]
  .map((slot) => `[data-slot="${slot}"]`)
  .join(', ');

/** 창을 다시 보는 간격(밀리초) */
const CHECK_MS = 30;
/** 창을 닫으라고 한 뒤 닫히기 시작할 때까지 기다리는 시간. 지나도 열려 있으면 열어 두고 읽는 창(처리 결과를 보여 주는 창)이다 */
const CLOSE_START_MS = 60;
/** 닫히는 창이 사라지기를 기다리는 가장 긴 시간. 다른 까닭으로 남은 창 때문에 화면을 영영 새로 읽지 못하는 일을 막는다 */
const CLOSE_LIMIT_MS = 1_000;

export type AfterClosingOptions = {
  /** 열려 있는 창도 닫힐 때까지 기다린다. 사용자가 누른 것이 아니라 화면이 스스로 새로 읽을 때 쓴다 */
  waitForOpen?: boolean;
  /** 기다리다가 할 일이 없어지면(부른 화면을 떠남 등) 그만둔다. run을 부르지 않고 끝난다 */
  signal?: AbortSignal;
};

/** 화면에 보이는 창의 상태. 다른 화면으로 가면 앞 화면은 지워지지 않고 숨는데, 거기 남은 창은 세지 않는다 */
function shownStates(page: Pick<Document, 'querySelectorAll'>): (string | null)[] {
  return Array.from(page.querySelectorAll(LAYERS))
    .filter((layer) => layer.getClientRects().length > 0)
    .map((layer) => layer.getAttribute('data-state'));
}

/**
 * 닫히는 창이 모두 사라지면 run을 부른다. 떠 있는 창이 없으면 바로 부른다. 돌려준 Promise는 run을 부른 뒤에 끝난다.
 * React 상태가 아니라 화면을 직접 본다: 부른 부품이 먼저 사라져도(새 화면에서 빠진 칸) 할 일은 끝까지 한다
 */
export function afterClosing(
  run: () => void,
  { waitForOpen = false, signal }: AfterClosingOptions = {},
  page: Pick<Document, 'querySelectorAll'> = document,
): Promise<void> {
  return new Promise((resolve) => {
    const askedAt = performance.now();
    let closingAt: number | null = null;

    function check() {
      if (signal?.aborted) {
        resolve();
        return;
      }
      const now = performance.now();
      const states = shownStates(page);
      closingAt = states.includes('closed') ? (closingAt ?? now) : null;
      const closing = closingAt !== null && now - closingAt < CLOSE_LIMIT_MS;
      const open = states.includes('open') && (waitForOpen || now - askedAt < CLOSE_START_MS);
      if (closing || open) {
        setTimeout(check, CHECK_MS);
        return;
      }
      run();
      resolve();
    }

    check();
  });
}
