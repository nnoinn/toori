// 매물 상태 계산 테스트 경우 (Issue #57 2장 표 + 경계).
// 순수 함수(slot-status.test.ts)와 DB 조건(slot-status-sql.test.ts)이 같은 경우로 같은 답을 내는지 확인한다.
// 판매 전 매물은 시작 20분 전(BOOKING_CLOSE_MINUTES, #931)부터 마감이고, 그 전에 잡은 홀딩이 살아 있으면 끝날 때까지 게시중이다.

import { BOOKING_CLOSE_MINUTES } from '@/server/policy';

import type { SlotStatus, SlotStatusInput } from './slot-status';

export type SlotStatusCase = {
  name: string;
  slot: SlotStatusInput;
  /** 다른 손님이 결제 중(홀딩)이면 홀딩이 끝나는 시각. 없으면 홀딩 없음 */
  holdExpiresAt?: Date;
  now: Date;
  expected: SlotStatus;
};

const at = (iso: string) => new Date(`${iso}+09:00`);
const ms = (date: Date, delta: number) => new Date(date.getTime() + delta);

// 게시 10/30 12:00, 시작 11/01 12:00 (한국 시간)
const publishAt = at('2026-10-30T12:00:00');
const startAt = at('2026-11-01T12:00:00');
const beforePublish = at('2026-10-29T12:00:00');
const betweenPublishAndStart = at('2026-10-31T12:00:00');
const afterStart = at('2026-11-02T12:00:00');
/** 새 예약을 받지 않는 시각(시작 20분 전). 이 순간부터 마감이다 */
const closeAt = ms(startAt, -BOOKING_CLOSE_MINUTES * 60 * 1000);
/** 시작 21분 전에 잡은 홀딩이 끝나는 시각(시작 11분 전) */
const holdEnds = ms(startAt, -11 * 60 * 1000);
/** 마감 기준과 시작 사이(시작 15분 전) */
const afterClose = ms(startAt, -15 * 60 * 1000);

const slot = (status: SlotStatus): SlotStatusInput => ({ status, publishAt, startAt });

export const SLOT_STATUS_CASES: SlotStatusCase[] = [
  // 저장 값 scheduled
  {
    name: '게시예정: 게시 시각 전이면 게시예정',
    slot: slot('scheduled'),
    now: beforePublish,
    expected: 'scheduled',
  },
  {
    name: '게시예정: 게시 시각 1ms 전이면 게시예정',
    slot: slot('scheduled'),
    now: ms(publishAt, -1),
    expected: 'scheduled',
  },
  {
    name: '게시예정: 게시 시각과 같으면 게시중',
    slot: slot('scheduled'),
    now: publishAt,
    expected: 'published',
  },
  {
    name: '게시예정: 게시 시각 1ms 뒤면 게시중',
    slot: slot('scheduled'),
    now: ms(publishAt, 1),
    expected: 'published',
  },
  {
    name: '게시예정: 게시~시작 사이면 게시중',
    slot: slot('scheduled'),
    now: betweenPublishAndStart,
    expected: 'published',
  },
  {
    name: '게시예정: 시작 20분 전 1ms 전이면 게시중',
    slot: slot('scheduled'),
    now: ms(closeAt, -1),
    expected: 'published',
  },
  {
    name: '게시예정: 시작 20분 전과 같으면 마감',
    slot: slot('scheduled'),
    now: closeAt,
    expected: 'closed',
  },
  {
    name: '게시예정: 시작 시각 1ms 전이면 마감',
    slot: slot('scheduled'),
    now: ms(startAt, -1),
    expected: 'closed',
  },
  {
    name: '게시예정: 시작 시각과 같으면 마감',
    slot: slot('scheduled'),
    now: startAt,
    expected: 'closed',
  },
  {
    name: '게시예정: 시작 시각이 지나면 마감',
    slot: slot('scheduled'),
    now: afterStart,
    expected: 'closed',
  },
  {
    name: '게시예정: 게시 시각 전이어도 시작 20분 전이 지났으면 마감',
    slot: { status: 'scheduled', publishAt: ms(startAt, -10 * 60 * 1000), startAt },
    now: afterClose,
    expected: 'closed',
  },
  // 저장 값 published (게시 시각과 상관없이 시작 시각만 본다)
  {
    name: '게시중: 시작 시각 전이면 게시중',
    slot: slot('published'),
    now: betweenPublishAndStart,
    expected: 'published',
  },
  {
    name: '게시중: 게시 시각 전에 바로 게시했어도 게시중',
    slot: slot('published'),
    now: beforePublish,
    expected: 'published',
  },
  {
    name: '게시중: 시작 20분 전 1ms 전이면 게시중',
    slot: slot('published'),
    now: ms(closeAt, -1),
    expected: 'published',
  },
  {
    name: '게시중: 시작 20분 전과 같으면 마감',
    slot: slot('published'),
    now: closeAt,
    expected: 'closed',
  },
  {
    name: '게시중: 시작 시각 1ms 전이면 마감',
    slot: slot('published'),
    now: ms(startAt, -1),
    expected: 'closed',
  },
  {
    name: '게시중: 시작 시각과 같으면 마감',
    slot: slot('published'),
    now: startAt,
    expected: 'closed',
  },
  {
    name: '게시중: 시작 시각 1ms 뒤면 마감',
    slot: slot('published'),
    now: ms(startAt, 1),
    expected: 'closed',
  },
  // 시작 20분 전 전에 결제를 시작한 손님(홀딩)
  {
    name: '게시중·결제 중: 시작 20분 전이 지나도 홀딩이 끝날 때까지 게시중',
    slot: slot('published'),
    holdExpiresAt: holdEnds,
    now: afterClose,
    expected: 'published',
  },
  {
    name: '게시중·결제 중: 홀딩이 끝나는 시각과 같으면 마감',
    slot: slot('published'),
    holdExpiresAt: holdEnds,
    now: holdEnds,
    expected: 'closed',
  },
  {
    name: '게시예정(게시 시각 지남)·결제 중: 시작 20분 전이 지나도 홀딩이 끝날 때까지 게시중',
    slot: slot('scheduled'),
    holdExpiresAt: holdEnds,
    now: afterClose,
    expected: 'published',
  },
  {
    name: '게시중·결제 중: 홀딩이 남아 있어도 시작 시각과 같으면 마감',
    slot: slot('published'),
    holdExpiresAt: ms(startAt, 60 * 1000),
    now: startAt,
    expected: 'closed',
  },
  {
    name: '게시예정(게시 전): 홀딩 값이 있어도 시작 20분 전이 지났으면 마감',
    slot: { status: 'scheduled', publishAt: ms(startAt, -10 * 60 * 1000), startAt },
    holdExpiresAt: holdEnds,
    now: afterClose,
    expected: 'closed',
  },
  {
    name: '게시중·결제 중: 시작 20분 전 전에는 홀딩과 상관없이 게시중',
    slot: slot('published'),
    holdExpiresAt: ms(betweenPublishAndStart, 10 * 60 * 1000),
    now: betweenPublishAndStart,
    expected: 'published',
  },
  // 저장 값 그대로인 상태
  {
    name: '예약됨: 시작 전이면 예약됨',
    slot: slot('reserved'),
    now: betweenPublishAndStart,
    expected: 'reserved',
  },
  {
    name: '예약됨: 시작이 지나도 방문·노쇼 처리 전까지 예약됨',
    slot: slot('reserved'),
    now: afterStart,
    expected: 'reserved',
  },
  {
    name: '마감: 시작 전에도 원장님이 마감했으면 마감',
    slot: slot('closed'),
    now: betweenPublishAndStart,
    expected: 'closed',
  },
  {
    name: '마감: 게시 시각 전에 마감했어도 마감',
    slot: slot('closed'),
    now: beforePublish,
    expected: 'closed',
  },
  {
    name: '취소: 시작 전이면 취소',
    slot: slot('cancelled'),
    now: betweenPublishAndStart,
    expected: 'cancelled',
  },
  {
    name: '취소: 시작이 지나도 취소',
    slot: slot('cancelled'),
    now: afterStart,
    expected: 'cancelled',
  },
  {
    name: '완료: 시작이 지나면 완료',
    slot: slot('completed'),
    now: afterStart,
    expected: 'completed',
  },
];
