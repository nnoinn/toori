// 점검 종류 이름(A-117). 운영자 화면과 처리 기록 메모가 같이 쓴다. 'use client' 부품도 쓰므로 DB 값은 타입만 가져온다.

import type { MaintenanceMode } from '@/db/schema';

export const MAINTENANCE_MODE_LABELS: Record<MaintenanceMode, string> = {
  payments_only: '결제만 멈춤',
  full: '전체 점검',
};
