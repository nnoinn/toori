// 활동이 줄어든 샵(A-112) 규칙. 기준 시각(14일, 같은 시각은 아직 아님), 며칠 전, [연락함] 메모, 보내는 알림 모양을 본다.
// 기댓값의 근거: docs/stage3-spec.md A-112(2주, 알림은 A-109를 쓴다), 12/14 계획(정보성, 원장님 한 명, 메모 선택)

import { describe, expect, it } from 'vitest';

import { ADMIN_REASON_LIMIT, INACTIVE_SHOP_DAYS } from '@/server/policy/admin';
import { checkTargetNotifyInput } from '@/server/target-notify/rules';

import {
  daysSince,
  inactiveCutoff,
  inactiveShopNoticeInput,
  toContactMemo,
} from './inactive-shops-rules';

const OWNER_ID = '3c4d5e6f-7a8b-4c9d-8e0f-1a2b3c4d5e6f';
const NOW = new Date('2026-12-14T05:00:00Z');

describe('활동이 줄어든 샵 규칙 (A-112)', () => {
  it('기준은 지금부터 2주(14일) 전이다', () => {
    expect(INACTIVE_SHOP_DAYS).toBe(14);
    expect(inactiveCutoff(NOW)).toEqual(new Date('2026-11-30T05:00:00Z'));
  });

  it('며칠 지났는지는 24시간 단위로 내리고, 미래 시각은 0이다', () => {
    expect(daysSince(NOW, new Date('2026-11-30T05:00:00Z'))).toBe(14);
    expect(daysSince(NOW, new Date('2026-11-30T05:00:01Z'))).toBe(13);
    expect(daysSince(NOW, new Date('2026-12-15T00:00:00Z'))).toBe(0);
  });

  it('[연락함] 메모는 앞뒤 공백을 빼고, 비면 null, 상한을 넘으면 실패다', () => {
    expect(toContactMemo('  전화로 안내  ')).toEqual({ ok: true, memo: '전화로 안내' });
    expect(toContactMemo('   ')).toEqual({ ok: true, memo: null });
    expect(toContactMemo(undefined)).toEqual({ ok: true, memo: null });
    expect(toContactMemo(3)).toEqual({ ok: true, memo: null });
    expect(toContactMemo('가'.repeat(ADMIN_REASON_LIMIT))).toEqual({
      ok: true,
      memo: '가'.repeat(ADMIN_REASON_LIMIT),
    });
    expect(toContactMemo('가'.repeat(ADMIN_REASON_LIMIT + 1))).toEqual({ ok: false });
  });

  it('보내는 알림은 그 원장님 한 명에게 가는 정보성 대상 알림이고, 대상 알림 검사를 통과한다', () => {
    const input = inactiveShopNoticeInput(OWNER_ID);
    expect(input).toEqual({
      audience: 'owner',
      accountId: OWNER_ID,
      kind: 'info',
      regionCodes: [],
      categories: [],
      title: '이번 주 빈 시간을 올려 보세요',
      body: '빈 시간을 할인 매물로 올리면 근처 손님에게 바로 보여요.',
      url: '/owner/slots/new',
    });
    expect(checkTargetNotifyInput(input)).toEqual({ ok: true, data: input });
  });
});
