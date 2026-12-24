// PR 사진 보관함(scripts/screenshot-store.mjs)이 꽉 차도 사진 올리기가 멈추지 않는지 확인한다(#1043).
import { describe, expect, it } from 'vitest';

import { isStoreFull, latestStore, nextStore } from '../../scripts/screenshot-store.mjs';

describe('latestStore', () => {
  it('번호가 가장 큰 보관함에 올린다. 목록 순서나 다른 릴리스는 보지 않는다', () => {
    expect(latestStore(['manual-screens', 'pr-screenshots'])).toBe('pr-screenshots');
    expect(latestStore(['pr-screenshots-2', 'manual-screens', 'pr-screenshots'])).toBe(
      'pr-screenshots-2',
    );
  });

  it('두 자리 번호도 글자가 아니라 숫자로 견준다', () => {
    expect(latestStore(['pr-screenshots-9', 'pr-screenshots-10', 'pr-screenshots'])).toBe(
      'pr-screenshots-10',
    );
  });

  it('이름이 비슷한 다른 릴리스는 보관함으로 보지 않는다', () => {
    expect(latestStore(['pr-screenshots', 'pr-screenshots-old', 'old-pr-screenshots-7'])).toBe(
      'pr-screenshots',
    );
  });
});

describe('nextStore', () => {
  it('꽉 찬 보관함의 다음 번호를 준다', () => {
    expect(nextStore('pr-screenshots')).toBe('pr-screenshots-2');
    expect(nextStore('pr-screenshots-9')).toBe('pr-screenshots-10');
  });
});

describe('isStoreFull', () => {
  it('파일이 1,000개라 막힌 오류만 꽉 찬 것으로 본다', () => {
    expect(
      isStoreFull('HTTP 422: Validation Failed\nfile_count limited to 1000 assets per release'),
    ).toBe(true);
    expect(isStoreFull('HTTP 401: Bad credentials')).toBe(false);
    expect(isStoreFull('error connecting to api.github.com')).toBe(false);
  });
});
