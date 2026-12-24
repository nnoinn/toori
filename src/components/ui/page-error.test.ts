// 오류 화면 내용(PageError)과 결제 화면의 안내 문구 (3-1, 12/24)

import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { isPaymentPath, PAYMENT_ERROR_DESCRIPTION } from '@/app/(customer)/(focus)/payment-error';

import { PageError } from './page-error';

const render = (description?: string) =>
  renderToStaticMarkup(
    createElement(PageError, {
      retry: () => {},
      description,
      links: [{ href: '/home', label: '홈으로' }],
    }),
  );

describe('PageError', () => {
  it('무엇이 안 됐는지, 다시 시도, 돌아갈 곳을 보여 준다', () => {
    const shown = render();
    expect(shown).toContain('role="alert"');
    expect(shown).toMatch(/<h1[^>]*>화면을 불러오지 못했어요<\/h1>/);
    expect(shown).toContain('인터넷 연결을 확인하고 잠시 후 다시 시도해 주세요.');
    expect(shown).toMatch(/<button[^>]*>다시 시도<\/button>/);
    expect(shown).toMatch(/<a[^>]*href="\/home"[^>]*>홈으로<\/a>/);
  });

  it('안내 문구를 바꿀 수 있다', () => {
    const shown = render(PAYMENT_ERROR_DESCRIPTION);
    expect(shown).toContain('다시 결제하지 말고 내 예약에서 먼저 확인해 주세요');
    expect(shown).not.toContain('인터넷 연결을');
  });
});

describe('isPaymentPath', () => {
  it.each(['/checkout/3f2a', '/payment/result', '/payment'])(
    '%s: 결제가 끝났을 수도 있어서 내 예약부터 보게 한다',
    (path) => {
      expect(isPaymentPath(path)).toBe(true);
    },
  );

  it.each(['/login', '/join', '/restore', '/me/inquiries/new', '/payments', '/home/checkout'])(
    '%s: 결제 화면이 아니다',
    (path) => {
      expect(isPaymentPath(path)).toBe(false);
    },
  );
});
