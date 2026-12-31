// 매물 등록·수정 ② 시간: 고른 날짜에 고를 시각이 하나도 없을 때 이유를 알려 주는 문구(SLOT-02, #1034 102번).
// 고를 수 있는 마지막 날은 지금과 같은 시각까지만 고를 수 있다. 영업을 시작하기 전에 그 날을 고르면 고를 시각이 없는데,
// 영업시간 때문이라고 하면 원장님이 영업시간을 잘못 넣은 줄 안다.

import type { BusinessHours } from '@/db/schema/shops';
import { addMinutes, kstDateKey } from '@/lib/time';
import {
  ADVANCE_LISTING_DAYS,
  PUBLISH_WINDOW_HOURS,
  SLOT_START_STEP_MINUTES,
} from '@/server/policy';

import { withObjectParticle } from '../../korean';
import { checkBusinessHours, slotEnd, type StartWindow } from './slot-time';

const LIMIT_MESSAGES: Record<StartWindow, string> = {
  advance: `지금부터 ${ADVANCE_LISTING_DAYS}일 안의 시각만 올릴 수 있어서 이 날은 아직 고를 시각이 없어요. 다른 날을 골라 주세요.`,
  published: `고객에게 이미 보이는 매물은 지금부터 ${PUBLISH_WINDOW_HOURS}시간 안의 시각으로만 바꿀 수 있어서 이 날은 고를 시각이 없어요. 다른 날을 골라 주세요.`,
};

/**
 * 고를 시각이 하나도 없는 날의 안내. starts는 그 날의 후보 시각(startCandidates)이다.
 * 후보는 마지막 날에만 하루 중간에서 끊긴다. 끊긴 뒤에 올릴 수 있는 영업시간이 있으면 기간 제한 때문이다
 */
export function emptyDayMessage(
  starts: readonly Date[],
  menu: { name: string; durationMinutes: number },
  hours: BusinessHours,
  window: StartWindow,
): string {
  const last = starts.at(-1);
  if (last && opensAfter(last, menu.durationMinutes, hours)) return LIMIT_MESSAGES[window];
  return `이 날은 영업시간 안에 ${withObjectParticle(menu.name)} 끝낼 수 있는 시각이 없어요. 다른 날을 골라 주세요.`;
}

/** 같은 날(한국) 그 시각 뒤에 영업시간 안에서 끝낼 수 있는 시작 시각이 있으면 true */
function opensAfter(last: Date, durationMinutes: number, hours: BusinessHours): boolean {
  const dateKey = kstDateKey(last);
  let start = addMinutes(last, SLOT_START_STEP_MINUTES);
  while (kstDateKey(start) === dateKey) {
    if (checkBusinessHours({ start, end: slotEnd(start, durationMinutes) }, hours) === null) {
      return true;
    }
    start = addMinutes(start, SLOT_START_STEP_MINUTES);
  }
  return false;
}
