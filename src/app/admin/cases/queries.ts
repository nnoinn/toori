// '이의제기·신고·문의' 탭과 홈 카드에 보여 줄, 종류마다 처리할 것의 수 (#1075 ④). 서버에서만 부른다.
// 이름이나 내용은 읽지 않고 수와 시각만 읽는다

import 'server-only';

import type { getDb } from '@/db';

import { countOptionRefundReviews } from '../disputes/option-refunds/queries';
import { selectOpenDisputeSummary } from '../disputes/queries';
import { countOpenInquiries } from '../inquiries/queries';
import { countOpenReports } from '../reports/queries';
import type { CaseSummaries } from './format';

type DbReader = Pick<ReturnType<typeof getDb>, 'select'>;

export async function selectCaseSummaries(db: DbReader, now: Date): Promise<CaseSummaries> {
  const [disputes, optionRefunds, reports, inquiries] = await Promise.all([
    selectOpenDisputeSummary(db),
    countOptionRefundReviews(db, now),
    countOpenReports(db),
    countOpenInquiries(db),
  ]);
  return {
    disputes: { count: disputes.count, oldestAt: disputes.oldestReceivedAt },
    'option-refunds': optionRefunds,
    reports: { count: reports.targets, reports: reports.reports },
    inquiries,
  };
}
