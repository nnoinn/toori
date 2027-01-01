// 원장님 내 계정 > [원장님 탈퇴]와, 디자이너·매니저의 내 계정·샵이 없는 계정 화면(/owner/start) > [계정 탈퇴]의 단계와 문구
// (#154, S-415 '탈퇴'). 화면은 withdraw-owner.tsx.
// 막는 이유가 있으면 모두 보여 주고(문구는 강규민 withdrawalBlockerText), 없으면 확인 창 두 번(알려 주기 → 정말 탈퇴할까요?) 뒤 탈퇴한다.
// 고객 [회원 탈퇴](정찬형, (customer)/(tabs)/me/withdrawal-steps.ts)와 같은 순서다

import type { WithdrawalResult } from '@/server/accounts/withdrawal-errors';
import { withdrawalBlockerText } from '@/server/accounts/withdrawal-texts';
import type {
  OwnerWithdrawalCheck,
  WithdrawalBlocker,
  WithdrawalBlockerCode,
  WithdrawnOwnerAccount,
} from '@/server/accounts/withdrawal-types';

/**
 * 탈퇴하는 사람. 샵 주인(hasStaff는 디자이너·매니저 계정이 연결돼 있는지), 샵에 연결된 디자이너·매니저(designerName이 null이면 디자이너가 아닌 매니저),
 * 샵이 없는 원장님 쪽 계정(나왔거나 내보내진 계정). 서버 함수는 모두 같고 안내만 다르다
 */
export type Withdrawer =
  | { kind: 'owner'; hasStaff: boolean }
  | { kind: 'staff'; shopName: string; designerName: string | null }
  | { kind: 'shopless' };

/** 버튼과 첫째 확인 창의 제목. 디자이너에게 "원장님 탈퇴"라고 하지 않는다 */
export function withdrawalLabel(who: Withdrawer): string {
  return who.kind === 'owner' ? '원장님 탈퇴' : '계정 탈퇴';
}

export const OWNER_WITHDRAWAL_TEXT = {
  checking: '확인하는 중…',
  blockedTitle: '지금은 탈퇴할 수 없어요',
  blockedDescription: '아래 이유가 모두 없어지면 탈퇴할 수 있어요',
  close: '닫기',
  noticeDescription: '탈퇴하기 전에 확인해 주세요',
  next: '다음',
  cancel: '취소',
  confirmTitle: '정말 탈퇴할까요?',
  confirm: '탈퇴하기',
  withdrawing: '탈퇴하는 중…',
  failed: '탈퇴하지 못했어요. 잠시 후 다시 시도해 주세요',
} as const;

/** 막힌 이유 창의 바로가기. 이유를 없애러 가는 화면 */
export type BlockerShortcut = { href: string; label: string };

const SCHEDULE_SHORTCUT: BlockerShortcut = { href: '/owner/schedule', label: '예약 현황 보기' };
const SETTLEMENT_SHORTCUT: BlockerShortcut = { href: '/owner/settlements', label: '정산 보기' };

/**
 * 이유마다 가 볼 화면. 예약된 매물·방문 처리 전 예약은 예약 현황(캘린더 → 예약 상세),
 * 이의제기·미지급 정산금·패널티는 정산. 이의제기는 노쇼·취소 예약에도 있는데 예약 현황에는 노쇼·취소가 없다(12/21 회의). 손님 결제 중(10분 홀딩)은 기다리면 풀려서 바로가기가 없다
 */
const SHORTCUT_BY_CODE: Record<WithdrawalBlockerCode, BlockerShortcut | null> = {
  UPCOMING_RESERVATION: SCHEDULE_SHORTCUT,
  VISIT_PENDING: SCHEDULE_SHORTCUT,
  OPEN_DISPUTE: SETTLEMENT_SHORTCUT,
  UNPAID_SETTLEMENT: SETTLEMENT_SHORTCUT,
  UNPAID_PENALTY: SETTLEMENT_SHORTCUT,
  HELD_BY_CUSTOMER: null,
  // 고객 탈퇴에만 있는 이유(S-111 ③)
  OPEN_OPTION_REFUND: null,
};

/** 지급이 밀려 지급일이 지났으면 날짜를 뺀다. "12/3(목) 지급 뒤"처럼 지난 날짜를 말하지 않게 */
function withoutPastPayout(blocker: WithdrawalBlocker, today: string): WithdrawalBlocker {
  if (blocker.code !== 'UNPAID_SETTLEMENT' || blocker.nextPayoutDate === null) return blocker;
  return blocker.nextPayoutDate < today ? { ...blocker, nextPayoutDate: null } : blocker;
}

/** 막는 이유를 원장님 문구로(받은 순서 그대로). today는 오늘(한국 날짜 'YYYY-MM-DD') */
export function blockerReasons(blockers: WithdrawalBlocker[], today: string): string[] {
  return blockers.map((blocker) =>
    withdrawalBlockerText(withoutPastPayout(blocker, today), 'owner'),
  );
}

/** 막힌 이유 창의 바로가기(겹치지 않게, 예약 현황 → 정산 순) */
export function blockerShortcuts(blockers: WithdrawalBlocker[]): BlockerShortcut[] {
  const wanted = new Set(blockers.map((blocker) => SHORTCUT_BY_CODE[blocker.code]));
  return [SCHEDULE_SHORTCUT, SETTLEMENT_SHORTCUT].filter((shortcut) => wanted.has(shortcut));
}

/**
 * 첫째 확인 창에 보여 줄 "탈퇴하면 이렇게 돼요"(#154 본문 2~4장). 고객 계정 줄은 같은 로그인에 고객 계정이 있을 때만.
 * 일괄 마감할 매물 수는 둘째 확인 창에서 보여 준다(confirmDescription)
 */
export function withdrawalNotices(
  check: Pick<OwnerWithdrawalCheck, 'restoreDays'>,
  hasCustomerAccount: boolean,
  who: Withdrawer,
): string[] {
  const lines = who.kind === 'owner' ? ownerNotices(check, who.hasStaff) : staffNotices(check, who);
  if (hasCustomerAccount) lines.push('고객 계정은 그대로예요');
  return lines;
}

const PUSH_OFF = '푸시 알림이 꺼져요';

function restorableLine(restoreDays: number): string {
  return `${restoreDays}일 안에 같은 로그인으로 들어오면 계정을 되살릴 수 있어요. 그동안은 새로 가입할 수 없어요`;
}

/** 원장님이 탈퇴하면 디자이너·매니저 연결도 모두 끝나고 되살려도 돌아오지 않는다(S-415 '탈퇴') */
const STAFF_ENDS =
  '디자이너·매니저의 샵 연결도 끝나요. 계정을 되살려도 돌아오지 않아서 다시 초대해야 해요';

function ownerNotices(
  { restoreDays }: Pick<OwnerWithdrawalCheck, 'restoreDays'>,
  hasStaff: boolean,
): string[] {
  return [
    '샵이 고객 화면과 지도에서 바로 보이지 않아요',
    PUSH_OFF,
    restorableLine(restoreDays),
    '계정을 되살려도 탈퇴할 때 마감한 매물은 돌아오지 않아요',
    ...(hasStaff ? [STAFF_ENDS] : []),
    `${restoreDays}일이 지나면 샵 정보·사진·정산 계좌가 지워지고, 다시 쓰려면 가입과 입점 심사를 새로 받아야 해요`,
  ];
}

/** 디자이너·매니저는 샵 연결이 끝나고 되살려도 돌아오지 않는다(S-415). 샵이 없는 계정에는 샵 이야기를 뺀다 */
function staffNotices(
  { restoreDays }: Pick<OwnerWithdrawalCheck, 'restoreDays'>,
  who: Exclude<Withdrawer, { kind: 'owner' }>,
): string[] {
  const erased = `${restoreDays}일이 지나면 이름과 휴대폰 번호가 지워지고, 다시 쓰려면 새로 가입해야 해요`;
  if (who.kind === 'shopless') return [PUSH_OFF, restorableLine(restoreDays), erased];
  return [
    `${who.shopName} 연결이 끝나고, 바로 매물·예약·손님 정보를 볼 수 없어요`,
    who.designerName === null
      ? '매물과 예약은 샵에 그대로 남아요'
      : `${who.designerName} 디자이너와 매물·예약은 샵에 남고, 원장님이 이어서 관리해요`,
    '원장님에게 나갔다는 알림이 가요',
    PUSH_OFF,
    restorableLine(restoreDays),
    '계정을 되살려도 샵 연결은 돌아오지 않아요. 다시 들어오려면 원장님께 새 초대 링크를 받아야 해요',
    erased,
  ];
}

/** 둘째 확인 창 설명. 판매 전 매물·시간대가 있으면 몇 개를 마감하는지 */
export function confirmDescription(openSlotCount: number): string {
  return openSlotCount > 0
    ? `판매 전 매물·시간대 ${openSlotCount}개를 마감하고, 바로 로그아웃돼요.`
    : '탈퇴하면 바로 로그아웃돼요.';
}

/** 탈퇴 버튼을 누른 뒤: 막혔으면 이유 창, 아니면 첫째 확인 창, 실패면 문구 */
export type CheckOutcome =
  | { kind: 'blocked'; reasons: string[]; shortcuts: BlockerShortcut[] }
  | { kind: 'notice'; lines: string[]; confirm: string }
  | { kind: 'error'; message: string };

function blockedOutcome(blockers: WithdrawalBlocker[], today: string) {
  return {
    kind: 'blocked' as const,
    reasons: blockerReasons(blockers, today),
    shortcuts: blockerShortcuts(blockers),
  };
}

export function afterCheck(
  result: WithdrawalResult<OwnerWithdrawalCheck>,
  hasCustomerAccount: boolean,
  who: Withdrawer,
  today: string,
): CheckOutcome {
  if (!result.ok) return { kind: 'error', message: result.error.message };
  if (result.data.blockers.length > 0) return blockedOutcome(result.data.blockers, today);
  return {
    kind: 'notice',
    lines: withdrawalNotices(result.data, hasCustomerAccount, who),
    confirm: confirmDescription(result.data.openSlotCount),
  };
}

/** [탈퇴하기]를 누른 뒤: 성공, 그 사이 막는 이유가 생김(서버가 다시 본다), 실패 문구 */
export type WithdrawOutcome =
  | { kind: 'done' }
  | { kind: 'blocked'; reasons: string[]; shortcuts: BlockerShortcut[] }
  | { kind: 'error'; message: string };

export function afterWithdraw(
  result: WithdrawalResult<WithdrawnOwnerAccount>,
  today: string,
): WithdrawOutcome {
  if (result.ok) return { kind: 'done' };
  if (result.error.code === 'WITHDRAWAL_BLOCKED' && result.error.blockers?.length) {
    return blockedOutcome(result.error.blockers, today);
  }
  return { kind: 'error', message: result.error.message };
}
