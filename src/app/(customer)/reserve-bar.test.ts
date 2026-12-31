import { describe, expect, it } from 'vitest';

import { hasReserveBar } from './reserve-bar';

const ID = '00000000-0000-4000-8000-000000000001';

describe('폰에서 [예약하기] 막대가 붙는 화면', () => {
  it('매물·시간대 상세만 맞고, 홈·샵 프로필·내 예약·내 정보는 아니다', () => {
    for (const path of [`/slots/${ID}`, `/windows/${ID}`]) expect(hasReserveBar(path)).toBe(true);
    for (const path of ['/home', '/home/list', '/home/map', `/shops/${ID}`, '/reservations', '/me'])
      expect(hasReserveBar(path)).toBe(false);
  });
});
