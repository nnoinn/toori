// 핵심 지표의 모양 (A-106 ↔ S-504, 연결 28, #641). 화면과 서버 어디서나 가져올 수 있다.
// 함수는 개수와 분만 주고 비율은 화면에서 나눈다(분모가 0이면 '-').

import type { DiscountRate } from '@/server/policy';

/** 한 시술 매물의 판매율 재료. 판매율 = sold ÷ (posted − excluded). 운영자 화면에만 보여 준다(11/29) */
export type SlotSales = {
  /** 게시된 매물(게시 시각 전에 마감한 매물은 넣지 않는다) */
  posted: number;
  /** 그중 예약이 확정된 적 있는 매물(나중에 취소·노쇼·무효가 돼도 판매다) */
  sold: number;
  /** 그중 팔릴 기회가 끝까지 없어서 분모에서 빼는 마감 */
  excluded: number;
};

export type SalesMetrics = {
  /** 한 시술 매물(시간대에서 생긴 칸은 넣지 않는다) */
  slots: SlotSales;
  /** 한 시술 매물의 할인율별. 정책의 할인율 순서대로 늘 다섯 줄(없으면 0) */
  byDiscountRate: ({ discountRate: DiscountRate } & SlotSales)[];
  /** 시간대 매물(분). 판매율 = reservedMinutes ÷ openMinutes. 운영자 화면에만 보여 준다 */
  windows: { openMinutes: number; reservedMinutes: number };
  /** 방문·노쇼로 처리한 예약 수. 노쇼율 = noShow ÷ (visited + noShow) */
  visits: { visited: number; noShow: number };
  /** 신규·재방문 손님 수(샵마다 센 사람 수. 전체로 부르면 샵마다 센 합) */
  customers: { new: number; returning: number };
};
