// 운영자 문의 답변 칸: 탈퇴한 계정에는 알림이 가지 않으므로 미리 알려 준다(3-1 점검 80번, #1023)
// 보내기 전에 다시 묻는 창과 보낸 뒤는 tests/e2e/admin-inquiry-answer.spec.ts가 눌러 본다

import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';

vi.mock('@/components/ui/use-refresh', () => ({ useRefresh: () => vi.fn() }));
vi.mock('@/server/inquiries/admin', () => ({ answerInquiry: vi.fn() }));

import { AnswerForm } from './answer-form';

const render = (senderWithdrawn: boolean) =>
  renderToStaticMarkup(createElement(AnswerForm, { inquiryId: 'i-1', senderWithdrawn }));

it('탈퇴한 계정의 문의에만 알림이 가지 않는다고 적는다. 답변은 한 번뿐이라는 안내는 늘 있다', () => {
  expect(render(true)).toContain('탈퇴한 계정이라 답변해도 알림이 가지 않아요');
  expect(render(false)).not.toContain('탈퇴한 계정');
  for (const html of [render(true), render(false)]) {
    expect(html).toContain('답변은 한 번만 보낼 수 있고');
  }
});
