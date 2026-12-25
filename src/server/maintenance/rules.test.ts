// 서비스 점검 규칙(A-117, OPS-22): 언제부터 언제까지 막는지, 무엇이라고 알리는지. 경계 시각은 앞뒤 1밀리초까지 본다.

import { describe, expect, it } from 'vitest';

import { HOLD_MINUTES } from '@/server/policy';

import {
  fullMaintenanceOf,
  holdPauseOf,
  maintenanceBannerText,
  maintenanceMessage,
  type MaintenanceWindow,
  nextScreenChange,
  type OpenMaintenance,
  pauseLabel,
  paymentPauseOf,
  reopenMessage,
  retryAfterSeconds,
  toMaintenanceMode,
} from './rules';

/** 12/20(일) 02:00~04:00 결제만 멈춤 */
const STARTS = new Date('2026-12-20T02:00:00+09:00');
const ENDS = new Date('2026-12-20T04:00:00+09:00');
const WINDOW: MaintenanceWindow = { mode: 'payments_only', startsAt: STARTS, endsAt: ENDS };
const from = (date: Date, ms: number) => new Date(date.getTime() + ms);
const MINUTE = 60 * 1000;

describe('toMaintenanceMode', () => {
  it('두 값만 모드로 읽고, 앞뒤 공백과 대소문자는 봐준다', () => {
    expect(toMaintenanceMode('payments_only')).toBe('payments_only');
    expect(toMaintenanceMode(' FULL\n')).toBe('full');
  });

  it.each(['', 'on', 'true', 'payments', 'full,payments_only'])('%o는 모르는 값이다', (value) => {
    expect(toMaintenanceMode(value)).toBeNull();
  });
});

describe('paymentPauseOf', () => {
  it('점검이 없으면 막지 않는다', () => {
    expect(paymentPauseOf(null, STARTS)).toBeNull();
  });

  it('시작 시각부터 막고 끝 시각이 되면 저절로 연다', () => {
    expect(paymentPauseOf(WINDOW, from(STARTS, -1))).toBeNull();
    expect(paymentPauseOf(WINDOW, STARTS)).toEqual({
      mode: 'payments_only',
      upcoming: false,
      endsAt: ENDS,
    });
    expect(paymentPauseOf(WINDOW, from(ENDS, -1))).not.toBeNull();
    expect(paymentPauseOf(WINDOW, ENDS)).toBeNull();
  });

  it('전체 점검도 같은 시간에 막고 모드를 알려 준다', () => {
    expect(paymentPauseOf({ ...WINDOW, mode: 'full' }, STARTS)).toMatchObject({ mode: 'full' });
  });
});

describe('holdPauseOf', () => {
  it('점검이 없으면 막지 않는다', () => {
    expect(holdPauseOf(null, STARTS)).toBeNull();
  });

  it('홀딩 시간(10분)만큼 먼저 막아서, 막기 직전에 잡은 홀딩도 시작 전에 끝난다', () => {
    const blockedFrom = from(STARTS, -10 * MINUTE);
    expect(HOLD_MINUTES).toBe(10);
    expect(holdPauseOf(WINDOW, from(blockedFrom, -1))).toBeNull();
    expect(holdPauseOf(WINDOW, blockedFrom)).toEqual({
      mode: 'payments_only',
      upcoming: true,
      endsAt: ENDS,
    });
  });

  it('시작하면 점검 중이고, 끝 시각이 되면 저절로 연다', () => {
    expect(holdPauseOf(WINDOW, from(STARTS, -1))).toMatchObject({ upcoming: true });
    expect(holdPauseOf(WINDOW, STARTS)).toMatchObject({ upcoming: false });
    expect(holdPauseOf(WINDOW, from(ENDS, -1))).not.toBeNull();
    expect(holdPauseOf(WINDOW, ENDS)).toBeNull();
  });
});

describe('maintenanceMessage', () => {
  const pause = { mode: 'payments_only', upcoming: false, endsAt: ENDS } as const;

  it('언제 다시 하면 되는지 끝 시각으로 알린다', () => {
    expect(maintenanceMessage(pause, STARTS)).toBe(
      '결제 점검 중이에요. 04:00 뒤에 다시 시도해 주세요.',
    );
    expect(maintenanceMessage({ ...pause, mode: 'full' }, STARTS)).toBe(
      '서비스 점검 중이에요. 04:00 뒤에 다시 시도해 주세요.',
    );
  });

  it('시작 전이면 점검 중이라고 하지 않는다', () => {
    expect(maintenanceMessage({ ...pause, upcoming: true }, from(STARTS, -MINUTE))).toBe(
      '곧 결제 점검을 시작해요. 04:00 뒤에 다시 시도해 주세요.',
    );
  });

  it('끝나는 날이 오늘(한국 날짜)이 아니면 날짜도 붙인다', () => {
    expect(maintenanceMessage(pause, new Date('2026-12-19T23:55:00+09:00'))).toBe(
      '결제 점검 중이에요. 12/20(일) 04:00 뒤에 다시 시도해 주세요.',
    );
  });

  it('비상 스위치로 켜서 끝 시각을 모르면 잠시 뒤라고 한다', () => {
    expect(maintenanceMessage({ ...pause, endsAt: null }, STARTS)).toBe(
      '결제 점검 중이에요. 잠시 뒤에 다시 시도해 주세요.',
    );
  });
});

describe('pauseLabel: 막힌 버튼 자리 문구', () => {
  const pause = { mode: 'payments_only', upcoming: false, endsAt: ENDS } as const;

  it('무슨 점검이 언제까지인지 짧게 알린다', () => {
    expect(pauseLabel(pause, STARTS)).toBe('결제 점검 중이에요 · 04:00까지');
    expect(pauseLabel({ ...pause, mode: 'full' }, STARTS)).toBe('서비스 점검 중이에요 · 04:00까지');
  });

  it('시작 전이면 점검 중이라고 하지 않는다', () => {
    expect(pauseLabel({ ...pause, upcoming: true }, from(STARTS, -MINUTE))).toBe(
      '곧 결제 점검을 시작해요 · 04:00까지',
    );
  });

  it('끝나는 날이 오늘이 아니면 날짜도 붙이고, 끝 시각을 모르면 앞부분만 보여 준다', () => {
    const tomorrow = new Date('2026-12-21T01:00:00+09:00');
    expect(pauseLabel({ ...pause, endsAt: tomorrow }, STARTS)).toBe(
      '결제 점검 중이에요 · 12/21(월) 01:00까지',
    );
    expect(pauseLabel({ ...pause, endsAt: null }, STARTS)).toBe('결제 점검 중이에요');
  });
});

describe('maintenanceBannerText: 화면 위 점검 배너', () => {
  const HOUR = 60 * MINUTE;
  const FULL_WINDOW: MaintenanceWindow = { ...WINDOW, mode: 'full' };

  it('예약한 점검은 시작 24시간 전부터 언제인지 알린다', () => {
    const text = '12/20(일) 02:00~04:00 서비스 점검이 있어요';
    expect(maintenanceBannerText(FULL_WINDOW, from(STARTS, -24 * HOUR - 1))).toBeNull();
    expect(maintenanceBannerText(FULL_WINDOW, from(STARTS, -24 * HOUR))).toBe(text);
    expect(maintenanceBannerText(FULL_WINDOW, from(STARTS, -1))).toBe(text);
  });

  it('결제만 멈추는 점검이면 결제 점검이라고 하고, 다음 날에 끝나면 (익일)을 붙인다', () => {
    const overnight = {
      ...WINDOW,
      startsAt: new Date('2026-12-20T23:00:00+09:00'),
      endsAt: new Date('2026-12-21T01:00:00+09:00'),
    };
    expect(maintenanceBannerText(overnight, STARTS)).toBe(
      '12/20(일) 23:00~01:00(익일) 결제 점검이 있어요',
    );
  });

  it('하는 동안에는 언제까지인지 알리고, 끝 시각이 되면 사라진다', () => {
    expect(maintenanceBannerText(WINDOW, STARTS)).toBe('결제 점검 중이에요 · 04:00까지');
    expect(maintenanceBannerText(WINDOW, from(ENDS, -1))).toBe('결제 점검 중이에요 · 04:00까지');
    expect(maintenanceBannerText(WINDOW, ENDS)).toBeNull();
    expect(maintenanceBannerText(null, STARTS)).toBeNull();
  });
});

describe('nextScreenChange: 열어 둔 화면이 다음에 새로 읽을 시각 (#1053)', () => {
  const HOLD_PAUSED = from(STARTS, -HOLD_MINUTES * MINUTE);

  it('결제만 멈춤은 새 홀딩을 막는 시작 10분 전, 시작, 끝 차례다. 그 시각이 되면 다음 것으로 넘어간다', () => {
    expect(nextScreenChange(WINDOW, from(STARTS, -24 * 60 * MINUTE))).toEqual(HOLD_PAUSED);
    expect(nextScreenChange(WINDOW, from(HOLD_PAUSED, -1))).toEqual(HOLD_PAUSED);
    expect(nextScreenChange(WINDOW, HOLD_PAUSED)).toEqual(STARTS);
    expect(nextScreenChange(WINDOW, from(STARTS, -1))).toEqual(STARTS);
    expect(nextScreenChange(WINDOW, STARTS)).toEqual(ENDS);
    expect(nextScreenChange(WINDOW, from(ENDS, -1))).toEqual(ENDS);
    expect(nextScreenChange(WINDOW, ENDS)).toBeNull();
  });

  it('전체 점검은 시작 때 읽지 않고 끝을 기다린다. 읽으면 보던 화면이 점검 안내로 바뀌어 적던 글이 사라진다', () => {
    const full: MaintenanceWindow = { ...WINDOW, mode: 'full' };
    expect(nextScreenChange(full, from(HOLD_PAUSED, -1))).toEqual(HOLD_PAUSED);
    expect(nextScreenChange(full, HOLD_PAUSED)).toEqual(ENDS);
    expect(nextScreenChange(full, ENDS)).toBeNull();
  });
});

describe('fullMaintenanceOf', () => {
  const full: OpenMaintenance = { ...WINDOW, mode: 'full', message: '점검해요' };

  it('전체 점검이면 시작 시각부터 끝 시각 전까지 끝 시각과 안내 문구를 준다', () => {
    expect(fullMaintenanceOf(full, from(STARTS, -1))).toBeNull();
    expect(fullMaintenanceOf(full, STARTS)).toEqual({ endsAt: ENDS, message: '점검해요' });
    expect(fullMaintenanceOf(full, from(ENDS, -1))).not.toBeNull();
    expect(fullMaintenanceOf(full, ENDS)).toBeNull();
  });

  it('점검이 없거나 결제만 멈춤이면 화면을 막지 않는다', () => {
    expect(fullMaintenanceOf(null, STARTS)).toBeNull();
    expect(fullMaintenanceOf({ ...full, mode: 'payments_only' }, STARTS)).toBeNull();
  });
});

describe('reopenMessage', () => {
  it('같은 날이면 시각만, 다른 날이면 날짜까지, 끝 시각을 모르면 잠시 뒤라고 알린다', () => {
    expect(reopenMessage(ENDS, STARTS)).toBe('04:00에 다시 열어요');
    expect(reopenMessage(ENDS, new Date('2026-12-19T23:30:00+09:00'))).toBe(
      '12/20(일) 04:00에 다시 열어요',
    );
    expect(reopenMessage(null, STARTS)).toBe('잠시 뒤 다시 열어요');
  });
});

describe('retryAfterSeconds', () => {
  it('끝 시각까지 남은 초. 끝나기 전에 다시 오지 않게 올린다', () => {
    expect(retryAfterSeconds(ENDS, STARTS)).toBe(2 * 60 * 60);
    expect(retryAfterSeconds(ENDS, from(ENDS, -1500))).toBe(2);
    expect(retryAfterSeconds(ENDS, from(ENDS, -1))).toBe(1);
  });

  it('끝 시각을 모르면 5분, 이미 지났으면 1초', () => {
    expect(retryAfterSeconds(null, STARTS)).toBe(300);
    expect(retryAfterSeconds(ENDS, ENDS)).toBe(1);
  });
});
