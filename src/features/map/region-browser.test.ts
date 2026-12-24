import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { RegionBrowser } from './region-browser';
import { FEATURED_REGIONS } from './regions';

const MESSAGE = '저장하지 못했어요. 잠시 후 다시 시도해 주세요';

/** 동네 버튼 하나가 든 목록 칸(li)들 */
function itemsOf(html: string): string[] {
  return html.match(/<li[^>]*>.*?<\/li>/g) ?? [];
}

describe('동네 고르기 목록(RegionBrowser)', () => {
  it('저장하지 못한 동네는 그 버튼 바로 아래에 안내를 보여 준다(긴 목록을 내린 채 눌러도 보이게, #1012)', () => {
    const [first, second] = FEATURED_REGIONS;
    const html = renderToStaticMarkup(
      createElement(RegionBrowser, {
        selectedCodes: [],
        onPick: () => undefined,
        failed: { code: second!.code, message: MESSAGE },
      }),
    );
    const items = itemsOf(html);
    const failedItem = items.find((item) => item.includes(second!.sigungu));
    expect(failedItem).toContain('role="alert"');
    expect(failedItem).toContain(MESSAGE);
    expect(items.find((item) => item.includes(first!.sigungu))).not.toContain(MESSAGE);
    expect(html.split(MESSAGE)).toHaveLength(2);
  });

  it('실패가 없으면 안내가 없다', () => {
    const html = renderToStaticMarkup(
      createElement(RegionBrowser, { selectedCodes: [], onPick: () => undefined }),
    );
    expect(html).not.toContain('role="alert"');
  });
});
