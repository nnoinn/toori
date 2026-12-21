// 지금 전체 점검 중인지(A-117, #881). 프록시(src/proxy.ts)만 부른다. 돈이 움직이는 서버 함수는 status.ts를 쓴다.
//
// 프록시는 모든 화면보다 먼저 돌아서 점검 표를 30초에 한 번만 읽은 값(remembered.ts)을 쓴다.
// 비상 스위치 환경변수 MAINTENANCE_MODE가 켜져 있으면 DB를 읽지 않는다

import 'server-only';

import { rememberedMaintenance } from './remembered';
import { type FullMaintenance, fullMaintenanceOf } from './rules';
import { switchedMode } from './status';

/** 지금 전체 점검 중이면 그 점검, 아니면 null('결제만 멈춤'도 null) */
export async function getFullMaintenance(now: Date): Promise<FullMaintenance | null> {
  const switched = switchedMode();
  if (switched) return switched === 'full' ? { endsAt: null, message: null } : null;
  return fullMaintenanceOf(await rememberedMaintenance(now), now);
}
