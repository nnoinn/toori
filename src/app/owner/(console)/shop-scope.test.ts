import { expect, it } from 'vitest';

import { canManageSlots } from './shop-scope';

it('매물 등록·수정·마감 버튼은 그 화면을 열 때까지 원장님에게만 보인다 (S-415)', () => {
  expect(canManageSlots('owner')).toBe(true);
  expect(canManageSlots('manager')).toBe(false);
  expect(canManageSlots('designer')).toBe(false);
});
