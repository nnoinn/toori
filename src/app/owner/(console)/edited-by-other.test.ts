import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { EDITED_BY_OTHER } from './edited-by-other';
import { RefreshIconButton } from './refresh-icon-button';

// 샵 정보·메뉴·매물·시간대 할인율 수정이 같이 쓴다. 누가 바꿨는지는 적지 않고 할 일만 적는다(12/31 nnoinn, #1209)
describe('다른 사람이 먼저 바꿨을 때의 안내 (SLOT-19, MEMBER-25)', () => {
  it('할 일만 한 줄로 알린다', () => {
    expect(EDITED_BY_OTHER.message).toBe('새로고침한 뒤 다시 입력해 주세요');
  });

  it('옆의 버튼은 글자 없이 새로고침 아이콘이고, 화면을 읽어 주는 프로그램에는 이름이 있다', () => {
    const html = renderToStaticMarkup(createElement(RefreshIconButton, { onClick: () => {} }));
    expect(html).toContain('aria-label="새로고침"');
    expect(html).toContain('type="button"');
    expect(html).toContain('<svg');
    expect(html.replace(/<[^>]+>/g, '')).toBe('');
  });
});
