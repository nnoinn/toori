import { describe, expect, it } from 'vitest';

import { changedSince, type SavedMark, type SavedMarks, valueNow, withMark } from './saved-marks';

// 하트와 [팔로우]를 저장한 뒤, 먼저 그려 둔 화면을 맞추는 규칙(C-209, C-211, SHOW-48).
// 화면은 서버가 준 "지금"(serverNow)에 그린 것이고, 그보다 나중에 저장한 것만 화면이 모르는 새 값이다

const at = (seconds: number) => new Date(Date.UTC(2026, 11, 27, 3, 0, seconds)).toISOString();
const follow = (id: string, on: boolean, seconds: number): SavedMark => ({
  kind: 'follow',
  id,
  on,
  savedAt: at(seconds),
});
const saved = (...marks: SavedMark[]) => marks.reduce<SavedMarks>(withMark, []);

describe('[팔로우]가 보여 줄 값', () => {
  const shown = (marks: SavedMarks, on: boolean, drawnAt: number) =>
    valueNow(marks, 'follow', 'shop-1', { on, serverNow: at(drawnAt) });

  it('화면을 그린 뒤에 저장했으면 저장한 값이다(매물 상세 → 샵 프로필에서 팔로우 → 뒤로)', () => {
    expect(shown(saved(follow('shop-1', true, 20)), false, 10)).toBe(true);
    expect(shown(saved(follow('shop-1', false, 20)), true, 10)).toBe(false);
  });

  it('저장한 뒤에 그린 화면이면 서버 값이다(그사이 다른 기기에서 바꿨을 수 있다)', () => {
    expect(shown(saved(follow('shop-1', true, 20)), false, 30)).toBe(false);
    // 저장을 마친 바로 그 시각에 그린 화면은 저장한 것을 읽었다
    expect(shown(saved(follow('shop-1', true, 20)), false, 20)).toBe(false);
  });

  it('여러 번 누르면 마지막에 저장한 값이고, 다른 샵이나 매물 하트와 섞이지 않는다', () => {
    const marks = saved(
      follow('shop-1', true, 20),
      follow('shop-2', true, 21),
      follow('shop-1', false, 22),
      { kind: 'interest', id: 'shop-1', on: true, savedAt: at(23) },
    );
    expect(shown(marks, true, 10)).toBe(false);
    expect(valueNow(marks, 'follow', 'shop-2', { on: false, serverNow: at(10) })).toBe(true);
    expect(valueNow(marks, 'follow', 'shop-3', { on: true, serverNow: at(10) })).toBe(true);
  });
});

describe('목록이나 수를 다시 읽어야 하는지', () => {
  const marks = saved({ kind: 'interest', id: 'slot-1', on: false, savedAt: at(20) });

  it('화면을 그린 뒤에 저장한 것이 있을 때만 다시 읽는다', () => {
    expect(changedSince(marks, 'interest', at(10))).toBe(true);
    expect(changedSince(marks, 'interest', at(20))).toBe(false);
    expect(changedSince(marks, 'interest', at(30))).toBe(false);
    expect(changedSince([], 'interest', at(10))).toBe(false);
  });

  it('하트를 눌렀다고 팔로우한 샵을 다시 읽지 않는다', () => {
    expect(changedSince(marks, 'follow', at(10))).toBe(false);
  });
});
