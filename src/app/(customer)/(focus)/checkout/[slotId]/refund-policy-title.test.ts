// 예약 확인의 '환불 규정' 칸 제목(손 점검 30번). 서버에서 그린 HTML로 본다. 화면을 열어 둔 사이 붙는 것은 E2E(time-passing.spec.ts)가 본다

import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { NON_REFUNDABLE_WITHIN_HOURS } from '@/server/policy';

import { RefundPolicyTitle } from './refund-policy-title';

const START = '2026-12-26T15:00:00+09:00';

/** 시작까지 left(ms) 남았을 때 그린 HTML */
const html = (left: number) =>
  renderToStaticMarkup(
    createElement(RefundPolicyTitle, {
      startAt: START,
      serverNow: new Date(Date.parse(START) - left).toISOString(),
    }),
  );

describe('예약 확인의 환불 규정 칸 제목 (C-402, C-308)', () => {
  const SIX_HOURS = NON_REFUNDABLE_WITHIN_HOURS * 60 * 60 * 1000;

  it('시작까지 6시간 미만이면 동의하기 전에 알 수 있게 환불 불가를 붙인다', () => {
    expect(html(SIX_HOURS - 1)).toContain('환불 규정');
    expect(html(SIX_HOURS - 1)).toContain('환불 불가');
  });

  it('6시간 이상 남았으면 제목만 보인다', () => {
    expect(html(SIX_HOURS)).toContain('환불 규정');
    expect(html(SIX_HOURS)).not.toContain('환불 불가');
  });
});
