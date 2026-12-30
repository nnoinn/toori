// 회원 목록 표의 체크 칸(A-109 ③): 누구를 고를 수 있는지. 누르는 동작은 row-checks-rules.test.ts, 보내기는 target-notify 테스트가 본다
// 기댓값의 근거: docs/stage3-spec.md A-109(🟡 회원 목록에서 체크 칸으로 여러 계정을 골라 보낸다), 12/23 계획(탈퇴한 회원은 고를 수 없다)

import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/server/target-notify/admin', () => ({
  previewTargetNotification: vi.fn(),
  sendTargetNotification: vi.fn(),
}));

vi.mock('./pick-actions', () => ({ pickAllUsers: vi.fn() }));

import { UserCheckTable, type UserTableRow } from './user-check-table';

function row(name: string, patch: Partial<UserTableRow> = {}): UserTableRow {
  return {
    id: name,
    name,
    href: `/admin/users/customers/${name}`,
    checkable: true,
    cells: createElement('td', null, name),
    ...patch,
  };
}

function render(rows: UserTableRow[], pickable = rows.filter((user) => user.checkable).length) {
  return renderToStaticMarkup(
    createElement(UserCheckTable, {
      audience: 'owner',
      head: createElement('th', null, '이름'),
      rows,
      pickable,
      search: { query: '', from: null, to: null, account: null, shop: null, region: null },
      minWidth: '',
    }),
  );
}

describe('회원 목록 체크 칸', () => {
  it('이용 중인 회원 줄에만 체크 칸이 있다. 탈퇴한 회원은 줄만 보인다', () => {
    const html = render([row('이용중'), row('탈퇴함', { checkable: false })]);
    expect(html).toContain('aria-label="이용중 고르기"');
    expect(html).toContain('탈퇴함');
    expect(html).not.toContain('aria-label="탈퇴함 고르기"');
  });

  it('탈퇴한 회원까지 줄마다 [상세]가 있다(#1075)', () => {
    const html = render([row('이용중'), row('탈퇴함', { checkable: false })]);
    expect(html).toContain('aria-label="이용중 상세"');
    expect(html).toContain('aria-label="탈퇴함 상세"');
  });

  it('머리 줄 체크 칸은 이 쪽의 사람 수가 아니라 모든 쪽에서 고를 수 있는 사람 수를 알려준다(12/23 nnoinn)', () => {
    expect(render([row('이용중')], 1312)).toContain('aria-label="원장님 1,312명 모두 고르기"');
  });

  it('고를 수 있는 회원이 없으면 모두 고르기 칸이 꺼진다', () => {
    const all = (html: string) => html.match(/<input[^>]*명 모두 고르기[^>]*>/)?.[0];
    expect(all(render([row('탈퇴함', { checkable: false })]))).toContain('disabled=""');
    expect(all(render([row('이용중')]))).not.toContain('disabled=""');
  });
});
