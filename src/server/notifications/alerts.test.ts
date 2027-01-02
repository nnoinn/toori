// 이벤트별 알림 (연결 #12, #131). 받는 사람, 문구, 주소, 응답 뒤에 보내는지, 실패해도 던지지 않는지 본다. notify는 가짜로 바꾼다.

import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { getDb } from '@/db';

const state = vi.hoisted(() => ({
  afterTasks: [] as (() => Promise<void>)[],
  notified: [] as unknown[],
  row: null as unknown,
  notifyError: null as Error | null,
  keptRows: [] as unknown[],
  keptReads: [] as unknown[],
  recipients: [] as unknown[],
  targets: [] as unknown[],
  windowDesignerIds: [] as string[],
  canceller: null as { ownerId: string; role: 'owner' | 'manager' } | null,
  cancellerReads: [] as unknown[],
  changedByDispute: false,
}));

vi.mock('next/server', () => ({
  after: (task: () => Promise<void>) => {
    state.afterTasks.push(task);
  },
}));
vi.mock('@/server/slot-windows/store', () => ({
  // 마감 때 남겼다가 닫힌 칸 고르기는 slot-windows/owner-store.db.test.ts가 실제 DB로 본다
  readReleasedKeptSlots: async (_db: unknown, slotIds: unknown) => {
    state.keptReads.push(slotIds);
    return state.keptRows;
  },
}));
// 누구를 고르는지는 shop-recipients.db.test.ts가 실제 DB로 본다
vi.mock('./shop-recipients', () => ({
  readShopRecipients: async (_db: unknown, target: unknown) => {
    state.targets.push(target);
    return state.recipients;
  },
  readWindowDesignerIds: async () => state.windowDesignerIds,
}));
vi.mock('./dispute-cancel-store', () => ({
  isChangedToOwnerFault: async () => state.changedByDispute,
}));
// 샵에서 누가 취소했는지 찾는 것은 tests/flows/manager-cancel.db.test.ts가 실제 DB로 본다
vi.mock('./shop-cancel-store', () => ({
  readShopCanceller: async (_db: unknown, input: unknown) => {
    state.cancellerReads.push(input);
    return state.canceller;
  },
}));
vi.mock('./notify', () => ({
  notify: async (_db: unknown, input: unknown) => {
    if (state.notifyError) throw state.notifyError;
    state.notified.push(input);
  },
}));

const {
  KEPT_SLOT_RESERVED_NOTE,
  notifyAgreedCancelRequested,
  notifyAgreedCancelResult,
  notifyFeeGradeChanged,
  notifyInquiryAnswered,
  notifyKeptWindowSlotsReleased,
  notifyMemberDisconnected,
  notifyMemberJoined,
  notifyMemberLeft,
  notifyMemberManagerChanged,
  notifyMemberRemoved,
  notifyMembersShopClosed,
  notifyNoShow,
  notifyNoShowReversed,
  notifyOptionRefundEscalated,
  notifyOptionRefundAnsweredByAdmin,
  notifyOptionRefundRejected,
  notifyOptionRefundRequested,
  notifyOptionSkippedRefund,
  notifyOwnerFaultCancelled,
  notifyOwnerFaultCancelledByAdmin,
  notifyPaymentAutoCancelled,
  notifyPayoutAccountChanged,
  notifyPublishPauseChanged,
  notifyReservationCancelled,
  notifyReservationConfirmed,
  notifyReservationVoided,
  notifySettlementHeld,
  notifySettlementReleased,
  notifyShopReviewed,
  notifySlotForceClosed,
  notifyVisitRecordedByAdmin,
  notifyWindowForceClosed,
  optionSkippedCustomerBody,
  sendAgreedCancelResult,
  sendDocReissueRequest,
  sendOptionRefundEscalated,
  sendOptionRefundUnanswered,
  visitRecordedByAdminBody,
  voidedCustomerBody,
  sendOwnerFaultCancelled,
} = await import('./alerts');

/** 어떤 조인이든 where에서 state.row를 돌려주는 가짜 */
const db = (() => {
  const chain = {
    from: () => chain,
    innerJoin: () => chain,
    leftJoin: () => chain,
    where: async () => (state.row ? [state.row] : []),
  };
  return { select: () => chain } as unknown as ReturnType<typeof getDb>;
})();

const runAfterTasks = () => Promise.all(state.afterTasks.map((task) => task()));

beforeEach(() => {
  state.afterTasks = [];
  state.notified = [];
  state.notifyError = null;
  state.canceller = null;
  state.cancellerReads = [];
  state.changedByDispute = false;
  state.row = {
    customerUserId: 'customer-user',
    // 매물·예약 알림은 shopId·designerId로 받는 사람을 고르고, 원장님에게만 가는 알림(정산·심사·게시 멈춤·계정)은 이 값을 쓴다
    ownerUserId: 'owner-user',
    shopId: 'shop-1',
    designerId: 'designer-1',
    code: '123456789012',
    shopName: '샘플 헤어',
    menuName: '커트',
    startAt: new Date('2026-11-05T06:00:00.000Z'),
    slotId: 'slot-1',
    windowClosed: false,
    disputed: false,
  };
  state.keptRows = [];
  state.keptReads = [];
  state.recipients = [{ userId: 'owner-user', isOwner: true }];
  state.targets = [];
  state.windowDesignerIds = [];
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('notifyReservationConfirmed', () => {
  it('응답을 보낸 뒤에 보낸다', () => {
    notifyReservationConfirmed(db, 'r-1');
    expect(state.afterTasks).toHaveLength(1);
    expect(state.notified).toEqual([]);
  });

  it('고객과 원장님에게 각자의 문구와 주소로 보낸다(#131 표)', async () => {
    notifyReservationConfirmed(db, 'r-1');
    await runAfterTasks();
    expect(state.notified).toEqual([
      {
        userId: 'customer-user',
        accountType: 'customer',
        event: 'reservation.confirmed',
        dedupeKey: 'reservation.confirmed:customer:r-1',
        title: '예약이 확정됐어요',
        body: '샘플 헤어 · 11/5(목) 15:00',
        url: '/reservations/r-1',
      },
      {
        userId: 'owner-user',
        accountType: 'owner',
        event: 'reservation.confirmed',
        dedupeKey: 'reservation.confirmed:owner:r-1',
        title: '새 예약이 들어왔어요',
        body: '커트 · 11/5(목) 15:00',
        url: '/owner/reservations/r-1',
      },
    ]);
  });

  it('원장님이 시간대를 마감할 때 결제 중이라 남긴 칸이면 원장님 알림에 "마감 전에 결제를 시작한 손님"을 더한다(#308 ③-2)', async () => {
    state.row = { ...(state.row as object), windowClosed: true };
    notifyReservationConfirmed(db, 'r-1');
    await runAfterTasks();
    expect(KEPT_SLOT_RESERVED_NOTE).toBe('마감 전에 결제를 시작한 손님이에요');
    expect(state.notified).toMatchObject([
      { accountType: 'customer', body: '샘플 헤어 · 11/5(목) 15:00' },
      {
        accountType: 'owner',
        title: '새 예약이 들어왔어요',
        body: '커트 · 11/5(목) 15:00 · 마감 전에 결제를 시작한 손님이에요',
      },
    ]);
  });

  it('예약이 없으면 보내지 않는다', async () => {
    state.row = null;
    notifyReservationConfirmed(db, 'r-1');
    await runAfterTasks();
    expect(state.notified).toEqual([]);
  });

  it('알림이 실패해도 던지지 않고 로그만 남긴다', async () => {
    state.notifyError = new Error('r-1 저장 실패');
    notifyReservationConfirmed(db, 'r-1');
    await expect(runAfterTasks()).resolves.toBeDefined();
    expect(console.error).toHaveBeenCalledWith(
      '[notify] 알림 실패:',
      'reservation.confirmed',
      'Error',
    );
  });
});

describe('W16 ② 알림(#131 표 문구·주소)', () => {
  const BEFORE_START = new Date('2026-11-05T05:00:00.000Z');
  const RELIST_ALERT = {
    userId: 'owner-user',
    accountType: 'owner',
    event: 'reservation.cancelled',
    dedupeKey: 'reservation.cancelled:owner:r-1',
    title: '예약 건이 취소되었습니다',
    body: '동일한 매물을 재등록하시겠습니까?',
    url: '/owner/slots/slot-1/relist',
  };
  const OWNER_CANCELLED_ALERT = {
    userId: 'owner-user',
    accountType: 'owner',
    event: 'reservation.cancelled',
    dedupeKey: 'reservation.cancelled:owner:r-1',
    title: '예약이 취소됐어요',
    body: '커트 · 11/5(목) 15:00',
    url: '/owner/reservations/r-1',
  };
  const CUSTOMER_CANCELLED_ALERT = {
    userId: 'customer-user',
    accountType: 'customer',
    event: 'reservation.cancelled',
    dedupeKey: 'reservation.cancelled:customer:r-1',
    title: '예약이 취소됐어요',
    body: '환불 내용은 예약 상세에서 확인해 주세요',
    url: '/reservations/r-1',
  };

  it('고객 취소: 시작까지 20분 넘게 남았으면 원장님에게만 재등록 화면으로', async () => {
    notifyReservationCancelled(db, 'r-1', { by: 'customer', now: BEFORE_START });
    expect(state.notified).toEqual([]);
    await runAfterTasks();
    expect(state.notified).toEqual([RELIST_ALERT]);
  });

  // 시작은 06:00Z. 원장님은 시작까지 20분 넘게 남은 매물만 다시 올릴 수 있다(12/22 nnoinn, #931)
  it.each([
    ['20분 1초 남음', '2026-11-05T05:39:59.000Z', RELIST_ALERT],
    ['딱 20분 남음', '2026-11-05T05:40:00.000Z', OWNER_CANCELLED_ALERT],
    ['시작 시각', '2026-11-05T06:00:00.000Z', OWNER_CANCELLED_ALERT],
    ['시작이 지남', '2026-11-05T07:00:00.000Z', OWNER_CANCELLED_ALERT],
  ])(
    '시작까지 20분 이하로 남았거나 지났으면 재등록할 수 없어서 원장님에게 예약 상세로: %s',
    async (_name, now, expected) => {
      notifyReservationCancelled(db, 'r-1', { by: 'customer', now: new Date(now) });
      await runAfterTasks();
      expect(state.notified).toEqual([expected]);
    },
  );

  it('운영자 취소: 원장님 알림에 더해 고객에게도 그 예약 상세로(시작 전·뒤 모두)', async () => {
    notifyReservationCancelled(db, 'r-1', { by: 'admin', now: BEFORE_START });
    await runAfterTasks();
    // 원장님 쪽은 받는 사람을 먼저 읽어서 둘의 순서는 정해지지 않는다
    expect(state.notified).toHaveLength(2);
    expect(state.notified).toEqual(
      expect.arrayContaining([RELIST_ALERT, CUSTOMER_CANCELLED_ALERT]),
    );

    state.afterTasks = [];
    state.notified = [];
    notifyReservationCancelled(db, 'r-1', {
      by: 'admin',
      now: new Date('2026-11-05T07:00:00.000Z'),
    });
    await runAfterTasks();
    expect(state.notified).toHaveLength(2);
    expect(state.notified).toEqual(
      expect.arrayContaining([OWNER_CANCELLED_ALERT, CUSTOMER_CANCELLED_ALERT]),
    );
  });

  it('노쇼: 고객에게 그 예약 상세로', async () => {
    notifyNoShow(db, 'r-1');
    await runAfterTasks();
    expect(state.notified).toEqual([
      {
        userId: 'customer-user',
        accountType: 'customer',
        event: 'reservation.no_show',
        dedupeKey: 'reservation.no_show:customer:r-1',
        title: '노쇼로 처리됐어요',
        body: '잘못 처리됐으면 문의해 주세요',
        url: '/reservations/r-1',
      },
    ]);
  });

  it('결제 자동 취소: 고객에게 내 예약 목록으로(주문 기준으로 한 번)', async () => {
    notifyPaymentAutoCancelled(db, 'order-1');
    await runAfterTasks();
    expect(state.notified).toEqual([
      {
        userId: 'customer-user',
        accountType: 'customer',
        event: 'payment.auto_cancelled',
        dedupeKey: 'payment.auto_cancelled:customer:order-1',
        title: '결제가 취소됐어요',
        body: '결제가 취소되고 전액 환불돼요',
        url: '/reservations',
      },
    ]);
  });

  it('입점 승인·반려: 원장님에게 홈으로, 다시 심사하면 새로 가도록 심사 시각을 키에 넣는다', async () => {
    const reviewedAt = new Date('2026-11-09T01:00:00.000Z');
    notifyShopReviewed(db, { shopId: 'shop-1', decision: 'approve', reviewedAt });
    notifyShopReviewed(db, { shopId: 'shop-1', decision: 'reject', reviewedAt });
    await runAfterTasks();
    expect(state.notified).toEqual([
      {
        userId: 'owner-user',
        accountType: 'owner',
        event: 'shop.approved',
        dedupeKey: 'shop.approved:owner:shop-1:2026-11-09T01:00:00.000Z',
        title: '입점이 승인됐어요',
        body: '이제 매물을 올릴 수 있어요',
        url: '/owner',
      },
      {
        userId: 'owner-user',
        accountType: 'owner',
        event: 'shop.rejected',
        dedupeKey: 'shop.rejected:owner:shop-1:2026-11-09T01:00:00.000Z',
        title: '입점이 반려됐어요',
        body: '이유를 확인하고 다시 신청해 주세요',
        url: '/owner',
      },
    ]);
  });

  it('등록증 다시 발급(A-115, #907): 승인 전에는 다시 올려 달라고, 승인된 샵은 카카오톡 채널로 보내 달라고 올린 등록증마다 한 번', async () => {
    const uploadedAt = new Date('2026-12-14T00:00:00.000Z');
    const shop = { shopId: 'shop-1', ownerUserId: 'owner-user', uploadedAt };
    await sendDocReissueRequest(db, { ...shop, approved: false });
    await sendDocReissueRequest(db, { ...shop, approved: true });
    const sent = {
      userId: 'owner-user',
      accountType: 'owner',
      event: 'shop.doc_reissue',
      dedupeKey: 'shop.doc_reissue:owner:shop-1:2026-12-14T00:00:00.000Z',
      url: '/owner/settings/business',
    };
    expect(state.notified).toEqual([
      {
        ...sent,
        title: '사업자등록증을 다시 올려 주세요',
        body: '[홈택스]에서 [사업자등록증]을 다시 발급해서 올려 주세요.',
      },
      {
        ...sent,
        title: '사업자등록증을 다시 보내 주세요',
        body: '[홈택스]에서 [사업자등록증]을 다시 발급해서 투리 카카오톡 채널로 보내 주세요.',
      },
    ]);
  });

  it('정산 계좌 변경: 원장님에게 계좌 설정으로, 은행·뒷자리는 넣지 않고 바꿀 때마다 새로 간다(#295)', async () => {
    state.row = { ownerUserId: 'owner-user' };
    notifyPayoutAccountChanged(db, { shopId: 'shop-1', changeId: 'change-1' });
    notifyPayoutAccountChanged(db, { shopId: 'shop-1', changeId: 'change-2' });
    expect(state.notified).toEqual([]);
    await runAfterTasks();
    expect(state.notified).toEqual([
      {
        userId: 'owner-user',
        accountType: 'owner',
        event: 'payout_account.changed',
        dedupeKey: 'payout_account.changed:owner:change-1',
        title: '정산 계좌가 바뀌었어요',
        body: '직접 바꾸지 않았다면 바로 문의해 주세요',
        url: '/owner/settings/payout',
      },
      expect.objectContaining({ dedupeKey: 'payout_account.changed:owner:change-2' }),
    ]);
  });

  it('합의 후 취소 요청: 고객에게 내 예약 상세로, 다시 요청하면 새로 간다(#301)', async () => {
    notifyAgreedCancelRequested(db, { reservationId: 'r-1', requestId: 'q-1', managerId: null });
    expect(state.notified).toEqual([]);
    await runAfterTasks();
    expect(state.notified).toEqual([
      {
        userId: 'customer-user',
        accountType: 'customer',
        event: 'reservation.agreed_cancel_requested',
        dedupeKey: 'reservation.agreed_cancel_requested:customer:q-1',
        title: '원장님이 합의 후 취소를 요청했어요',
        body: '샘플 헤어 · 11/5(목) 15:00',
        url: '/reservations/r-1',
      },
    ]);
  });

  it('합의 후 취소 요청: 매니저가 했으면 그 사람을 뺀 샵에도 알린다(S-415, MEMBER-23)', async () => {
    notifyAgreedCancelRequested(db, {
      reservationId: 'r-1',
      requestId: 'q-1',
      managerId: 'manager-1',
    });
    await runAfterTasks();
    expect(state.targets).toEqual([
      { shopId: 'shop-1', designerIds: ['designer-1'], exceptOwnerId: 'manager-1' },
    ]);
    expect(state.notified).toEqual([
      expect.objectContaining({ userId: 'customer-user' }),
      {
        userId: 'owner-user',
        accountType: 'owner',
        event: 'reservation.agreed_cancel_requested_by_manager',
        dedupeKey: 'reservation.agreed_cancel_requested_by_manager:owner:q-1',
        title: '매니저가 합의 후 취소를 요청했어요',
        body: '커트 · 11/5(목) 15:00',
        url: '/owner/reservations/r-1',
      },
    ]);
  });

  it('합의 후 취소 결과: 원장님에게 원장님 예약 상세로(동의·거절·만료, 재등록 안내 없음)', async () => {
    notifyAgreedCancelResult(db, { reservationId: 'r-1', requestId: 'q-1', result: 'declined' });
    await runAfterTasks();
    await sendAgreedCancelResult(db, { reservationId: 'r-1', requestId: 'q-1', result: 'expired' });
    await sendAgreedCancelResult(db, { reservationId: 'r-1', requestId: 'q-2', result: 'agreed' });
    expect(state.notified).toEqual([
      {
        userId: 'owner-user',
        accountType: 'owner',
        event: 'reservation.agreed_cancel_declined',
        dedupeKey: 'reservation.agreed_cancel_declined:owner:q-1',
        title: '손님이 합의 후 취소에 동의하지 않았어요',
        body: '커트 · 11/5(목) 15:00',
        url: '/owner/reservations/r-1',
      },
      expect.objectContaining({
        event: 'reservation.agreed_cancel_expired',
        title: '합의 후 취소 요청이 만료됐어요',
      }),
      expect.objectContaining({
        event: 'reservation.agreed_cancel_agreed',
        title: '손님이 합의 후 취소에 동의했어요',
        dedupeKey: 'reservation.agreed_cancel_agreed:owner:q-2',
      }),
    ]);
  });

  it('대상을 찾지 못하면 보내지 않고, 보내다 실패해도 던지지 않는다', async () => {
    state.row = null;
    notifyReservationCancelled(db, 'r-x', { by: 'admin', now: new Date() });
    notifyPaymentAutoCancelled(db, 'order-x');
    notifyPayoutAccountChanged(db, { shopId: 'shop-x', changeId: 'change-x' });
    await runAfterTasks();
    expect(state.notified).toEqual([]);

    state.row = { customerUserId: 'customer-user', shopId: 'shop-1', slotId: 's' };
    state.notifyError = new Error('push down');
    notifyNoShow(db, 'r-1');
    await expect(runAfterTasks()).resolves.toBeDefined();
    expect(console.error).toHaveBeenCalled();
  });
});

describe('notifyKeptWindowSlotsReleased', () => {
  it('마감 때 남겼다가 결제 없이 닫힌 칸마다 원장님에게 칸 시각·서비스를 알린다(#308 ③-2)', async () => {
    state.keptRows = [
      {
        slotId: 'slot-7',
        shopId: 'shop-1',
        designerId: null,
        menuName: '커트',
        startAt: new Date('2026-11-14T05:00:00.000Z'),
        endAt: new Date('2026-11-14T06:00:00.000Z'),
      },
    ];
    notifyKeptWindowSlotsReleased(db, ['slot-7', 'slot-8']);
    expect(state.notified).toEqual([]);
    await runAfterTasks();
    expect(state.keptReads).toEqual([['slot-7', 'slot-8']]);
    expect(state.notified).toEqual([
      {
        userId: 'owner-user',
        accountType: 'owner',
        event: 'window.kept_slot_released',
        dedupeKey: 'window.kept_slot_released:owner:slot-7',
        title: '마감한 시간대의 남은 칸도 닫았어요',
        body: '결제가 끝나지 않아 11/14(토) 14:00~15:00(커트)도 닫았어요',
        url: '/owner',
      },
    ]);
  });

  it('자정을 넘겨 끝나는 칸은 끝 시각에 "(익일)"을 붙인다(끝나는 시각 표기 11/13)', async () => {
    state.keptRows = [
      {
        slotId: 'slot-late',
        shopId: 'shop-1',
        designerId: null,
        menuName: '커트',
        // 한국 시간 11/14(토) 23:00 ~ 11/15 01:00
        startAt: new Date('2026-11-14T14:00:00.000Z'),
        endAt: new Date('2026-11-14T16:00:00.000Z'),
      },
    ];
    notifyKeptWindowSlotsReleased(db, ['slot-late']);
    await runAfterTasks();
    expect(state.notified).toMatchObject([
      { body: '결제가 끝나지 않아 11/14(토) 23:00~01:00(익일)(커트)도 닫았어요' },
    ]);
  });

  it('고른 칸이 없으면 보내지 않고, 칸 id가 없으면 읽지도 않는다', async () => {
    notifyKeptWindowSlotsReleased(db, ['slot-9']);
    await runAfterTasks();
    expect(state.notified).toEqual([]);
    notifyKeptWindowSlotsReleased(db, []);
    expect(state.afterTasks).toHaveLength(1);
  });
});

describe('운영자 대신 처리·노쇼 되돌리기 (#373 ③, 11/16)', () => {
  it('운영자가 대신 방문·노쇼로 처리하면 원장님에게만, 결과마다 다른 제목으로 그 예약 상세로', async () => {
    notifyVisitRecordedByAdmin(db, 'r-1', 'no_show');
    notifyVisitRecordedByAdmin(db, 'r-2', 'visited');
    await runAfterTasks();
    expect(state.notified).toEqual([
      {
        userId: 'owner-user',
        accountType: 'owner',
        event: 'reservation.visit_recorded_by_admin',
        dedupeKey: 'reservation.visit_recorded_by_admin:owner:r-1',
        title: '운영자가 예약을 노쇼로 처리했어요',
        body: '커트 · 11/5(목) 15:00',
        url: '/owner/reservations/r-1',
      },
      expect.objectContaining({
        userId: 'owner-user',
        title: '운영자가 예약을 방문으로 처리했어요',
        url: '/owner/reservations/r-2',
      }),
    ]);
  });

  it('방문 완료 때 하지 않은 옵션을 뺐으면 정산에서 빠진다고 덧붙인다(S-111 ②, 12/10)', async () => {
    notifyVisitRecordedByAdmin(db, 'r-1', 'visited', {
      skippedOptionNames: ['기장 추가(어깨 아래)', '클리닉'],
    });
    await runAfterTasks();
    expect(state.notified).toEqual([
      expect.objectContaining({
        userId: 'owner-user',
        title: '운영자가 예약을 방문으로 처리했어요',
        body: '커트 · 11/5(목) 15:00. 하지 않은 옵션(기장 추가(어깨 아래), 클리닉)은 정산에서 빠져요',
      }),
    ]);
  });

  it('본문: 뺀 옵션이 없으면 메뉴·시각만', () => {
    const alert = { menuName: '커트', startAt: new Date('2026-11-05T06:00:00.000Z') };
    expect(visitRecordedByAdminBody(alert, [])).toBe('커트 · 11/5(목) 15:00');
    expect(visitRecordedByAdminBody(alert, ['클리닉'])).toBe(
      '커트 · 11/5(목) 15:00. 하지 않은 옵션(클리닉)은 정산에서 빠져요',
    );
  });

  it('본문: 같이 답한 옵션 환불 신청에서 거절한 옵션을 덧붙인다(S-111 ③)', async () => {
    notifyVisitRecordedByAdmin(db, 'r-1', 'visited', {
      skippedOptionNames: ['클리닉'],
      rejectedOptionNames: ['기장 추가', '파츠'],
    });
    notifyVisitRecordedByAdmin(db, 'r-2', 'visited', { rejectedOptionNames: ['기장 추가'] });
    await runAfterTasks();
    expect(state.notified).toEqual([
      expect.objectContaining({
        body: '커트 · 11/5(목) 15:00. 하지 않은 옵션(클리닉)은 정산에서 빠져요. 환불 신청을 거절한 옵션: 기장 추가, 파츠',
      }),
      expect.objectContaining({
        body: '커트 · 11/5(목) 15:00. 환불 신청을 거절한 옵션: 기장 추가',
      }),
    ]);
  });

  it('노쇼를 되돌리면 손님과 원장님에게 각자의 문구로', async () => {
    notifyNoShowReversed(db, 'r-1');
    await runAfterTasks();
    expect(state.notified).toEqual([
      {
        userId: 'customer-user',
        accountType: 'customer',
        event: 'reservation.no_show_reversed',
        dedupeKey: 'reservation.no_show_reversed:customer:r-1',
        title: '노쇼 처리가 취소됐어요',
        body: '샘플 헤어 · 11/5(목) 15:00 예약이 방문으로 바뀌었어요',
        url: '/reservations/r-1',
      },
      {
        userId: 'owner-user',
        accountType: 'owner',
        event: 'reservation.no_show_reversed',
        dedupeKey: 'reservation.no_show_reversed:owner:r-1',
        title: '운영자가 노쇼를 방문으로 바꿨어요',
        body: '커트 · 11/5(목) 15:00',
        url: '/owner/reservations/r-1',
      },
    ]);
  });

  it('예약이 없으면 보내지 않는다', async () => {
    state.row = null;
    notifyVisitRecordedByAdmin(db, 'r-x', 'no_show');
    notifyNoShowReversed(db, 'r-x');
    await runAfterTasks();
    expect(state.notified).toEqual([]);
  });
});

describe('원장님 귀책 취소 (#419, 11/15 nnoinn 문구)', () => {
  it('운영자가 대신 취소하면(#373 ③-2) 원장님에게 메뉴·시각과 패널티를 알린다', async () => {
    notifyOwnerFaultCancelledByAdmin(db, 'r-1');
    await runAfterTasks();
    expect(state.notified).toEqual([
      {
        userId: 'owner-user',
        accountType: 'owner',
        event: 'reservation.owner_fault_cancelled_by_admin',
        dedupeKey: 'reservation.owner_fault_cancelled_by_admin:owner:r-1',
        title: '운영자가 원장님 사정으로 예약을 취소했어요',
        body: '커트 · 11/5(목) 15:00. 패널티 5,000원은 정산에서 빼요',
        url: '/owner/reservations/r-1',
      },
    ]);
  });

  it('매니저가 했으면 그 사람을 뺀 샵에도 알린다. 패널티는 원장님에게만 적는다(S-415, MEMBER-23)', async () => {
    state.canceller = { ownerId: 'manager-1', role: 'manager' };
    state.recipients = [
      { userId: 'owner-user', isOwner: true },
      { userId: 'designer-user', isOwner: false },
    ];
    notifyOwnerFaultCancelled(db, 'r-1', { couponReturned: false });
    await runAfterTasks();
    expect(state.cancellerReads).toEqual([{ reservationId: 'r-1', shopId: 'shop-1' }]);
    expect(state.targets).toEqual([
      { shopId: 'shop-1', designerIds: ['designer-1'], exceptOwnerId: 'manager-1' },
    ]);
    const toShop = {
      accountType: 'owner',
      event: 'reservation.owner_fault_cancelled_by_manager',
      dedupeKey: 'reservation.owner_fault_cancelled_by_manager:owner:r-1',
      title: '매니저가 원장님 사정으로 예약을 취소했어요',
      url: '/owner/reservations/r-1',
    };
    expect(state.notified).toEqual([
      expect.objectContaining({ userId: 'customer-user' }),
      {
        ...toShop,
        userId: 'owner-user',
        body: '커트 · 11/5(목) 15:00. 패널티 5,000원은 정산에서 빼요',
      },
      { ...toShop, userId: 'designer-user', body: '커트 · 11/5(목) 15:00' },
    ]);
  });

  it('원장님이 직접 했으면 원장님을 뺀 매니저와 그 매물 디자이너에게도 알린다. 패널티는 적지 않는다(12/29 nnoinn, MEMBER-23)', async () => {
    state.canceller = { ownerId: 'owner-1', role: 'owner' };
    state.recipients = [
      { userId: 'manager-user', isOwner: false },
      { userId: 'designer-user', isOwner: false },
    ];
    notifyOwnerFaultCancelled(db, 'r-1', { couponReturned: false });
    await runAfterTasks();
    expect(state.targets).toEqual([
      { shopId: 'shop-1', designerIds: ['designer-1'], exceptOwnerId: 'owner-1' },
    ]);
    const toStaff = {
      accountType: 'owner',
      event: 'reservation.owner_fault_cancelled_by_owner',
      dedupeKey: 'reservation.owner_fault_cancelled_by_owner:owner:r-1',
      title: '원장님이 예약을 취소했어요',
      body: '커트 · 11/5(목) 15:00',
      url: '/owner/reservations/r-1',
    };
    expect(state.notified).toEqual([
      expect.objectContaining({ userId: 'customer-user' }),
      { ...toStaff, userId: 'manager-user' },
      { ...toStaff, userId: 'designer-user' },
    ]);
  });

  it('이의제기로 시작한 뒤에 바뀌었으면(A-104) 샵 모두에게 알린다. 손님 문구는 같고 패널티는 원장님에게만 적는다', async () => {
    state.changedByDispute = true;
    state.recipients = [
      { userId: 'owner-user', isOwner: true },
      { userId: 'designer-user', isOwner: false },
    ];
    notifyOwnerFaultCancelled(db, 'r-1', { couponReturned: false });
    await runAfterTasks();
    expect(state.targets).toEqual([{ shopId: 'shop-1', designerIds: ['designer-1'] }]);
    const toShop = {
      accountType: 'owner',
      event: 'reservation.owner_fault_cancelled_by_dispute',
      dedupeKey: 'reservation.owner_fault_cancelled_by_dispute:owner:r-1',
      title: '이의제기를 확인해 원장님 사정 취소로 바꿨어요',
      url: '/owner/reservations/r-1',
    };
    expect(state.notified).toEqual([
      expect.objectContaining({
        userId: 'customer-user',
        title: '원장님 사정으로 예약이 취소됐어요',
        body: '결제한 금액을 모두 돌려드리고 3,000원 쿠폰을 드렸어요',
      }),
      {
        ...toShop,
        userId: 'owner-user',
        body: '커트 · 11/5(목) 15:00. 패널티 5,000원은 정산에서 빼요',
      },
      { ...toShop, userId: 'designer-user', body: '커트 · 11/5(목) 15:00' },
    ]);
  });

  it('손님에게는 누가 했든 그 예약 상세로. 쓴 쿠폰을 돌려줬으면 그것도 알린다. 샵에서 한 기록이 없으면 샵에는 보내지 않는다', async () => {
    notifyOwnerFaultCancelled(db, 'r-1', { couponReturned: false });
    notifyOwnerFaultCancelled(db, 'r-2', { couponReturned: true });
    await runAfterTasks();
    expect(state.notified).toEqual([
      {
        userId: 'customer-user',
        accountType: 'customer',
        event: 'reservation.owner_fault_cancelled',
        dedupeKey: 'reservation.owner_fault_cancelled:customer:r-1',
        title: '원장님 사정으로 예약이 취소됐어요',
        body: '결제한 금액을 모두 돌려드리고 3,000원 쿠폰을 드렸어요',
        url: '/reservations/r-1',
      },
      expect.objectContaining({
        userId: 'customer-user',
        body: '결제한 금액을 모두 돌려드리고 3,000원 쿠폰을 드렸어요. 사용하신 쿠폰도 돌려드렸어요',
        url: '/reservations/r-2',
      }),
    ]);
    // 샵에서 한 기록이 없어도(운영자가 한 취소) 실패하지 않는다. 실패하면 빠진 알림 작업이 실패로 센다
    await expect(
      sendOwnerFaultCancelled(db, 'r-3', { couponReturned: false }),
    ).resolves.toBeUndefined();
    expect(state.targets).toEqual([]);
  });

  it('예약이 없으면 보내지 않는다', async () => {
    state.row = null;
    notifyOwnerFaultCancelled(db, 'r-x', { couponReturned: true });
    await runAfterTasks();
    expect(state.notified).toEqual([]);
  });
});

describe('예약 무효 (A-108, #423 11/15 nnoinn 문구)', () => {
  it('손님에게는 돌려준 금액(쓴 쿠폰도 돌려줬으면 그것도), 원장님에게는 요청을 처리했고 정산에서 빠진다고', async () => {
    notifyReservationVoided(db, 'r-1', { refundAmount: 29_400, couponReturned: true });
    await runAfterTasks();
    expect(state.notified).toEqual([
      {
        userId: 'customer-user',
        accountType: 'customer',
        event: 'reservation.voided',
        dedupeKey: 'reservation.voided:customer:r-1',
        title: '예약이 무효 처리됐어요',
        body: '29,400원을 돌려드렸어요. 사용하신 쿠폰도 돌려드렸어요',
        url: '/reservations/r-1',
      },
      {
        userId: 'owner-user',
        accountType: 'owner',
        event: 'reservation.voided',
        dedupeKey: 'reservation.voided:owner:r-1',
        title: '요청하신 예약 무효를 처리했어요',
        body: '예약번호 1234-5678-9012 · 정산에서 빠져요',
        url: '/owner/reservations/r-1',
      },
    ]);
  });

  it('손님 본문: 돌려준 돈이 없으면 금액을 말하지 않는다(이미 다 돌려줬거나 쿠폰으로 0원 결제)', () => {
    expect(voidedCustomerBody(42_000, false)).toBe('42,000원을 돌려드렸어요');
    expect(voidedCustomerBody(0, true)).toBe('사용하신 쿠폰을 돌려드렸어요');
    expect(voidedCustomerBody(0, false)).toBe('자세한 내용은 예약 상세에서 확인해 주세요');
  });

  it('예약이 없으면 보내지 않는다', async () => {
    state.row = null;
    notifyReservationVoided(db, 'r-x', { refundAmount: 1_000, couponReturned: false });
    await runAfterTasks();
    expect(state.notified).toEqual([]);
  });
});

describe('하지 않은 옵션 돌려주기 (S-111 ②, #659 고를 것 3 승인 문구)', () => {
  it('손님에게만, 뺀 옵션 이름과 실제로 돌려준 금액을 알리고 누르면 그 예약 상세로', async () => {
    notifyOptionSkippedRefund(db, 'r-1', {
      refundAmount: 15_000,
      optionNames: ['기장 추가(어깨 아래)', '클리닉'],
    });
    await runAfterTasks();
    expect(state.notified).toEqual([
      {
        userId: 'customer-user',
        accountType: 'customer',
        event: 'reservation.option_skipped_refunded',
        dedupeKey: 'reservation.option_skipped_refunded:customer:r-1',
        title: '하지 않은 옵션 금액을 돌려드려요',
        body: '하지 않은 옵션 기장 추가(어깨 아래), 클리닉 15,000원을 돌려드려요',
        url: '/reservations/r-1',
      },
    ]);
  });

  it('본문: 이름을 모르면(주문에 없는 id) 금액만 말한다', () => {
    expect(optionSkippedCustomerBody(5_000, ['클리닉'])).toBe(
      '하지 않은 옵션 클리닉 5,000원을 돌려드려요',
    );
    expect(optionSkippedCustomerBody(5_000, [])).toBe('하지 않은 옵션 5,000원을 돌려드려요');
  });

  it('예약이 없으면 보내지 않는다', async () => {
    state.row = null;
    notifyOptionSkippedRefund(db, 'r-x', { refundAmount: 5_000, optionNames: ['클리닉'] });
    await runAfterTasks();
    expect(state.notified).toEqual([]);
  });
});

describe('받지 않은 옵션 환불 신청 (S-111 ③, #825)', () => {
  it('원장님에게만, 서비스·시작 시각·신청한 옵션과 답할 시간을 알리고 누르면 원장님 예약 상세로, 신청마다 한 번', async () => {
    notifyOptionRefundRequested(db, {
      reservationId: 'r-1',
      requestId: 'q-1',
      optionNames: ['기장 추가', '클리닉'],
    });
    expect(state.notified).toEqual([]);
    await runAfterTasks();
    expect(state.notified).toEqual([
      {
        userId: 'owner-user',
        accountType: 'owner',
        event: 'reservation.option_refund_requested',
        dedupeKey: 'reservation.option_refund_requested:owner:q-1',
        title: '손님이 받지 않은 옵션의 환불을 신청했어요',
        body: '커트 · 11/5(목) 15:00 · 기장 추가, 클리닉. 24시간 안에 답해 주세요',
        url: '/owner/reservations/r-1',
      },
    ]);
  });

  it('거절하면 손님에게만 거절한 옵션과 이의제기 기한을 알리고(일부면 제목이 다르다) 누르면 내 예약 상세로, 신청마다 한 번', async () => {
    const rejected = {
      reservationId: 'r-1',
      requestId: 'q-1',
      rejectedOptionNames: ['기장 추가', '클리닉'],
      partly: false,
      disputeDeadlineAt: new Date('2026-11-09T15:00:00+09:00'),
    };
    notifyOptionRefundRejected(db, rejected);
    notifyOptionRefundRejected(db, { ...rejected, requestId: 'q-2', partly: true });
    await runAfterTasks();
    expect(state.notified).toEqual([
      {
        userId: 'customer-user',
        accountType: 'customer',
        event: 'reservation.option_refund_rejected',
        dedupeKey: 'reservation.option_refund_rejected:customer:q-1',
        title: '원장님이 옵션 환불 신청을 거절했어요',
        body: '커트 · 11/5(목) 15:00 · 거절한 옵션: 기장 추가, 클리닉. 11/9(월) 15:00까지 이의제기할 수 있어요',
        url: '/reservations/r-1',
      },
      expect.objectContaining({
        dedupeKey: 'reservation.option_refund_rejected:customer:q-2',
        title: '원장님이 옵션 환불 신청의 일부를 거절했어요',
      }),
    ]);
  });

  it('운영자가 대신 거절했으면 제목이 운영자가로 시작한다', async () => {
    const rejected = {
      reservationId: 'r-1',
      rejectedOptionNames: ['기장 추가'],
      disputeDeadlineAt: new Date('2026-11-09T15:00:00+09:00'),
      byAdmin: true,
    };
    notifyOptionRefundRejected(db, { ...rejected, requestId: 'q-1', partly: false });
    notifyOptionRefundRejected(db, { ...rejected, requestId: 'q-2', partly: true });
    await runAfterTasks();
    expect(state.notified).toEqual([
      expect.objectContaining({ title: '운영자가 옵션 환불 신청을 거절했어요' }),
      expect.objectContaining({ title: '운영자가 옵션 환불 신청의 일부를 거절했어요' }),
    ]);
  });

  it('운영자가 대신 답하면 원장님에게만 돌려준 옵션(정산에서 빠짐)과 거절한 옵션을 알린다, 신청마다 한 번', async () => {
    const answered = { reservationId: 'r-1', requestId: 'q-1' };
    notifyOptionRefundAnsweredByAdmin(db, {
      ...answered,
      refundedOptionNames: ['기장 추가', '클리닉'],
      rejectedOptionNames: ['파츠'],
    });
    notifyOptionRefundAnsweredByAdmin(db, {
      ...answered,
      requestId: 'q-2',
      refundedOptionNames: [],
      rejectedOptionNames: ['파츠'],
    });
    notifyOptionRefundAnsweredByAdmin(db, {
      ...answered,
      requestId: 'q-3',
      refundedOptionNames: ['클리닉'],
      rejectedOptionNames: [],
    });
    await runAfterTasks();
    expect(state.notified).toEqual([
      {
        userId: 'owner-user',
        accountType: 'owner',
        event: 'reservation.option_refund_answered_by_admin',
        dedupeKey: 'reservation.option_refund_answered_by_admin:owner:q-1',
        title: '운영자가 옵션 환불 신청에 답했어요',
        body: '커트 · 11/5(목) 15:00. 돌려준 옵션(기장 추가, 클리닉)은 정산에서 빠져요. 거절한 옵션: 파츠',
        url: '/owner/reservations/r-1',
      },
      expect.objectContaining({
        dedupeKey: 'reservation.option_refund_answered_by_admin:owner:q-2',
        body: '커트 · 11/5(목) 15:00. 거절한 옵션: 파츠',
      }),
      expect.objectContaining({
        body: '커트 · 11/5(목) 15:00. 돌려준 옵션(클리닉)은 정산에서 빠져요',
      }),
    ]);
  });

  it('이미 이의제기를 접수한 예약이면 거절 알림에 이의제기 기한 대신 카카오톡 채널을 안내한다(한 예약에 한 번만 받는다)', async () => {
    state.row = { ...(state.row as object), disputed: true };
    notifyOptionRefundRejected(db, {
      reservationId: 'r-1',
      requestId: 'q-1',
      rejectedOptionNames: ['기장 추가'],
      partly: false,
      disputeDeadlineAt: new Date('2026-11-09T15:00:00+09:00'),
    });
    await runAfterTasks();
    expect(state.notified).toEqual([
      expect.objectContaining({
        userId: 'customer-user',
        title: '원장님이 옵션 환불 신청을 거절했어요',
        body: '커트 · 11/5(목) 15:00 · 거절한 옵션: 기장 추가. 문의는 투리 카카오톡 채널로 해 주세요',
      }),
    ]);
  });

  it('운영자 확인으로 넘어가면 손님에게만 알린다, 신청마다 한 번', async () => {
    notifyOptionRefundEscalated(db, { reservationId: 'r-1', requestId: 'q-1' });
    await runAfterTasks();
    expect(state.notified).toEqual([
      {
        userId: 'customer-user',
        accountType: 'customer',
        event: 'reservation.option_refund_escalated',
        dedupeKey: 'reservation.option_refund_escalated:customer:q-1',
        title: '옵션 환불 신청은 운영자가 확인할게요',
        body: '커트 · 11/5(목) 15:00. 확인이 끝나면 알려 드릴게요',
        url: '/reservations/r-1',
      },
    ]);
  });

  it('24시간 안에 답하지 않아 넘어가면 원장님에게도 알리고 누르면 원장님 예약 상세로, 신청마다 한 번(12/15 #863)', async () => {
    await sendOptionRefundUnanswered(db, { reservationId: 'r-1', requestId: 'q-1' });
    expect(state.afterTasks).toEqual([]);
    expect(state.notified).toEqual([
      {
        userId: 'owner-user',
        accountType: 'owner',
        event: 'reservation.option_refund_escalated',
        dedupeKey: 'reservation.option_refund_escalated:owner:q-1',
        title: '옵션 환불 신청에 답하지 않아 운영자가 확인해요',
        body: '커트 · 11/5(목) 15:00',
        url: '/owner/reservations/r-1',
      },
    ]);

    state.row = null;
    state.notified = [];
    await sendOptionRefundUnanswered(db, { reservationId: 'r-x', requestId: 'q-x' });
    expect(state.notified).toEqual([]);
  });

  it('24시간 넘기기(예약 작업)는 같은 알림을 바로 보내고, 실패하면 부른 쪽이 알게 던진다', async () => {
    await sendOptionRefundEscalated(db, { reservationId: 'r-1', requestId: 'q-1' });
    // 응답 뒤로 미루지 않는다
    expect(state.afterTasks).toEqual([]);
    expect(state.notified).toEqual([
      expect.objectContaining({
        userId: 'customer-user',
        accountType: 'customer',
        dedupeKey: 'reservation.option_refund_escalated:customer:q-1',
      }),
    ]);

    state.notifyError = new Error('push down');
    await expect(
      sendOptionRefundEscalated(db, { reservationId: 'r-1', requestId: 'q-2' }),
    ).rejects.toThrow('push down');
  });

  it('신청으로 돌려준 알림은 방문 처리 때 돌려준 알림과 따로, 신청마다 한 번 간다', async () => {
    const refund = { refundAmount: 10_000, optionNames: ['클리닉'] };
    notifyOptionSkippedRefund(db, 'r-1', refund);
    notifyOptionSkippedRefund(db, 'r-1', { ...refund, optionRequestId: 'q-1' });
    await runAfterTasks();
    expect(state.notified.map((row) => (row as { dedupeKey: string }).dedupeKey)).toEqual([
      'reservation.option_skipped_refunded:customer:r-1',
      'reservation.option_skipped_refunded:customer:r-1:q-1',
    ]);
  });

  it('예약이 없으면 보내지 않는다', async () => {
    state.row = null;
    notifyOptionRefundRequested(db, {
      reservationId: 'r-x',
      requestId: 'q-x',
      optionNames: ['클리닉'],
    });
    notifyOptionRefundRejected(db, {
      reservationId: 'r-x',
      requestId: 'q-x',
      rejectedOptionNames: ['클리닉'],
      partly: false,
      disputeDeadlineAt: new Date('2026-11-09T15:00:00+09:00'),
    });
    notifyOptionRefundEscalated(db, { reservationId: 'r-x', requestId: 'q-x' });
    await runAfterTasks();
    expect(state.notified).toEqual([]);
  });
});

describe('운영자가 바꾼 수수료 등급 (A-118, OPS-57)', () => {
  const now = new Date('2028-01-10T13:00:00+09:00');

  it('원장님에게만 바뀐 등급을 알리고, 끝냈을 때는 고른 사유를 앞에, 문의 안내를 뒤에 붙인다', async () => {
    notifyFeeGradeChanged(db, {
      shopId: 'shop-1',
      changeKey: 'given:g-1',
      change: {
        before: 'standard',
        after: 'excellent',
        endsAt: new Date('2028-02-01T00:00:00+09:00'),
      },
      code: null,
      now,
    });
    notifyFeeGradeChanged(db, {
      shopId: 'shop-1',
      changeKey: 'ended:g-1',
      change: { before: 'partner', after: 'standard', endsAt: null },
      code: 'false_listing',
      now,
    });
    expect(state.notified).toEqual([]);
    await runAfterTasks();
    const common = {
      userId: 'owner-user',
      accountType: 'owner',
      event: 'fee_grade.changed',
      url: '/owner/account',
    };
    expect(state.notified).toEqual([
      {
        ...common,
        dedupeKey: 'fee_grade.changed:owner:given:g-1',
        title: '우수 혜택을 받게 됐어요',
        body: '1월 31일까지 플랫폼 수수료를 받지 않아요. 결제 수수료는 따로 있어요',
      },
      {
        ...common,
        dedupeKey: 'fee_grade.changed:owner:ended:g-1',
        title: '파트너가 끝났어요',
        body: '허위 매물을 올린 것을 확인했어요. 정식 출시 뒤 확정되는 예약부터 플랫폼 수수료가 할인율에 따라 6~10%예요. 이미 확정된 예약은 그대로예요. 문의는 투리 카카오톡 채널로 해 주세요',
      },
    ]);
  });

  it('원장님을 찾지 못하면 보내지 않는다', async () => {
    state.row = null;
    notifyFeeGradeChanged(db, {
      shopId: 'shop-x',
      changeKey: 'given:g-x',
      change: { before: 'standard', after: 'partner', endsAt: null },
      code: null,
      now,
    });
    await runAfterTasks();
    expect(state.notified).toEqual([]);
  });
});

describe('운영자 매물 관리 (#373 ④, 운영자가 쓴 사유는 숨기고 고른 사유를 보낸다 #489)', () => {
  const CONTACT = '문의는 투리 카카오톡 채널로 해 주세요';
  const changedAt = new Date('2026-11-16T09:00:00.000Z');

  it('게시를 멈추면 고른 사유와 다음에 할 일을, 다시 열면 확인 끝을 원장님에게만, 바꾼 시각마다 한 번', async () => {
    state.row = { ...(state.row as object), noticeCode: 'shop_info_check' };
    notifyPublishPauseChanged(db, { shopId: 'shop-1', paused: true, changedAt });
    notifyPublishPauseChanged(db, { shopId: 'shop-1', paused: false, changedAt });
    await runAfterTasks();
    expect(state.notified).toEqual([
      {
        userId: 'owner-user',
        accountType: 'owner',
        event: 'shop.publish_paused',
        dedupeKey: `shop.publish_paused:owner:shop-1:${changedAt.toISOString()}`,
        title: '새 매물 등록이 잠시 멈췄어요',
        body: `입점 정보 확인이 필요해요. 내 계정에서 사업자 정보를 확인해 주세요. 이미 올린 매물과 예약은 그대로예요. ${CONTACT}`,
        url: '/owner',
      },
      {
        userId: 'owner-user',
        accountType: 'owner',
        event: 'shop.publish_resumed',
        dedupeKey: `shop.publish_resumed:owner:shop-1:${changedAt.toISOString()}`,
        title: '새 매물을 다시 올릴 수 있어요',
        body: '운영자 확인이 끝났어요',
        url: '/owner',
      },
    ]);
  });

  it('매물·시간대 매물을 강제 마감하면 원장님에게만 메뉴·시각, 고른 사유와 다음에 할 일, 문의 안내를 보낸다', async () => {
    state.row = {
      ...(state.row as object),
      shopId: 'shop-1',
      endAt: new Date('2026-11-05T09:00:00.000Z'),
      noticeCode: 'listing_mismatch',
    };
    notifySlotForceClosed(db, 'slot-1');
    notifyWindowForceClosed(db, 'window-1');
    await runAfterTasks();
    const NOTICE = '매물 정보가 실제와 달라요(가격·시간·서비스). 정보를 고쳐서 다시 올려 주세요';
    expect(state.notified).toEqual([
      {
        userId: 'owner-user',
        accountType: 'owner',
        event: 'slot.force_closed',
        dedupeKey: 'slot.force_closed:owner:slot-1',
        title: '운영자가 매물을 마감했어요',
        body: `커트 · 11/5(목) 15:00. ${NOTICE}. ${CONTACT}`,
        url: '/owner',
      },
      expect.objectContaining({
        userId: 'owner-user',
        accountType: 'owner',
        event: 'window.force_closed',
        dedupeKey: 'window.force_closed:owner:window-1',
        title: '운영자가 시간대 매물을 마감했어요',
        url: '/owner',
      }),
    ]);
    const windowBody = (state.notified[1] as { body: string }).body;
    expect(windowBody).toMatch(/^11\/5\(목\) 15:00~.*18:00\. /);
    expect(windowBody.endsWith(`. ${NOTICE}. 결제가 끝난 예약은 그대로예요. ${CONTACT}`)).toBe(
      true,
    );
  });

  it('기타는 다음에 할 일이 채널 안내라 문의 안내를 붙이지 않고, 원장님 요청은 다음에 할 일 없이, 코드를 못 읽으면 기타로 보낸다', async () => {
    state.row = { ...(state.row as object), shopId: 'shop-1', noticeCode: 'other' };
    notifySlotForceClosed(db, 'slot-1');
    await runAfterTasks();
    state.afterTasks = [];
    state.row = { ...(state.row as object), noticeCode: 'owner_request' };
    notifySlotForceClosed(db, 'slot-2');
    await runAfterTasks();
    state.afterTasks = [];
    state.row = { ...(state.row as object), noticeCode: null };
    notifyPublishPauseChanged(db, { shopId: 'shop-1', paused: true, changedAt });
    await runAfterTasks();
    expect(state.notified.map((sent) => (sent as { body: string }).body)).toEqual([
      '커트 · 11/5(목) 15:00. 기타. 자세한 내용은 투리 카카오톡 채널로 안내해 드려요',
      `커트 · 11/5(목) 15:00. 원장님이 요청하셨어요. ${CONTACT}`,
      '기타. 자세한 내용은 투리 카카오톡 채널로 안내해 드려요. 이미 올린 매물과 예약은 그대로예요',
    ]);
  });

  it('샵·매물이 없으면 보내지 않는다', async () => {
    state.row = null;
    notifyPublishPauseChanged(db, { shopId: 'shop-x', paused: true, changedAt });
    notifySlotForceClosed(db, 'slot-x');
    notifyWindowForceClosed(db, 'window-x');
    await runAfterTasks();
    expect(state.notified).toEqual([]);
  });
});

describe('정산 보류 (#489, 걸 때·풀 때 원장님에게)', () => {
  const owner = { userId: 'owner-user', accountType: 'owner', url: '/owner/settlements' };

  it('거래 보류는 그 예약의 메뉴·시각과 고른 사유·다음에 할 일, 풀면 돌아오는 지급일 안내를 보낸다. 보류마다 한 번', async () => {
    state.row = { ...(state.row as object), reservationId: 'r-1', noticeCode: 'payment_check' };
    notifySettlementHeld(db, 'hold-1');
    notifySettlementReleased(db, 'hold-1');
    await runAfterTasks();
    expect(state.notified).toEqual([
      {
        ...owner,
        event: 'settlement.held',
        dedupeKey: 'settlement.held:owner:hold-1',
        title: '정산을 잠시 멈췄어요',
        body: '커트 · 11/5(목) 15:00 · 결제·환불 내역을 확인하고 있어요. 확인이 끝나면 돌아오는 지급일에 들어가요',
      },
      {
        ...owner,
        event: 'settlement.released',
        dedupeKey: 'settlement.released:owner:hold-1',
        title: '멈췄던 정산을 다시 진행해요',
        body: '커트 · 11/5(목) 15:00 · 돌아오는 지급일에 들어가요',
      },
    ]);
  });

  it('샵 전체 보류는 "샵 전체 정산"으로 알리고, 이용자 문의는 지급일 안내, 원장님 요청은 사유만', async () => {
    const shopHold = { reservationId: null, menuName: null, startAt: null };
    const bodies: string[] = [];
    for (const noticeCode of ['payout_info_check', 'user_inquiry', 'owner_request']) {
      state.afterTasks = [];
      state.notified = [];
      state.row = { ...(state.row as object), ...shopHold, noticeCode };
      notifySettlementHeld(db, `hold-${noticeCode}`);
      await runAfterTasks();
      bodies.push((state.notified[0] as { body: string }).body);
    }
    expect(bodies).toEqual([
      '샵 전체 정산 · 정산 계좌·사업자 정보 확인이 필요해요. 정산 계좌를 확인해 주세요',
      '샵 전체 정산 · 이용자 문의를 확인하고 있어요. 확인이 끝나면 돌아오는 지급일에 들어가요',
      '샵 전체 정산 · 원장님이 요청하셨어요',
    ]);
    state.afterTasks = [];
    state.notified = [];
    notifySettlementReleased(db, 'hold-shop');
    await runAfterTasks();
    expect(state.notified).toMatchObject([{ body: '샵 전체 정산 · 돌아오는 지급일에 들어가요' }]);
  });

  it('보류가 없으면 보내지 않는다', async () => {
    state.row = null;
    notifySettlementHeld(db, 'hold-x');
    notifySettlementReleased(db, 'hold-x');
    await runAfterTasks();
    expect(state.notified).toEqual([]);
  });
});

describe('문의 답변 (A-116, #719 문구·주소)', () => {
  const ROW = {
    category: 'booking_payment',
    customerUserId: 'customer-user',
    customerWithdrawnAt: null,
    ownerUserId: null,
    ownerWithdrawnAt: null,
  };

  it('고객 문의면 고객에게 /me/inquiries/{id}로, 원장님 문의면 원장님에게 /owner/inquiries/{id}로 한 번 보낸다', async () => {
    state.row = ROW;
    notifyInquiryAnswered(db, 'inq-1');
    await runAfterTasks();
    state.afterTasks = [];
    state.row = { ...ROW, category: 'listing', customerUserId: null, ownerUserId: 'owner-user' };
    notifyInquiryAnswered(db, 'inq-2');
    await runAfterTasks();
    expect(state.notified).toEqual([
      {
        userId: 'customer-user',
        accountType: 'customer',
        event: 'inquiry.answered',
        dedupeKey: 'inquiry.answered:customer:inq-1',
        title: '문의에 답변이 왔어요',
        body: '예약·결제·환불 문의에 투리가 답변했어요',
        url: '/me/inquiries/inq-1',
      },
      {
        userId: 'owner-user',
        accountType: 'owner',
        event: 'inquiry.answered',
        dedupeKey: 'inquiry.answered:owner:inq-2',
        title: '문의에 답변이 왔어요',
        body: '매물 등록 문의에 투리가 답변했어요',
        url: '/owner/inquiries/inq-2',
      },
    ]);
  });

  it('탈퇴한 계정이나 없는 문의에는 보내지 않는다', async () => {
    // 알림은 응답 뒤에 읽으므로 경우마다 바로 돌린다
    for (const row of [
      { ...ROW, customerWithdrawnAt: new Date('2026-12-01T00:00:00Z') },
      {
        ...ROW,
        customerUserId: null,
        ownerUserId: 'owner-user',
        ownerWithdrawnAt: new Date('2026-12-01T00:00:00Z'),
      },
      null,
    ]) {
      state.row = row;
      state.afterTasks = [];
      notifyInquiryAnswered(db, 'inq-1');
      await runAfterTasks();
    }
    expect(state.notified).toEqual([]);
  });
});

describe('서브관리자가 들어옴 (S-415, #898)', () => {
  const ROW = {
    ownerUserId: 'owner-user',
    name: '김민지',
    designerName: '민지' as string | null,
    isManager: false,
  };

  it('원장님에게 이름과 역할을 알리고 누르면 설정 > 디자이너로 간다. 연결 하나에 한 번이다', async () => {
    state.row = ROW;
    notifyMemberJoined(db, 'member-1');
    expect(state.notified).toEqual([]);
    await runAfterTasks();
    expect(state.notified).toEqual([
      {
        userId: 'owner-user',
        accountType: 'owner',
        event: 'member.joined',
        dedupeKey: 'member.joined:owner:member-1',
        title: '김민지님이 들어왔어요',
        body: '민지 디자이너로 연결됐어요',
        url: '/owner/settings/designers',
      },
    ]);
  });

  it('매니저면 매니저라고 알리고, 없는 연결이면 보내지 않는다', async () => {
    const bodies: unknown[] = [];
    for (const row of [
      { ...ROW, isManager: true },
      { ...ROW, designerName: null, isManager: true },
      null,
    ]) {
      state.row = row;
      state.afterTasks = [];
      state.notified = [];
      notifyMemberJoined(db, 'member-1');
      await runAfterTasks();
      bodies.push(state.notified.map((sent) => (sent as { body: string }).body));
    }
    expect(bodies).toEqual([['민지 디자이너 · 매니저로 연결됐어요'], ['매니저로 연결됐어요'], []]);
  });
});

describe('매니저 변경·내보내기·나가기 (S-415, #898)', () => {
  const ROW = {
    ownerUserId: 'owner-user',
    memberUserId: 'staff-user',
    shopName: '샘플 헤어',
    name: '김민지',
    designerName: '민지' as string | null,
    isManager: false,
    endedAt: null as Date | null,
  };
  const changedAt = new Date('2026-12-20T03:00:00Z');
  const sentBy = async (row: typeof ROW | null, send: () => void) => {
    state.row = row;
    state.afterTasks = [];
    state.notified = [];
    send();
    await runAfterTasks();
    return state.notified;
  };

  it('매니저를 켜고 끄면 그 사람에게 바뀔 때마다 알린다. 그사이 연결이 끝났거나 없는 연결이면 보내지 않는다', async () => {
    const changed = (isManager: boolean) => () =>
      notifyMemberManagerChanged(db, { memberId: 'member-1', isManager, changedAt });
    const base = {
      userId: 'staff-user',
      accountType: 'owner',
      event: 'member.manager_changed',
      dedupeKey: 'member.manager_changed:owner:member-1:2026-12-20T03:00:00.000Z',
      url: '/owner',
    };
    expect(await sentBy(ROW, changed(true))).toEqual([
      {
        ...base,
        title: '매니저가 됐어요',
        body: '샘플 헤어의 매물·예약·메뉴를 모두 다룰 수 있어요',
      },
    ]);
    expect(await sentBy(ROW, changed(false))).toEqual([
      {
        ...base,
        title: '매니저에서 빠졌어요',
        body: '샘플 헤어에서 이제 내 디자이너의 매물·예약만 다룰 수 있어요',
      },
    ]);
    expect(await sentBy({ ...ROW, endedAt: changedAt }, changed(true))).toEqual([]);
    expect(await sentBy(null, changed(true))).toEqual([]);
  });

  it('내보내면 내보낸 사람에게 연결 하나에 한 번 알린다', async () => {
    const removed = () => notifyMemberRemoved(db, 'member-1');
    expect(await sentBy({ ...ROW, endedAt: changedAt }, removed)).toEqual([
      {
        userId: 'staff-user',
        accountType: 'owner',
        event: 'member.removed',
        dedupeKey: 'member.removed:owner:member-1',
        title: '샘플 헤어 연결이 끝났어요',
        body: '원장님이 연결을 끝냈어요. 다시 들어가려면 새 초대 링크를 받아 주세요',
        url: '/owner',
      },
    ]);
    expect(await sentBy(null, removed)).toEqual([]);
  });

  it('나가면 원장님에게 알린다. 디자이너였으면 숨길지 정하는 대시보드로, 매니저만이었으면 설정 > 디자이너로 간다', async () => {
    const left = () => notifyMemberLeft(db, 'member-1');
    const ended = { ...ROW, endedAt: changedAt };
    const base = {
      userId: 'owner-user',
      accountType: 'owner',
      event: 'member.left',
      dedupeKey: 'member.left:owner:member-1',
      title: '김민지님이 나갔어요',
    };
    expect(await sentBy(ended, left)).toEqual([
      { ...base, body: '민지 디자이너를 숨길지 정해 주세요', url: '/owner' },
    ]);
    expect(await sentBy({ ...ended, designerName: null, isManager: true }, left)).toEqual([
      { ...base, body: '매니저 연결이 끝났어요', url: '/owner/settings/designers' },
    ]);
    expect(await sentBy(null, left)).toEqual([]);
  });

  it('원장님이 탈퇴하면 연결이 끝난 서브관리자마다 한 번씩 알린다. 끝난 연결이 없으면 보내지 않는다(MEMBER-15)', async () => {
    const closed = (memberIds: string[]) => () => notifyMembersShopClosed(db, memberIds);
    const sent = (memberId: string) => ({
      userId: 'staff-user',
      accountType: 'owner',
      event: 'member.shop_closed',
      dedupeKey: `member.shop_closed:owner:${memberId}`,
      title: '샘플 헤어 연결이 끝났어요',
      body: '샵이 투리를 탈퇴해서 연결이 끝났어요',
      url: '/owner',
    });
    const ended = { ...ROW, endedAt: changedAt };
    expect(await sentBy(ended, closed(['member-1', 'member-2']))).toEqual([
      sent('member-1'),
      sent('member-2'),
    ]);
    expect(await sentBy(ended, closed([]))).toEqual([]);
    expect(await sentBy(null, closed(['member-1']))).toEqual([]);
  });

  it('운영자가 끊으면 그 사람과 원장님에게 연결 하나에 한 번씩 알린다. 운영자 메모 대신 문의할 곳을 알려 준다', async () => {
    const disconnected = () => notifyMemberDisconnected(db, 'member-1');
    const ended = { ...ROW, endedAt: changedAt };
    const toStaff = {
      userId: 'staff-user',
      accountType: 'owner',
      event: 'member.disconnected',
      dedupeKey: 'member.disconnected:owner:member-1',
      title: '샘플 헤어 연결이 끝났어요',
      body: '운영자가 연결을 끝냈어요. 문의는 투리 카카오톡 채널로 해 주세요',
      url: '/owner',
    };
    const toOwner = {
      userId: 'owner-user',
      accountType: 'owner',
      event: 'member.staff_disconnected',
      dedupeKey: 'member.staff_disconnected:owner:member-1',
      title: '운영자가 김민지님의 연결을 끝냈어요',
      body: '민지 디자이너를 숨길지 정해 주세요. 문의는 투리 카카오톡 채널로 해 주세요',
      url: '/owner/settings/designers',
    };
    expect(await sentBy(ended, disconnected)).toEqual([toStaff, toOwner]);
    expect(await sentBy({ ...ended, designerName: null, isManager: true }, disconnected)).toEqual([
      toStaff,
      { ...toOwner, body: '매니저 연결이 끝났어요. 문의는 투리 카카오톡 채널로 해 주세요' },
    ]);
    expect(await sentBy(null, disconnected)).toEqual([]);
  });
});

describe('샵 알림 받는 사람 (S-415, 연결 35, MEMBER-16)', () => {
  const REQUEST = { reservationId: 'r-1', requestId: 'q-1' };
  /** 매물·예약 알림: 그 매물의 디자이너·원장님·매니저가 받는다 */
  const SLOT_ALERTS: Record<string, () => unknown> = {
    '새 예약': () => notifyReservationConfirmed(db, 'r-1'),
    '손님 취소': () => notifyReservationCancelled(db, 'r-1', { by: 'customer', now: new Date(0) }),
    '운영자 취소': () => notifyReservationCancelled(db, 'r-1', { by: 'admin', now: new Date(0) }),
    '예약 무효': () =>
      notifyReservationVoided(db, 'r-1', { refundAmount: 14_000, couponReturned: false }),
    '원장님 사정 취소(운영자)': () => notifyOwnerFaultCancelledByAdmin(db, 'r-1'),
    '방문 처리(운영자)': () =>
      notifyVisitRecordedByAdmin(db, 'r-1', 'visited', {
        skippedOptionNames: ['기장 추가'],
        rejectedOptionNames: ['클리닉'],
      }),
    '노쇼 되돌리기': () => notifyNoShowReversed(db, 'r-1'),
    '옵션 환불 신청': () =>
      notifyOptionRefundRequested(db, { ...REQUEST, optionNames: ['클리닉'] }),
    '옵션 환불 답(운영자)': () =>
      notifyOptionRefundAnsweredByAdmin(db, {
        ...REQUEST,
        refundedOptionNames: ['기장 추가'],
        rejectedOptionNames: ['클리닉'],
      }),
    '옵션 환불 답 없음': () => sendOptionRefundUnanswered(db, REQUEST),
    '합의 후 취소 결과': () => sendAgreedCancelResult(db, { ...REQUEST, result: 'agreed' }),
    '매물 마감(운영자)': () => notifySlotForceClosed(db, 'slot-1'),
  };
  const SLOT_ALERT_CASES = Object.entries(SLOT_ALERTS);
  const send = async (alert: () => unknown) => {
    await alert();
    await runAfterTasks();
  };
  const ownerSide = () =>
    (
      state.notified as { userId: string; accountType: string; title: string; body: string }[]
    ).filter((sent) => sent.accountType === 'owner');

  beforeEach(() => {
    state.recipients = [
      { userId: 'owner-user', isOwner: true },
      { userId: 'designer-user', isOwner: false },
    ];
  });

  it.each(SLOT_ALERT_CASES)(
    '%s: 그 매물의 샵과 디자이너로 고르고, 서브관리자 알림에는 정산·패널티 말이 없다',
    async (_name, alert) => {
      await send(alert);
      expect(state.targets).toEqual([{ shopId: 'shop-1', designerIds: ['designer-1'] }]);
      expect(ownerSide().map((sent) => sent.userId)).toEqual(['owner-user', 'designer-user']);
      const [, staff] = ownerSide();
      expect(`${staff.title} ${staff.body}`).not.toMatch(/정산|패널티|요청하신/);
      expect(staff.body).not.toBe('');
    },
  );

  it.each(SLOT_ALERT_CASES)(
    '%s: 정하지 않음 매물이면 디자이너 없이 고른다(원장님·매니저만)',
    async (_name, alert) => {
      state.row = { ...(state.row as object), designerId: null };
      await send(alert);
      expect(state.targets).toEqual([{ shopId: 'shop-1', designerIds: [] }]);
    },
  );

  it('정산·패널티 말을 뺀 자리에도 무엇을 바꿨는지는 그대로 알린다', async () => {
    const staffMessage = async (alert: () => unknown) => {
      state.afterTasks = [];
      state.notified = [];
      await send(alert);
      const [, { title, body }] = ownerSide();
      return { title, body };
    };
    expect(await staffMessage(SLOT_ALERTS['예약 무효'])).toEqual({
      title: '예약이 무효 처리됐어요',
      body: expect.stringMatching(/^예약번호 [\d-]+$/),
    });
    expect(await staffMessage(SLOT_ALERTS['원장님 사정 취소(운영자)'])).toEqual({
      title: '운영자가 원장님 사정으로 예약을 취소했어요',
      body: '커트 · 11/5(목) 15:00',
    });
    expect(await staffMessage(SLOT_ALERTS['방문 처리(운영자)'])).toEqual({
      title: '운영자가 예약을 방문으로 처리했어요',
      body: '커트 · 11/5(목) 15:00. 하지 않은 옵션: 기장 추가. 환불 신청을 거절한 옵션: 클리닉',
    });
    expect(await staffMessage(SLOT_ALERTS['옵션 환불 답(운영자)'])).toEqual({
      title: '운영자가 옵션 환불 신청에 답했어요',
      body: '커트 · 11/5(목) 15:00. 돌려준 옵션: 기장 추가. 거절한 옵션: 클리닉',
    });
  });

  it('시간대 마감은 든 서비스의 디자이너 모두, 남긴 칸이 닫힌 알림은 그 칸의 디자이너로 고른다', async () => {
    state.windowDesignerIds = ['designer-1', 'designer-2'];
    state.row = {
      shopId: 'shop-1',
      startAt: new Date('2026-11-05T04:00:00.000Z'),
      endAt: new Date('2026-11-05T09:00:00.000Z'),
      noticeCode: 'other',
    };
    await send(() => notifyWindowForceClosed(db, 'window-1'));
    expect(state.targets).toEqual([
      { shopId: 'shop-1', designerIds: ['designer-1', 'designer-2'] },
    ]);

    state.afterTasks = [];
    state.targets = [];
    state.keptRows = [
      {
        slotId: 'slot-7',
        shopId: 'shop-2',
        designerId: 'designer-3',
        menuName: '커트',
        startAt: new Date('2026-11-14T05:00:00.000Z'),
        endAt: new Date('2026-11-14T06:00:00.000Z'),
      },
    ];
    await send(() => notifyKeptWindowSlotsReleased(db, ['slot-7']));
    expect(state.targets).toEqual([{ shopId: 'shop-2', designerIds: ['designer-3'] }]);
  });

  it('정산 보류·계좌·입점 심사·게시 멈춤 알림은 원장님에게만 간다', async () => {
    const changedAt = new Date('2026-11-05T06:00:00.000Z');
    for (const alert of [
      () => notifySettlementHeld(db, 'hold-1'),
      () => notifySettlementReleased(db, 'hold-1'),
      () => notifyPayoutAccountChanged(db, { shopId: 'shop-1', changeId: 'change-1' }),
      () =>
        notifyShopReviewed(db, { shopId: 'shop-1', decision: 'approve', reviewedAt: changedAt }),
      () => notifyPublishPauseChanged(db, { shopId: 'shop-1', paused: false, changedAt }),
    ]) {
      alert();
    }
    await runAfterTasks();
    expect(ownerSide().map((sent) => sent.userId)).toEqual(Array(5).fill('owner-user'));
    expect(state.targets).toEqual([]);
  });
});
