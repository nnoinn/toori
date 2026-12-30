// 전체 점검 중 열어 둔 화면에서 누른 버튼의 실패에서 점검 문구만 꺼내는지(A-117, #1053)

import { describe, expect, it } from 'vitest';

import { type MaintenancePause, maintenanceMessage } from '@/server/maintenance/rules';

import { maintenanceMessageOf } from './maintenance-message';

/** 12/27(일) 02:00(한국 시각) */
const NOW = new Date('2026-12-26T17:00:00.000Z');
const fullPause = (endsAt: Date | null): MaintenancePause => ({
  mode: 'full',
  upcoming: false,
  endsAt,
});

describe('maintenanceMessageOf: 전체 점검 중 프록시가 보낸 점검 문구 (#1053)', () => {
  it('프록시가 보내는 문구(src/proxy.ts가 maintenanceMessage로 만든다)는 그대로 준다. 끝이 오늘이든 다른 날이든 모르든', () => {
    const messages = [
      // 같은 날 04:00에 끝남 → "04:00 뒤에"
      maintenanceMessage(fullPause(new Date('2026-12-26T19:00:00.000Z')), NOW),
      // 다음 날 끝남 → 날짜가 붙는다
      maintenanceMessage(fullPause(new Date('2026-12-27T19:00:00.000Z')), NOW),
      // 비상 스위치로 켜서 끝을 모름 → "잠시 뒤에"
      maintenanceMessage(fullPause(null), NOW),
    ];
    expect(messages[0]).toBe('서비스 점검 중이에요. 04:00 뒤에 다시 시도해 주세요.');
    for (const message of messages) expect(maintenanceMessageOf(new Error(message))).toBe(message);
  });

  it('결제만 멈춤·곧 시작하는 점검 문구도 같은 모양이라 알아본다', () => {
    const endsAt = new Date('2026-12-26T19:00:00.000Z');
    for (const pause of [
      { mode: 'payments_only', upcoming: false, endsAt },
      { mode: 'full', upcoming: true, endsAt },
    ] satisfies MaintenancePause[]) {
      const message = maintenanceMessage(pause, NOW);
      expect(maintenanceMessageOf(new Error(message))).toBe(message);
    }
  });

  it('점검 문구가 아니면 null이라 원래 안내를 보여 준다: Next.js의 영어 문구, 인터넷 끊김, 다른 안내, 오류가 아닌 값', () => {
    const message = maintenanceMessage(fullPause(null), NOW);
    for (const caught of [
      new Error('An unexpected response was received from the server.'),
      new Error('Failed to fetch'),
      new Error('Load failed'),
      new Error('NetworkError when attempting to fetch resource.'),
      new Error('예약을 시작하지 못했어요. 잠시 후 다시 시도해 주세요'),
      new Error(`Error: ${message}`),
      new Error(`${message}\n다른 글`),
      new Error(''),
      message,
      { message },
      null,
      undefined,
    ]) {
      expect(maintenanceMessageOf(caught)).toBeNull();
    }
  });
});
