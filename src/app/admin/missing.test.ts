import { readdirSync, readFileSync } from 'node:fs';
import { join, sep } from 'node:path';

import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({ useRouter: () => ({}) }));

import { AdminMissing, type MissingKind } from './missing';

const draw = (kind: MissingKind, heading?: string) =>
  renderToStaticMarkup(createElement(AdminMissing, { kind, heading }));

describe('운영자 상세에서 찾는 것이 없을 때 (OPS-46)', () => {
  it.each([
    ['shop', '샵을 찾을 수 없어요', '/admin/shops'],
    ['customer', '고객을 찾을 수 없어요', '/admin/users?tab=customers'],
    ['owner', '원장님을 찾을 수 없어요', '/admin/users?tab=owners'],
    ['reservation', '예약을 찾을 수 없어요', '/admin/reservations'],
    ['slot', '매물을 찾을 수 없어요', '/admin/reservations?tab=slots'],
    ['window', '시간대 매물을 찾을 수 없어요', '/admin/reservations?tab=windows'],
    ['dispute', '이의제기를 찾을 수 없어요', '/admin/disputes'],
    ['inquiry', '문의를 찾을 수 없어요', '/admin/inquiries'],
    ['notification', '알림을 찾을 수 없어요', '/admin/notifications'],
    ['settlement', '정산서를 찾을 수 없어요', '/admin/settlements'],
  ] satisfies [MissingKind, string, string][])(
    '%s: 무엇을 찾지 못했는지와 그 목록으로 가는 버튼을 보여 준다',
    (kind, title, href) => {
      const html = draw(kind);
      expect(html).toContain(`>${title}</h2>`);
      expect(html).toContain(`href="${href}"`);
      expect(html).not.toContain('<h1');
    },
  );

  it('제목을 내용과 같이 그리는 화면에서는 제목과 뒤로 가기도 그린다', () => {
    const html = draw('settlement', '샵 정산');
    expect(html).toContain('>샵 정산</h1>');
    expect(html).toContain('aria-label="뒤로 가기"');
  });
});

describe('운영자 화면 코드', () => {
  const ADMIN_DIR = join(process.cwd(), 'src/app/admin');
  const files = readdirSync(ADMIN_DIR, { recursive: true, encoding: 'utf8' })
    .map((file) => file.split(sep).join('/'))
    .filter((file) => /\.tsx?$/.test(file) && !file.includes('.test.') && file !== 'missing.tsx')
    .map((file) => ({ file, code: readFileSync(join(ADMIN_DIR, file), 'utf8') }));

  it('notFound()를 부르지 않는다(운영자 메뉴가 사라지고 손님 홈으로 가는 버튼만 남는다)', () => {
    const calls = files.filter(({ code }) => /\bnotFound\b/.test(code)).map(({ file }) => file);
    expect(calls, 'missing.tsx의 AdminMissing을 돌려주세요').toEqual([]);
  });

  it('주소에 id가 있는 화면은 모두 AdminMissing을 쓰고, 운영자인지 먼저 확인한다', () => {
    const details = files.filter(({ file }) => file.includes('[') && file.endsWith('/page.tsx'));
    expect(details.length).toBeGreaterThan(10);
    const wrong = details.filter(({ code }) => {
      const check = code.indexOf('await ensureAdminPage()');
      const missing = code.indexOf('<AdminMissing');
      return check < 0 || missing < check;
    });
    expect(wrong.map(({ file }) => file)).toEqual([]);
  });
});
