// 시간대 매물 판매율의 분자·분모 계산 (A-106, 연결 28, #641·#651). 계산만 한다.
// 판매율 = 예약된 시간(reservedMinutes) ÷ 열어 둔 시간(openMinutes). 비율은 화면에서 나눈다.
//
// - 열어 둔 시간 = 시간대 길이 × 디자이너 수(서비스에 적힌 디자이너의 수, '정하지 않음' 서비스만 있으면 1명)
// - 여기서 팔릴 기회가 없던 시간을 그 디자이너 몫만큼 뺀다: 부분 마감(S-210)으로 막은 시간, 같은 묶음(S-110)의 다른 매물이
//   예약돼 빠진 시간, 시간대를 도중에 마감한 뒤의 시간(🟡 마감하기 전에 지난 시간은 팔릴 기회가 있었으므로 그대로 센다)
// - 예약된 시간은 늘 열어 둔 시간에 든다(마감할 때 남긴 칸도). 그래서 판매율은 100%를 넘지 않는다
// - 예약이 생겼으면 나중에 취소·무효가 돼도 예약된 시간이다(한 시술 매물의 '팔린 매물'과 같다). 취소된 뒤 같은 시간이 다시
//   예약되면 한 번만 센다(🟡 두 번 세면 100%를 넘는다)

import { type BusyRange, busyFor, type Range } from '@/server/slot-windows/starts';

const MINUTE_MS = 60 * 1000;

export type WindowUsage = Range & {
  /** 시간대에 올린 서비스의 디자이너들(겹쳐도 된다). null은 '정하지 않음' */
  designerIds: readonly (string | null)[];
  /** 시간대를 마감한 시각. 마감하지 않았으면 null */
  closedAt: Date | null;
  /** 이 시간대에서 생긴 예약(취소된 것도) */
  reserved: readonly BusyRange[];
  /** 부분 마감으로 막은 시간과 다른 매물의 예약으로 빠진 시간 */
  blocked: readonly BusyRange[];
};

export type WindowMinutes = { openMinutes: number; reservedMinutes: number };

/** 시간대 하나의 열어 둔 시간과 예약된 시간(분). 디자이너마다 계산해 더한다 */
export function windowMinutes(window: WindowUsage): WindowMinutes {
  const named = [...new Set(window.designerIds.filter((id) => id !== null))];
  const people: (string | null)[] = named.length > 0 ? named : [null];
  // '정하지 않음' 예약은 누가 할지 몰라 모두의 시간을 막는다. 한 사람이 하는 일이라 첫 사람의 예약으로 세고,
  // 나머지 사람에게는 다른 매물의 예약으로 빠진 시간과 같게 본다
  const unassigned = window.reserved.filter((range) => range.designerId === null);
  const openUntil = window.closedAt
    ? new Date(Math.min(window.end.getTime(), window.closedAt.getTime()))
    : window.end;

  let openMs = 0;
  let reservedMs = 0;
  people.forEach((person, index) => {
    const mine = window.reserved.filter((range) => range.designerId === person);
    const reserved = clip(index === 0 ? [...mine, ...unassigned] : mine, window.start, window.end);
    const lost = [...busyFor(window.blocked, person), ...unassigned, ...reserved];
    const reservedLength = unionLength(reserved);
    const openLength = Math.max(0, openUntil.getTime() - window.start.getTime());
    // 예약된 시간 + 마감 전 시간 중 막히지도 예약되지도 않은 시간
    openMs += reservedLength + openLength - unionLength(clip(lost, window.start, openUntil));
    reservedMs += reservedLength;
  });
  return { openMinutes: openMs / MINUTE_MS, reservedMinutes: reservedMs / MINUTE_MS };
}

/** [start, end) 밖으로 나간 부분을 자른다. 통째로 밖이면 끝이 시작보다 앞서게 되고, unionLength가 세지 않는다 */
function clip(ranges: readonly Range[], start: Date, end: Date): Range[] {
  return ranges.map((range) => ({
    start: new Date(Math.max(range.start.getTime(), start.getTime())),
    end: new Date(Math.min(range.end.getTime(), end.getTime())),
  }));
}

/** 겹치는 부분을 한 번만 센 길이(ms) */
function unionLength(ranges: readonly Range[]): number {
  let total = 0;
  let until = -Infinity;
  for (const range of [...ranges].sort((a, b) => a.start.getTime() - b.start.getTime())) {
    const from = Math.max(range.start.getTime(), until);
    const to = range.end.getTime();
    if (to > from) {
      total += to - from;
      until = to;
    }
  }
  return total;
}
