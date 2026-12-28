// 하트와 [팔로우]를 저장한 뒤, 먼저 그려 둔 화면을 맞추는 규칙(C-209, C-211, SHOW-48). 화면 없이 테스트한다.
// 화면마다 서버가 준 "지금"(serverNow)이 있어서, 그보다 나중에 저장한 것만 그 화면이 모르는 새 값이다.
// 저장한 뒤에 그린 화면은 서버 값을 그대로 쓴다(그사이 다른 기기에서 바꿨을 수 있다)

/** 이 탭에서 저장한 것 하나 */
export type SavedMark = {
  /** follow는 샵 [팔로우], interest는 매물·시간대 하트([관심 매물]) */
  kind: 'follow' | 'interest';
  /** 샵 id, 매물·시간대는 interestKey */
  id: string;
  on: boolean;
  /** 저장을 마친 서버 시각(ISO) */
  savedAt: string;
};

export type SavedMarks = readonly SavedMark[];

/** 저장한 것을 더한 새 모음. 같은 것을 여러 번 누르면 마지막 것만 남긴다 */
export function withMark(marks: SavedMarks, mark: SavedMark): SavedMarks {
  return [...marks.filter(({ kind, id }) => kind !== mark.kind || id !== mark.id), mark];
}

/** 지금 보여 줄 값. 화면을 그린 뒤에 저장했으면 저장한 값, 아니면 서버가 준 값 */
export function valueNow(
  marks: SavedMarks,
  kind: SavedMark['kind'],
  id: string,
  drawn: { on: boolean; serverNow: string },
): boolean {
  const mark = marks.find((saved) => saved.kind === kind && saved.id === id);
  return mark && mark.savedAt > drawn.serverNow ? mark.on : drawn.on;
}

/** 화면을 그린 뒤에 저장한 것이 있는지. 있으면 목록이나 수를 다시 읽는다 */
export function changedSince(
  marks: SavedMarks,
  kind: SavedMark['kind'],
  serverNow: string,
): boolean {
  return marks.some((mark) => mark.kind === kind && mark.savedAt > serverNow);
}
