import { describe, expect, it } from 'vitest';

import { toDateRange, toKstRange, toRegionCode } from './list-filter';

describe('운영자 목록의 거르기 값 (#1075)', () => {
  it('기간은 한쪽만 골라도 되고, 모양이 틀리거나 없는 날짜는 거르지 않는다', () => {
    expect(toDateRange('2026-12-01', '2026-12-31')).toEqual({
      from: '2026-12-01',
      to: '2026-12-31',
    });
    expect(toDateRange('2026-12-01', undefined)).toEqual({ from: '2026-12-01', to: null });
    expect(toDateRange('', '2026-12-31')).toEqual({ from: null, to: '2026-12-31' });
    // 12월 32일, 짧게 적은 날, DB가 읽지 못하는 해
    for (const wrong of ['2026-12-32', '2026-12-1', '9999-12-31', '0001-01-01', 'x']) {
      expect(toDateRange(wrong, wrong), wrong).toEqual({ from: null, to: null });
    }
  });

  it('시작일이 끝일보다 늦으면 두 날을 바꿔서 본다. 같은 날이면 그 하루다', () => {
    expect(toDateRange('2026-12-31', '2026-12-01')).toEqual({
      from: '2026-12-01',
      to: '2026-12-31',
    });
    expect(toDateRange('2026-12-05', '2026-12-05')).toEqual({
      from: '2026-12-05',
      to: '2026-12-05',
    });
  });

  it('지역은 동네 목록에 있는 시·군·구 코드만 받는다', () => {
    expect(toRegionCode('41273')).toBe('41273');
    for (const wrong of [undefined, '', '41', '00000', '안산시 단원구']) {
      expect(toRegionCode(wrong), String(wrong)).toBeNull();
    }
  });

  it('기간은 한국 날짜 시작일 0시부터 끝일 다음 날 0시 전까지', () => {
    expect(toKstRange('2026-11-01', '2026-11-15')).toEqual({
      start: new Date('2026-11-01T00:00:00+09:00'),
      end: new Date('2026-11-16T00:00:00+09:00'),
    });
    expect(toKstRange(null, null)).toEqual({ start: null, end: null });
  });
});
