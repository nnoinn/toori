// 가입 화면(C-104) 그리기를 서버가 그린 HTML로 본다(#1012 48번)

import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

import { AGREEMENT_ITEMS } from './agreements';
import { JoinForm } from './join-form';

vi.mock('next/navigation', () => ({ unstable_rethrow: vi.fn(), useRouter: () => ({}) }));
vi.mock('@/server/auth/customer-account', () => ({ createCustomerAccount: vi.fn() }));

describe('JoinForm', () => {
  it('갔다가 돌아왔을 때 브라우저가 동의 칸의 체크만 되살리지 않게 한다(켜져 보이는데 실제로는 동의하지 않은 상태가 된다)', () => {
    const shown = renderToStaticMarkup(createElement(JoinForm, { next: '/' }));
    const checks = shown.match(/<input[^>]*type="checkbox"[^>]*>/g) ?? [];
    // '전체 동의'와 항목마다 하나씩
    expect(checks).toHaveLength(AGREEMENT_ITEMS.length + 1);
    for (const check of checks) expect(check).toMatch(/autocomplete="off"/i);
  });
});
