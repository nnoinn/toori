// 광고성 알림 표시와 알아보기 (NOTI-29, 정보통신망법 50조: 제목에 (광고) 표시, 밤 9시~아침 8시 전송 금지).

import { describe, expect, it } from 'vitest';

import { adTitle, isAdNotification } from './ad';

describe('광고성 알림', () => {
  it('제목 앞에 (광고)를 붙인다', () => {
    expect(adTitle('투리 · 새 매물')).toBe('(광고) 투리 · 새 매물');
  });

  it('ad 표시가 있거나, 표시가 없던 예전 알림이어도 제목이 (광고)로 시작하면 광고성이다', () => {
    expect(isAdNotification({ title: '제목', ad: true })).toBe(true);
    expect(isAdNotification({ title: adTitle('조건에 맞는 매물') })).toBe(true);
  });

  it('그 밖의 알림과 모양이 다른 값은 광고성이 아니다', () => {
    for (const payload of [
      { title: '예약이 확정됐어요' },
      { title: '제목에 (광고)가 중간에 있음' },
      { title: '제목', ad: false },
      { title: 1 },
      {},
      null,
      '(광고) 글자',
    ]) {
      expect([payload, isAdNotification(payload)]).toEqual([payload, false]);
    }
  });
});
