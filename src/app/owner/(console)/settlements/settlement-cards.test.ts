import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import type { SettlementList } from '@/server/settlements/types';

import { SettlementSummaryCards } from './settlement-cards';

/** 2026-12-31 18:00 (한국 시간)에 본 정산 내역. 다음 지급은 2건 72,042원 */
function cardsText(payoutDate: string, serverNow = '2026-12-31T09:00:00.000Z'): string {
  const list: SettlementList = {
    items: [],
    summary: { count: 0, baseAmount: 0, feeAmount: 0, payoutAmount: 0, heldCount: 0 },
    nextPayout: { date: payoutDate, count: 2, payoutAmount: 72042 },
    outstandingPenalty: 0,
    serverNow,
  };
  const html = renderToStaticMarkup(
    createElement(SettlementSummaryCards, {
      list,
      from: '2026-12-01',
      to: '2026-12-31',
      account: null,
    }),
  );
  return html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
}

describe('정산 내역 위 요약 카드 (O15, S-502)', () => {
  it('지급일이 지났는데 아직 지급하지 않았으면 다음 지급에 지난 날짜 대신 "지급 준비 중"을 보여 준다', () => {
    expect(cardsText('2026-12-03')).toContain('다음 지급 지급 준비 중 2건 · 72,042원');
    expect(cardsText('2026-12-03')).not.toContain('12/3(목)');
    expect(cardsText('2026-12-30')).toContain('다음 지급 지급 준비 중');
  });

  it('지급일이 오늘이거나 뒤면 날짜를 보여 준다. 오늘은 한국 날짜로 센다', () => {
    expect(cardsText('2026-12-31')).toContain('다음 지급 12/31(목) 2건 · 72,042원');
    expect(cardsText('2027-01-07')).toContain('다음 지급 1/7(목)');
    // 한국은 1월 1일 0시, 세계 표준시는 아직 12월 31일
    expect(cardsText('2026-12-31', '2026-12-31T14:59:59.000Z')).toContain('12/31(목)');
    expect(cardsText('2026-12-31', '2026-12-31T15:00:00.000Z')).toContain('지급 준비 중');
  });
});
