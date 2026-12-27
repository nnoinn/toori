import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

import { type MenuDraftRow, type ReadMenuItem, toMenuDraft } from './menu-photo';
import { DraftRow } from './menu-photo-dialog';

// 서버 함수는 이 테스트에서 부르지 않는다(줄을 그리기만 한다)
vi.mock('./actions', () => ({ readMenuPhoto: vi.fn(), saveMenus: vi.fn() }));

const read = (value: Partial<ReadMenuItem> = {}): ReadMenuItem => ({
  name: '디자인 커트',
  price: 25000,
  priceRange: '',
  durationMinutes: 60,
  durationGuessed: false,
  serviceType: 'cut',
  note: '',
  unsure: false,
  options: [],
  ...value,
});

function draftRow(item: ReadMenuItem): MenuDraftRow {
  return toMenuDraft('hair', [item], []).rows[0];
}

function renderRow(row: MenuDraftRow) {
  return renderToStaticMarkup(
    createElement(
      'table',
      null,
      createElement(
        'tbody',
        null,
        createElement(DraftRow, {
          row,
          place: 1,
          category: 'hair',
          designers: [],
          errors: {},
          disabled: false,
          onInclude: () => {},
          onChange: () => {},
        }),
      ),
    ),
  );
}

describe('사진에서 읽은 메뉴 줄의 추가 요금 옵션', () => {
  it('추가 요금을 읽지 못한 메뉴에도 [옵션 추가]가 있어서 저장하기 전에 옵션을 적을 수 있다 (MENU-07, S-111)', () => {
    const html = renderRow(draftRow(read()));
    expect(html).toContain('aria-label="1번째 메뉴 옵션 추가"');
    // 누르기 전에는 옵션 칸을 펼치지 않는다. 메뉴가 많을 때 표가 길어지지 않게
    expect(html).not.toContain('1번째 메뉴 추가 요금');
  });

  it('추가 요금을 읽은 메뉴는 읽은 옵션이 적힌 칸을 처음부터 펼쳐 둔다', () => {
    const html = renderRow(
      draftRow(read({ options: [{ name: '어깨 아래 기장', amount: 5000, group: '기장' }] })),
    );
    expect(html).toContain('aria-label="1번째 메뉴 추가 요금"');
    expect(html).toContain('value="어깨 아래 기장"');
    expect(html).toContain('value="5,000"');
    expect(html).toContain('value="기장"');
    expect(html).not.toContain('aria-label="1번째 메뉴 옵션 추가"');
  });

  it('담지 않는 메뉴의 [옵션 추가]는 누를 수 없다', () => {
    const html = renderRow({ ...draftRow(read()), include: false });
    expect(html).toMatch(
      /<button[^>]*disabled=""[^>]*aria-label="1번째 메뉴 옵션 추가"|<button[^>]*aria-label="1번째 메뉴 옵션 추가"[^>]*disabled=""/,
    );
  });
});
