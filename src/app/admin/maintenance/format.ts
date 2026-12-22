// 운영자 [서비스 점검] 화면(A-117)의 이름표와 주소. 화면과 테스트가 같이 쓴다. 'use client' 부품도 쓰므로 DB 값은 타입만 가져온다.

import type { MaintenanceMode } from '@/db/schema';
import { formatEndTime, formatKst } from '@/lib/time';
export { MAINTENANCE_MODE_LABELS } from '@/server/maintenance/admin-labels';
import type { MaintenanceState } from '@/server/maintenance/admin-rules';

export const MAINTENANCE_PATH = '/admin/maintenance';

/** 점검 종류와 설명. 순서대로 고르기 칸에 보인다 */
export const MAINTENANCE_MODE_OPTIONS: { value: MaintenanceMode; description: string }[] = [
  {
    value: 'payments_only',
    description:
      '목록·상세·내 예약은 그대로 보이고, 새 예약·결제와 환불이 따르는 취소만 막아요. PG 점검 때 써요.',
  },
  {
    value: 'full',
    description:
      '고객·원장님 화면이 점검 안내 한 장으로 바뀌고 예약 작업도 쉬어요. 운영자 화면은 열려 있어요.',
  },
];

export const MAINTENANCE_STATE_LABELS: Record<MaintenanceState, string> = {
  scheduled: '예약됨',
  running: '점검 중',
  finished: '끝남',
  stopped: '일찍 끝냄',
  cancelled: '예약 취소',
};

export const MAINTENANCE_STATE_VARIANTS: Record<
  MaintenanceState,
  'soft' | 'muted' | 'faded' | 'warning'
> = {
  scheduled: 'soft',
  running: 'warning',
  finished: 'muted',
  stopped: 'muted',
  cancelled: 'faded',
};

/** 점검 시각. 예: "12/20(일) 02:00 ~ 04:00", 다음 날에 끝나면 "… ~ 02:00(익일)" */
export function maintenancePeriodLabel(window: { startsAt: Date; endsAt: Date }): string {
  return `${formatKst(window.startsAt)} ~ ${formatEndTime(window.startsAt, window.endsAt)}`;
}

/** 안내 문구. 전체 점검 안내 화면에만 나와서 '결제만 멈춤'이면 '-'이고, 전체 점검인데 비웠으면 '기본 문구'다 */
export function maintenanceMessageLabel(window: {
  mode: MaintenanceMode;
  message: string | null;
}): string {
  return window.message ?? (window.mode === 'full' ? '기본 문구' : '-');
}

/** 점검 기록 주소. 1쪽이면 쪽 번호를 빼요 */
export function maintenanceHref(input: { page?: number } = {}): string {
  return input.page && input.page > 1 ? `${MAINTENANCE_PATH}?page=${input.page}` : MAINTENANCE_PATH;
}
