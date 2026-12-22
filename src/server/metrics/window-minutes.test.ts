// 시간대 판매율의 열어 둔 시간·예약된 시간 (A-106, #641·#651). 기댓값은 docs/stage3-spec.md A-106 '지표 정의'의 판매율 줄에서 손으로 계산했다

import { describe, expect, it } from 'vitest';

import { type WindowUsage, windowMinutes } from './window-minutes';

const at = (hm: string) => new Date(`2026-11-01T${hm}:00+09:00`);
const range = (start: string, end: string, designerId: string | null = null) => ({
  start: at(start),
  end: at(end),
  designerId,
});

/** 13:00~18:00(300분) 시간대. 디자이너 A·B 두 명이면 600분 */
function usage(extra: Partial<WindowUsage> = {}): WindowUsage {
  return {
    start: at('13:00'),
    end: at('18:00'),
    designerIds: ['a', 'b'],
    closedAt: null,
    reserved: [],
    blocked: [],
    ...extra,
  };
}

describe('시간대의 열어 둔 시간', () => {
  it('시간대 길이 × 디자이너 수다. 같은 디자이너의 서비스가 여러 개여도 한 명이다', () => {
    expect(windowMinutes(usage({ designerIds: ['a', 'b', 'a'] }))).toEqual({
      openMinutes: 600,
      reservedMinutes: 0,
    });
  });

  it('정하지 않음 서비스만 있으면 1명이고, 디자이너가 있는 서비스와 섞여 있으면 사람 수에 넣지 않는다', () => {
    expect(windowMinutes(usage({ designerIds: [null, null] })).openMinutes).toBe(300);
    expect(windowMinutes(usage({ designerIds: ['a', null] })).openMinutes).toBe(300);
    expect(windowMinutes(usage({ designerIds: ['a', 'b', null] })).openMinutes).toBe(600);
  });

  it('부분 마감은 그 디자이너 몫만 빼고, 디자이너가 비면 모두의 몫을 뺀다', () => {
    expect(windowMinutes(usage({ blocked: [range('14:00', '15:00', 'a')] })).openMinutes).toBe(540);
    expect(windowMinutes(usage({ blocked: [range('14:00', '15:00')] })).openMinutes).toBe(480);
  });

  it('시간대에 없는 디자이너가 막힌 시간은 빼지 않는다', () => {
    expect(windowMinutes(usage({ blocked: [range('14:00', '15:00', 'c')] })).openMinutes).toBe(600);
  });

  it('막힌 시간이 서로 겹치면 한 번만 빼고, 시간대 밖으로 나간 부분은 빼지 않는다', () => {
    const blocked = [
      range('12:00', '14:00', 'a'),
      range('13:30', '14:30', 'a'),
      range('13:00', '13:30', 'a'),
      range('17:30', '19:00', 'a'),
    ];
    // A: 13:00~14:30, 17:30~18:00이 막힘(120분)
    expect(windowMinutes(usage({ blocked })).openMinutes).toBe(480);
  });

  it('도중에 마감하면 마감한 뒤의 시간만 뺀다', () => {
    expect(windowMinutes(usage({ closedAt: at('15:00') }))).toEqual({
      openMinutes: 240,
      reservedMinutes: 0,
    });
  });

  it('시작 전에 마감하면 열어 둔 시간이 없고, 끝난 뒤에 마감하면 그대로다', () => {
    expect(windowMinutes(usage({ closedAt: at('12:00') })).openMinutes).toBe(0);
    expect(windowMinutes(usage({ closedAt: at('19:00') })).openMinutes).toBe(600);
  });
});

describe('시간대의 예약된 시간', () => {
  it('디자이너마다 예약된 시간을 더한다. 같은 시간이어도 디자이너가 다르면 따로 센다', () => {
    const reserved = [range('13:00', '14:00', 'a'), range('13:00', '15:00', 'b')];
    expect(windowMinutes(usage({ reserved }))).toEqual({ openMinutes: 600, reservedMinutes: 180 });
  });

  it('취소된 뒤 같은 시간이 다시 예약되면 한 번만 센다', () => {
    const reserved = [range('13:00', '14:00', 'a'), range('13:00', '14:30', 'a')];
    expect(windowMinutes(usage({ reserved }))).toEqual({ openMinutes: 600, reservedMinutes: 90 });
  });

  it('늦은 시간이 먼저 들어와도 겹친 부분만 한 번 센다', () => {
    const reserved = [range('14:00', '15:00', 'a'), range('13:00', '14:30', 'a')];
    expect(windowMinutes(usage({ reserved }))).toEqual({ openMinutes: 600, reservedMinutes: 120 });
  });

  it('시간대 앞뒤로 통째로 벗어난 시간은 세지 않는다', () => {
    const outside = [range('11:00', '12:00', 'a'), range('19:00', '20:00', 'a')];
    expect(windowMinutes(usage({ reserved: outside, blocked: outside }))).toEqual({
      openMinutes: 600,
      reservedMinutes: 0,
    });
  });

  it('마감할 때 남긴 예약은 마감 뒤 시간이어도 열어 둔 시간과 예약된 시간에 든다', () => {
    const reserved = [range('16:00', '17:00', 'a')];
    expect(windowMinutes(usage({ reserved, closedAt: at('12:00') }))).toEqual({
      openMinutes: 60,
      reservedMinutes: 60,
    });
    expect(windowMinutes(usage({ reserved, closedAt: at('15:00') }))).toEqual({
      openMinutes: 300,
      reservedMinutes: 60,
    });
  });

  it('예약된 시간이 나중에 막혀도 예약된 시간은 열어 둔 시간에서 빠지지 않는다', () => {
    const reserved = [range('14:00', '15:00', 'a')];
    const blocked = [range('14:00', '16:00', 'a')];
    expect(windowMinutes(usage({ reserved, blocked }))).toEqual({
      openMinutes: 540,
      reservedMinutes: 60,
    });
  });

  it('정하지 않음 예약은 한 사람의 예약이고, 그동안 막힌 다른 디자이너의 시간은 뺀다', () => {
    const reserved = [range('14:00', '15:00')];
    expect(windowMinutes(usage({ reserved, designerIds: ['a', 'b', null] }))).toEqual({
      openMinutes: 540,
      reservedMinutes: 60,
    });
    expect(windowMinutes(usage({ reserved, designerIds: [null] }))).toEqual({
      openMinutes: 300,
      reservedMinutes: 60,
    });
  });
});
