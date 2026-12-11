// 알림 보내기 화면(A-109) 주소: 받는 사람을 정해 여는 주소

import { describe, expect, it } from 'vitest';

import { targetNotifyHref } from './format';

describe('알림 보내기 주소', () => {
  it('고객·원장님 한 사람을 정해 열거나, 정하지 않고 연다', () => {
    expect(targetNotifyHref()).toBe('/admin/notify');
    expect(targetNotifyHref({ customer: 'c-1' })).toBe('/admin/notify?customer=c-1');
    expect(targetNotifyHref({ owner: 'o-1' })).toBe('/admin/notify?owner=o-1');
  });
});
