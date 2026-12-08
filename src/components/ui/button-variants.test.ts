import { describe, expect, it } from 'vitest';

import { buttonVariants } from './button';

// 버튼 모양 class를 Button 없이 링크(Link) 등에 바로 쓸 때도 Button과 같게 보여야 한다
describe('buttonVariants', () => {
  it('링크에 바로 써도 바깥선(outline) 테두리 색이 투명으로 덮이지 않는다', () => {
    const classes = buttonVariants({ variant: 'outline' }).split(' ');
    expect(classes).toContain('border-border');
    expect(classes).not.toContain('border-transparent');
  });

  it('기본 모양은 테두리를 투명으로 둔다', () => {
    expect(buttonVariants().split(' ')).toContain('border-transparent');
  });

  it('밖에서 준 class가 같은 종류의 기본 class를 바꾼다', () => {
    const classes = buttonVariants({ variant: 'outline', className: 'h-10' }).split(' ');
    expect(classes).toContain('h-10');
    expect(classes).not.toContain('h-8');
  });
});
