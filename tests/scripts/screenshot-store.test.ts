// PR 사진 보관함(scripts/screenshot-store.mjs)이 꽉 차도 사진 올리기가 멈추지 않는지(#1043),
// 고치기 전과 고친 후 사진이 한 장씩 원래 크기로 놓이는지(12/29 nnoinn) 확인한다.
import { describe, expect, it } from 'vitest';

import {
  imagesMarkdown,
  isStoreFull,
  latestStore,
  nextStore,
} from '../../scripts/screenshot-store.mjs';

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

describe('imagesMarkdown', () => {
  const image = (file: string) => ({ file, markdown: `![${file}](주소)` });

  it('이름이 짝인 사진은 고치기 전, 고친 후 차례로 한 장씩 놓는다. 올린 차례가 바뀌어도 같다', () => {
    const pair = [image('owner-before.png'), image('owner.png')];
    const stacked =
      '**고치기 전**\n\n![owner-before.png](주소)\n\n**고친 후**\n\n![owner.png](주소)';
    expect(imagesMarkdown(pair)).toBe(stacked);
    expect(imagesMarkdown(pair.toReversed())).toBe(stacked);
  });

  it('사진을 표에 넣지 않는다. 칸이 좁아 사진이 작아진다', () => {
    const pairs = ['a-before.png', 'a.png', 'b-before.png', 'b.png'].map(image);
    expect(imagesMarkdown(pairs)).not.toContain('|');
  });

  it('짝이 없는 사진은 한 장씩 놓고, 사진은 하나도 빠지지 않는다', () => {
    expect(
      imagesMarkdown(['new.png', 'C:/사진/old-before.png', 'me-before.jpg', 'me.png'].map(image)),
    ).toBe(
      [
        '![new.png](주소)',
        '![C:/사진/old-before.png](주소)',
        '**고치기 전**\n\n![me-before.jpg](주소)\n\n**고친 후**\n\n![me.png](주소)',
      ].join('\n\n'),
    );
  });
});
