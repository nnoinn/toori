// 원장님 [원장님 탈퇴]와 디자이너·매니저·샵 없는 계정 [계정 탈퇴]의 단계와 문구 (#154, S-415). 기댓값의 근거는 #154 본문
// 1~4장(막는 조건, 탈퇴하면 바로, 30일 되살리기, 30일 뒤)과 docs/stage3-spec.md S-415 '탈퇴'(연결이 끝나고 되살려도 돌아오지 않는다)

import { describe, expect, it } from 'vitest';

import { withdrawalFail } from '@/server/accounts/withdrawal-errors';
import { withdrawalBlockerText } from '@/server/accounts/withdrawal-texts';
import type { OwnerWithdrawalCheck, WithdrawalBlocker } from '@/server/accounts/withdrawal-types';

import {
  afterCheck,
  afterWithdraw,
  blockerReasons,
  blockerShortcuts,
  confirmDescription,
  withdrawalLabel,
  withdrawalNotices,
  type Withdrawer,
} from './withdrawal-steps';

const OWNER: Withdrawer = { kind: 'owner', hasStaff: false };
const OWNER_WITH_STAFF: Withdrawer = { kind: 'owner', hasStaff: true };
const DESIGNER: Withdrawer = { kind: 'staff', shopName: '샘플 헤어', designerName: '하늘' };
const MANAGER: Withdrawer = { kind: 'staff', shopName: '샘플 헤어', designerName: null };
const SHOPLESS: Withdrawer = { kind: 'shopless' };

const RESERVED: WithdrawalBlocker = { code: 'UPCOMING_RESERVATION', count: 2 };
const VISIT: WithdrawalBlocker = { code: 'VISIT_PENDING', count: 1 };
const DISPUTE: WithdrawalBlocker = { code: 'OPEN_DISPUTE', count: 1 };
const HELD: WithdrawalBlocker = { code: 'HELD_BY_CUSTOMER', count: 1 };
const SETTLEMENT: WithdrawalBlocker = { code: 'UNPAID_SETTLEMENT', nextPayoutDate: '2026-11-26' };
const PENALTY: WithdrawalBlocker = { code: 'UNPAID_PENALTY', amount: 3000 };

const SCHEDULE = { href: '/owner/schedule', label: '예약 현황 보기' };
const SETTLEMENTS = { href: '/owner/settlements', label: '정산 보기' };

/** 오늘(한국 날짜). 지급일(11/26)보다 앞이다 */
const TODAY = '2026-11-24';

const OPEN: OwnerWithdrawalCheck = { blockers: [], openSlotCount: 3, restoreDays: 30 };

describe('blockerReasons', () => {
  it('막는 이유를 받은 순서대로 원장님 문구로 바꾼다(고객 문구가 아니다)', () => {
    expect(blockerReasons([SETTLEMENT, RESERVED], TODAY)).toEqual([
      '아직 지급하지 않은 정산금이 있어요. 11/26(목) 지급 뒤 탈퇴할 수 있어요',
      '손님이 예약한 매물이 2건 있어요. 서비스가 끝난 뒤 탈퇴할 수 있어요',
    ]);
    expect(blockerReasons([VISIT], TODAY)).toEqual([withdrawalBlockerText(VISIT, 'owner')]);
    expect(blockerReasons([VISIT], TODAY)).not.toEqual([withdrawalBlockerText(VISIT, 'customer')]);
  });

  it('지급이 밀려 지급일이 지났으면 지난 날짜를 말하지 않는다(AUTH-36)', () => {
    const late = ['아직 지급하지 않은 정산금이 있어요. 지급이 끝난 뒤 탈퇴할 수 있어요'];
    expect(blockerReasons([SETTLEMENT], '2026-11-27')).toEqual(late);
    // 지급하는 날까지는 날짜를 그대로 보여 준다
    expect(blockerReasons([SETTLEMENT], '2026-11-26')[0]).toContain('11/26(목) 지급 뒤');
    expect(blockerReasons([{ code: 'UNPAID_SETTLEMENT', nextPayoutDate: null }], TODAY)).toEqual(
      late,
    );
  });
});

describe('blockerShortcuts', () => {
  it('예약된 매물·방문 처리 전은 예약 현황, 이의제기·미지급 정산금·패널티는 정산으로 간다', () => {
    expect(blockerShortcuts([RESERVED])).toEqual([SCHEDULE]);
    expect(blockerShortcuts([VISIT])).toEqual([SCHEDULE]);
    // 이의제기는 노쇼·취소 예약에도 있는데 예약 현황에는 노쇼·취소가 없다
    expect(blockerShortcuts([DISPUTE])).toEqual([SETTLEMENTS]);
    expect(blockerShortcuts([SETTLEMENT])).toEqual([SETTLEMENTS]);
    expect(blockerShortcuts([PENALTY])).toEqual([SETTLEMENTS]);
  });

  it('손님 결제 중은 기다리면 풀려서 바로가기가 없다', () => {
    expect(blockerShortcuts([HELD])).toEqual([]);
  });

  it('같은 화면은 한 번만, 예약 현황 → 정산 순으로 둔다', () => {
    expect(blockerShortcuts([PENALTY, RESERVED, SETTLEMENT, VISIT, HELD, DISPUTE])).toEqual([
      SCHEDULE,
      SETTLEMENTS,
    ]);
  });
});

describe('withdrawalNotices', () => {
  it('탈퇴하면 바로 하는 일, 되살리기 기간(정책값), 30일 뒤 지우는 것을 알린다', () => {
    expect(withdrawalNotices({ restoreDays: 30 }, false, OWNER)).toEqual([
      '샵이 고객 화면과 지도에서 바로 보이지 않아요',
      '푸시 알림이 꺼져요',
      '30일 안에 같은 로그인으로 들어오면 계정을 되살릴 수 있어요. 그동안은 새로 가입할 수 없어요',
      '계정을 되살려도 탈퇴할 때 마감한 매물은 돌아오지 않아요',
      '30일이 지나면 샵 정보·사진·정산 계좌가 지워지고, 다시 쓰려면 가입과 입점 심사를 새로 받아야 해요',
    ]);
  });

  it('디자이너·매니저가 있는 샵이면 그 연결도 끝나고 되살려도 돌아오지 않는다고 알린다(S-415, AUTH-36)', () => {
    const line =
      '디자이너·매니저의 샵 연결도 끝나요. 계정을 되살려도 돌아오지 않아서 다시 초대해야 해요';
    const lines = withdrawalNotices({ restoreDays: 30 }, false, OWNER_WITH_STAFF);
    expect(lines.filter((each) => each !== line)).toEqual(
      withdrawalNotices({ restoreDays: 30 }, false, OWNER),
    );
    expect(lines.indexOf(line)).toBe(4);
  });

  it('기간은 받은 값을 쓴다', () => {
    expect(withdrawalNotices({ restoreDays: 14 }, false, OWNER).join('\n')).toContain('14일 안에');
    expect(withdrawalNotices({ restoreDays: 14 }, false, OWNER).join('\n')).not.toContain('30일');
  });

  it('같은 로그인에 고객 계정이 있을 때만 "고객 계정은 그대로예요"를 맨 끝에 더한다', () => {
    const lines = withdrawalNotices({ restoreDays: 30 }, true, OWNER);
    expect(lines.at(-1)).toBe('고객 계정은 그대로예요');
    expect(withdrawalNotices({ restoreDays: 30 }, false, OWNER)).not.toContain(
      '고객 계정은 그대로예요',
    );
  });
});

describe('디자이너·매니저와 샵이 없는 계정의 탈퇴 안내(S-415)', () => {
  it('버튼과 창 제목은 샵 주인만 "원장님 탈퇴"이고 나머지는 "계정 탈퇴"다', () => {
    expect(withdrawalLabel(OWNER)).toBe('원장님 탈퇴');
    for (const who of [DESIGNER, MANAGER, SHOPLESS]) {
      expect(withdrawalLabel(who)).toBe('계정 탈퇴');
    }
  });

  it('디자이너는 샵 연결이 끝나고 되살려도 돌아오지 않으며, 디자이너와 매물·예약은 샵에 남는다고 알린다', () => {
    expect(withdrawalNotices({ restoreDays: 30 }, false, DESIGNER)).toEqual([
      '샘플 헤어 연결이 끝나고, 바로 매물·예약·손님 정보를 볼 수 없어요',
      '하늘 디자이너와 매물·예약은 샵에 남고, 원장님이 이어서 관리해요',
      '원장님에게 나갔다는 알림이 가요',
      '푸시 알림이 꺼져요',
      '30일 안에 같은 로그인으로 들어오면 계정을 되살릴 수 있어요. 그동안은 새로 가입할 수 없어요',
      '계정을 되살려도 샵 연결은 돌아오지 않아요. 다시 들어오려면 원장님께 새 초대 링크를 받아야 해요',
      '30일이 지나면 이름과 휴대폰 번호가 지워지고, 다시 쓰려면 새로 가입해야 해요',
    ]);
  });

  it('디자이너가 아닌 매니저에게는 디자이너 이름 없이 매물과 예약만 남는다고 알린다', () => {
    const lines = withdrawalNotices({ restoreDays: 30 }, false, MANAGER);
    expect(lines[1]).toBe('매물과 예약은 샵에 그대로 남아요');
    expect(lines.join('\n')).not.toContain('디자이너');
  });

  it('샵이 없는 계정에는 샵·매물·원장님 알림 이야기를 하지 않는다', () => {
    expect(withdrawalNotices({ restoreDays: 30 }, false, SHOPLESS)).toEqual([
      '푸시 알림이 꺼져요',
      '30일 안에 같은 로그인으로 들어오면 계정을 되살릴 수 있어요. 그동안은 새로 가입할 수 없어요',
      '30일이 지나면 이름과 휴대폰 번호가 지워지고, 다시 쓰려면 새로 가입해야 해요',
    ]);
  });

  it('샵 정보·정산 계좌·입점 심사처럼 샵 주인에게만 맞는 말은 나오지 않고, 고객 계정 줄은 똑같이 맨 끝에 더한다', () => {
    for (const who of [DESIGNER, MANAGER, SHOPLESS]) {
      const lines = withdrawalNotices({ restoreDays: 14 }, true, who);
      expect(lines.join('\n')).not.toMatch(/정산 계좌|입점 심사|고객 화면과 지도|30일/);
      expect(lines.at(-1)).toBe('고객 계정은 그대로예요');
    }
  });

  it('[계정 탈퇴]를 누르면 그 사람에게 맞는 첫째 확인 창을 연다', () => {
    const data = { blockers: [], openSlotCount: 0, restoreDays: 30 };
    expect(afterCheck({ ok: true, data }, false, DESIGNER, TODAY)).toEqual({
      kind: 'notice',
      lines: expect.arrayContaining(['원장님에게 나갔다는 알림이 가요']),
      confirm: '탈퇴하면 바로 로그아웃돼요.',
    });
  });
});

describe('confirmDescription', () => {
  it('판매 전 매물·시간대가 있으면 몇 개를 마감하는지 알린다', () => {
    expect(confirmDescription(3)).toBe('판매 전 매물·시간대 3개를 마감하고, 바로 로그아웃돼요.');
    expect(confirmDescription(1)).toBe('판매 전 매물·시간대 1개를 마감하고, 바로 로그아웃돼요.');
  });

  it('없으면 로그아웃만 알린다', () => {
    expect(confirmDescription(0)).toBe('탈퇴하면 바로 로그아웃돼요.');
  });
});

describe('afterCheck', () => {
  it('막는 이유가 있으면 이유 창(이유 모두와 바로가기)', () => {
    const outcome = afterCheck(
      { ok: true, data: { ...OPEN, blockers: [RESERVED, PENALTY] } },
      false,
      OWNER,
      TODAY,
    );
    expect(outcome).toEqual({
      kind: 'blocked',
      reasons: blockerReasons([RESERVED, PENALTY], TODAY),
      shortcuts: [SCHEDULE, SETTLEMENTS],
    });
  });

  it('없으면 첫째 확인 창. 둘째 창 설명에 일괄 마감할 매물 수', () => {
    expect(afterCheck({ ok: true, data: OPEN }, true, OWNER, TODAY)).toEqual({
      kind: 'notice',
      lines: withdrawalNotices(OPEN, true, OWNER),
      confirm: '판매 전 매물·시간대 3개를 마감하고, 바로 로그아웃돼요.',
    });
  });

  it('확인에 실패하면 받은 문구', () => {
    expect(afterCheck(withdrawalFail('NOT_READY'), false, OWNER, TODAY)).toEqual({
      kind: 'error',
      message: '지금은 탈퇴할 수 없어요. 잠시 후 다시 시도해 주세요',
    });
  });
});

describe('afterWithdraw', () => {
  it('탈퇴하면 done', () => {
    expect(
      afterWithdraw(
        {
          ok: true,
          data: {
            withdrawnAt: '2026-11-24T03:00:00.000Z',
            restorableUntil: '2026-12-24T03:00:00.000Z',
            closedSlotCount: 3,
          },
        },
        TODAY,
      ),
    ).toEqual({ kind: 'done' });
  });

  it('그 사이 막는 이유가 생겼으면(서버가 다시 본다) 이유 창을 다시 연다', () => {
    expect(
      afterWithdraw(withdrawalFail('WITHDRAWAL_BLOCKED', { blockers: [HELD] }), TODAY),
    ).toEqual({
      kind: 'blocked',
      reasons: blockerReasons([HELD], TODAY),
      shortcuts: [],
    });
  });

  it('그 밖의 실패는 받은 문구(예: 같은 사람 표시 키가 없으면 NOT_READY)', () => {
    expect(afterWithdraw(withdrawalFail('NOT_READY'), TODAY)).toEqual({
      kind: 'error',
      message: '지금은 탈퇴할 수 없어요. 잠시 후 다시 시도해 주세요',
    });
    expect(afterWithdraw(withdrawalFail('WITHDRAWAL_BLOCKED'), TODAY)).toEqual({
      kind: 'error',
      message: '지금은 탈퇴할 수 없어요. 아래 이유를 확인해 주세요',
    });
  });
});
