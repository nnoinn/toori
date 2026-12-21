// 운영자 [서비스 점검] 입력 검사와 상태 (A-117, OPS-22). 기댓값의 근거: docs/stage3-spec.md A-117
// (끝 시각이 되면 저절로 끝난다, 한 번에 24시간까지, 안내 문구 100자까지).

import { describe, expect, it } from 'vitest';

import { checkNewEnd, checkNewMaintenance, maintenanceMemo, maintenanceState } from './admin-rules';

const kst = (text: string) => new Date(`2026-12-${text}+09:00`);
const iso = (text: string) => `2026-12-${text}:00+09:00`;
const NOW = kst('19T22:00');
const INPUT = {
  mode: 'full',
  startsAt: iso('20T02:00'),
  endsAt: iso('20T04:00'),
  message: ' 서버를 옮겨요 ',
};
const code = (input: unknown) => {
  const result = checkNewMaintenance(input, NOW);
  return result.ok ? 'ok' : result.code;
};

describe('checkNewMaintenance: 새 점검 입력', () => {
  it('맞으면 시각은 Date로, 안내 문구는 앞뒤 공백을 빼고 돌려준다. 빈 문구는 null이다', () => {
    expect(checkNewMaintenance(INPUT, NOW)).toEqual({
      ok: true,
      data: {
        mode: 'full',
        startsAt: kst('20T02:00'),
        endsAt: kst('20T04:00'),
        message: '서버를 옮겨요',
      },
    });
    for (const message of ['', '   ', undefined]) {
      expect(checkNewMaintenance({ ...INPUT, message }, NOW)).toMatchObject({
        data: { message: null },
      });
    }
  });

  it('시작이 null이면 [지금 시작]이라 지금부터다', () => {
    expect(
      checkNewMaintenance({ ...INPUT, mode: 'payments_only', startsAt: null }, NOW),
    ).toMatchObject({ ok: true, data: { mode: 'payments_only', startsAt: NOW } });
  });

  it('종류와 시각을 고르지 않았거나 모양이 틀리면 막는다', () => {
    expect(code(undefined)).toBe('MODE_INVALID');
    expect(code({ ...INPUT, mode: '' })).toBe('MODE_INVALID');
    expect(code({ ...INPUT, mode: 'all' })).toBe('MODE_INVALID');
    expect(code({ ...INPUT, mode: 1 })).toBe('MODE_INVALID');
    // 시작을 빠뜨린 것은 [지금 시작]이 아니다
    for (const startsAt of ['', undefined, '2026-12-20T02:00']) {
      expect([startsAt, code({ ...INPUT, startsAt })]).toEqual([startsAt, 'START_INVALID']);
    }
    for (const endsAt of ['', null, undefined, '내일']) {
      expect([endsAt, code({ ...INPUT, endsAt })]).toEqual([endsAt, 'END_INVALID']);
    }
  });

  it('지난 시작 시각은 막고, 끝은 지금과 시작보다 뒤여야 한다', () => {
    expect(code({ ...INPUT, startsAt: iso('19T21:59') })).toBe('START_PAST');
    expect(code({ ...INPUT, startsAt: iso('19T22:00') })).toBe('ok');
    expect(code({ ...INPUT, startsAt: null, endsAt: iso('19T22:00') })).toBe('END_PAST');
    expect(code({ ...INPUT, startsAt: null, endsAt: iso('19T22:01') })).toBe('ok');
    expect(code({ ...INPUT, endsAt: iso('20T02:00') })).toBe('END_BEFORE_START');
    expect(code({ ...INPUT, endsAt: iso('20T02:01') })).toBe('ok');
  });

  it('한 번에 24시간까지, 안내 문구는 100자까지다', () => {
    expect(code({ ...INPUT, endsAt: iso('21T02:00') })).toBe('ok');
    expect(code({ ...INPUT, endsAt: iso('21T02:01') })).toBe('TOO_LONG');
    expect(code({ ...INPUT, message: ` ${'가'.repeat(100)} ` })).toBe('ok');
    expect(code({ ...INPUT, message: '가'.repeat(101) })).toBe('MESSAGE_TOO_LONG');
  });
});

describe('checkNewEnd: 끝 시각 바꾸기', () => {
  // 21:00에 시작해서 하고 있는 점검
  const window = { startsAt: kst('19T21:00'), endsAt: kst('19T23:00') };
  const codeOf = (value: unknown) => {
    const result = checkNewEnd(window, value, NOW);
    return result.ok ? 'ok' : result.code;
  };

  it('늘리거나 줄일 수 있다. 시작부터 24시간까지고, 지금보다 뒤여야 한다', () => {
    expect(checkNewEnd(window, iso('20T01:00'), NOW)).toEqual({ ok: true, data: kst('20T01:00') });
    expect(codeOf(iso('19T22:30'))).toBe('ok');
    expect(codeOf(iso('20T21:00'))).toBe('ok');
    expect(codeOf(iso('20T21:01'))).toBe('TOO_LONG');
    expect(codeOf(iso('19T22:00'))).toBe('END_PAST');
    expect(codeOf(null)).toBe('END_INVALID');
  });

  it('지금과 같은 끝 시각이면 바꾼 것이 없다고 알린다(처리 기록을 남기지 않게)', () => {
    expect(codeOf(iso('19T23:00'))).toBe('END_SAME');
  });

  it('아직 시작 전인 예약도 끝은 시작보다 뒤여야 한다', () => {
    const scheduled = { startsAt: kst('20T02:00'), endsAt: kst('20T04:00') };
    expect(checkNewEnd(scheduled, iso('20T01:00'), NOW)).toEqual({
      ok: false,
      code: 'END_BEFORE_START',
    });
  });
});

describe('maintenanceState: 점검 한 줄의 상태', () => {
  const row = { startsAt: kst('20T02:00'), endsAt: kst('20T04:00'), endedAt: null, endedBy: null };

  it('끝난 시각이 비었으면 시작·끝 시각으로 계산한다. 끝 시각이 되면 저절로 끝난다', () => {
    expect(maintenanceState(row, kst('20T01:59'))).toBe('scheduled');
    expect(maintenanceState(row, kst('20T02:00'))).toBe('running');
    expect(maintenanceState(row, kst('20T03:59'))).toBe('running');
    expect(maintenanceState(row, kst('20T04:00'))).toBe('finished');
  });

  it('운영자가 시작 전에 끝냈으면 예약 취소, 시작한 뒤면 일찍 끝냄이다', () => {
    const ended = (endedAt: Date) =>
      maintenanceState({ ...row, endedAt, endedBy: 'admin' }, kst('20T05:00'));
    expect(ended(kst('20T01:59'))).toBe('cancelled');
    expect(ended(kst('20T02:00'))).toBe('stopped');
  });

  it('끝낸 운영자가 없으면 끝 시각이 되어 끝난 것이다', () => {
    const closed = { ...row, endedAt: kst('20T04:00') };
    expect(maintenanceState(closed, kst('20T05:00'))).toBe('finished');
  });
});

it('처리 기록 메모에는 점검 종류와 한국 시각을 적는다', () => {
  expect(
    maintenanceMemo({ mode: 'payments_only', startsAt: kst('20T02:00'), endsAt: kst('20T04:00') }),
  ).toBe('결제만 멈춤, 2026-12-20 02:00 ~ 2026-12-20 04:00');
});
