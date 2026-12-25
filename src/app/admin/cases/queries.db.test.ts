// '이의제기·신고·문의' 탭과 홈 카드의 수(#1075 ④)를 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다.
// 무엇이 처리할 것인지(결론 난 것·답한 것 빼기)는 종류마다 queries.db.test.ts가 본다. 여기서는 네 수가 제자리에 가는지 본다

import { afterAll, expect, it } from 'vitest';

import { disputes, inquiries, reports } from '@/db/schema';

import {
  createTestCustomer,
  createTestOptionRefundRequest,
  createTestReservation,
  createTestShop,
} from '../../../../tests/db/fixtures';
import { closeTestDb, describeDb, withRollback } from '../../../../tests/db/test-db';
import { selectCaseSummaries } from './queries';

/** 다른 테스트의 것보다 훨씬 이른 시각이라, 같은 DB에 다른 것이 있어도 가장 오래된 것이 된다 */
const at = (day: number, hm: string) => new Date(`2001-01-0${day}T${hm}:00+09:00`);
const NOW = at(9, '10:00');

describeDb('이의제기·신고·문의에서 처리할 수 (실제 DB)', () => {
  afterAll(closeTestDb);

  it('종류마다 처리할 수와 가장 오래된 시각을 준다. 신고는 대상 수와 신고 수를 따로 센다', async () => {
    await withRollback(async (tx) => {
      const before = await selectCaseSummaries(tx, NOW);
      const shop = await createTestShop(tx, { status: 'approved' });
      const first = await createTestCustomer(tx);
      const second = await createTestCustomer(tx);
      const { reservation } = await createTestReservation(
        tx,
        shop,
        first.customerId,
        '09:00',
        '10:00',
        'completed',
        { visitResult: 'visited', visitRecordedAt: at(1, '12:00') },
      );
      await tx.insert(disputes).values({
        reservationId: reservation.id,
        type: 'after_start',
        content: '확인해 주세요',
        status: 'open',
        channel: 'app',
        receivedAt: at(2, '09:00'),
      });
      await createTestOptionRefundRequest(tx, reservation.id, {
        requestedAt: at(3, '09:00'),
        status: 'admin_review',
      });
      // 같은 샵을 두 사람이 신고했다: 대상은 하나, 신고는 둘
      await tx.insert(reports).values(
        [first, second].map(({ customerId }) => ({
          customerId,
          shopId: shop.shopId,
          reason: 'fake_info' as const,
        })),
      );
      await tx.insert(inquiries).values(
        [at(5, '09:00'), at(6, '09:00'), at(7, '09:00')].map((createdAt) => ({
          customerId: first.customerId,
          category: 'other' as const,
          body: '문의해요',
          createdAt,
        })),
      );

      expect(await selectCaseSummaries(tx, NOW)).toEqual({
        disputes: { count: before.disputes.count + 1, oldestAt: at(2, '09:00') },
        // 신청하고 24시간 뒤에 넘어왔다
        'option-refunds': {
          count: before['option-refunds'].count + 1,
          oldestAt: at(4, '09:00'),
        },
        reports: { count: before.reports.count + 1, reports: before.reports.reports! + 2 },
        inquiries: { count: before.inquiries.count + 3, oldestAt: at(5, '09:00') },
      });
    });
  });
});
