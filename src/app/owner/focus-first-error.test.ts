import { describe, expect, it, vi } from 'vitest';

import { focusFirstError } from './focus-first-error';

// 화면 없이 도는 테스트라 폼과 칸은 쓰는 함수만 가진 가짜로 둔다. 진짜 화면은 owner-menu-errors.spec.ts(E2E)가 본다
const fakeForm = (field: unknown) => {
  const querySelector = vi.fn(() => field);
  return { form: { querySelector } as unknown as HTMLElement, querySelector };
};

describe('focusFirstError: 저장이 막히면 처음 틀린 칸으로 옮긴다 (MENU-15, MENU-16)', () => {
  it('틀린 칸을 화면 가운데로 옮기고 그 칸에 초점을 둔다', () => {
    const field = { scrollIntoView: vi.fn(), focus: vi.fn() };
    const { form, querySelector } = fakeForm(field);
    focusFirstError(form);
    expect(querySelector).toHaveBeenCalledWith('[aria-invalid="true"]');
    expect(field.scrollIntoView).toHaveBeenCalledWith({ behavior: 'smooth', block: 'center' });
    // 초점이 화면을 한 번 더 움직이면 가운데로 옮긴 것이 흐트러진다
    expect(field.focus).toHaveBeenCalledWith({ preventScroll: true });
  });

  it('틀린 칸이 없거나 폼이 아직 없으면 아무것도 하지 않는다', () => {
    expect(() => focusFirstError(fakeForm(null).form)).not.toThrow();
    expect(() => focusFirstError(null)).not.toThrow();
  });
});
