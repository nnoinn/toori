import { describe, expect, it } from 'vitest';

import { windowsAlreadyPosted } from './already-posted';

const at = (time: string) => new Date(`2026-11-01T${time}:00+09:00`);
const range = (start: string, end: string) => ({ start: at(start), end: at(end) });
const posted = (start: string, end: string, menuIds: string[]) => ({
  ...range(start, end),
  menuIds,
});

describe('windowsAlreadyPosted: 올리려는 시간대가 이미 올라가 있는지 (SLOT-21)', () => {
  const input = { ranges: [range('11:00', '15:00')], menuIds: ['cut', 'perm'] };

  it('시간과 서비스가 똑같은 시간대가 있으면 이미 올라간 것이다. 서비스 순서는 상관없다', () => {
    expect(windowsAlreadyPosted(input, [posted('11:00', '15:00', ['perm', 'cut'])])).toBe(true);
  });

  it('시작이나 끝이 다르거나, 서비스가 하나라도 더 있거나 모자라면 아니다', () => {
    expect(windowsAlreadyPosted(input, [])).toBe(false);
    expect(windowsAlreadyPosted(input, [posted('10:30', '15:00', ['cut', 'perm'])])).toBe(false);
    expect(windowsAlreadyPosted(input, [posted('11:00', '15:30', ['cut', 'perm'])])).toBe(false);
    expect(windowsAlreadyPosted(input, [posted('11:00', '15:00', ['cut'])])).toBe(false);
    expect(windowsAlreadyPosted(input, [posted('11:00', '15:00', ['cut', 'color'])])).toBe(false);
    expect(windowsAlreadyPosted(input, [posted('11:00', '15:00', ['cut', 'perm', 'color'])])).toBe(
      false,
    );
  });

  it('시간대를 여러 개 올리면 모두 있어야 이미 올라간 것이다', () => {
    const two = { ...input, ranges: [range('11:00', '15:00'), range('17:00', '19:00')] };
    const first = posted('11:00', '15:00', ['cut', 'perm']);
    expect(windowsAlreadyPosted(two, [first])).toBe(false);
    expect(windowsAlreadyPosted(two, [first, posted('17:00', '19:00', ['cut', 'perm'])])).toBe(
      true,
    );
  });

  it('올리려는 시간대가 없으면 아니다', () => {
    expect(windowsAlreadyPosted({ ranges: [], menuIds: ['cut'] }, [])).toBe(false);
  });
});
