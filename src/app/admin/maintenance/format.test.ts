// 운영자 [서비스 점검] 화면 이름표 (A-117).

import { describe, expect, it } from 'vitest';

import { MAINTENANCE_MODES } from '@/db/schema';

import {
  MAINTENANCE_MODE_LABELS,
  MAINTENANCE_MODE_OPTIONS,
  maintenanceHref,
  maintenanceMessageLabel,
  maintenancePeriodLabel,
} from './format';

const kst = (text: string) => new Date(`2026-12-${text}+09:00`);

describe('서비스 점검 화면 이름표', () => {
  it('고르기 칸과 이름표에 DB의 점검 종류가 빠짐없이 있다', () => {
    expect(MAINTENANCE_MODE_OPTIONS.map((option) => option.value)).toEqual([...MAINTENANCE_MODES]);
    expect(Object.keys(MAINTENANCE_MODE_LABELS)).toEqual([...MAINTENANCE_MODES]);
  });

  it('점검 시각은 요일을 붙이고, 다음 날에 끝나면 (익일)을 붙인다', () => {
    expect(maintenancePeriodLabel({ startsAt: kst('20T02:00'), endsAt: kst('20T04:00') })).toBe(
      '12/20(일) 02:00 ~ 04:00',
    );
    expect(maintenancePeriodLabel({ startsAt: kst('20T23:00'), endsAt: kst('21T01:00') })).toBe(
      '12/20(일) 23:00 ~ 01:00(익일)',
    );
  });

  it('안내 문구를 비웠으면 전체 점검은 기본 문구, 결제만 멈춤은 나오는 곳이 없어 -다', () => {
    expect(maintenanceMessageLabel({ mode: 'full', message: '서버를 옮겨요' })).toBe(
      '서버를 옮겨요',
    );
    expect(maintenanceMessageLabel({ mode: 'full', message: null })).toBe('기본 문구');
    expect(maintenanceMessageLabel({ mode: 'payments_only', message: null })).toBe('-');
  });

  it('기록 주소는 1쪽이면 쪽 번호를 뺀다', () => {
    expect(maintenanceHref()).toBe('/admin/maintenance');
    expect(maintenanceHref({ page: 1 })).toBe('/admin/maintenance');
    expect(maintenanceHref({ page: 2 })).toBe('/admin/maintenance?page=2');
  });
});
