// 핵심 지표의 모양 (A-106 ↔ S-504, 연결 28, #641). 화면과 서버 어디서나 가져올 수 있다.
// 함수는 개수와 분만 주고 비율은 화면에서 나눈다(분모가 0이면 '-').

import type { CancelActor } from '@/db/schema/payments';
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

/** 한국 날짜 하루의 수. 게시는 게시한 날, 예약은 확정된 날이다 */
export type DailyMetrics = {
  /** 'YYYY-MM-DD'(한국 날짜) */
  date: string;
  /** 게시한 한 시술 매물 */
  slots: number;
  /** 게시한 시간대 매물(시간대 하나가 1) */
  windows: number;
  /** 확정된 예약(나중에 취소돼도 센다) */
  reservations: number;
};

/** 운영자 핵심 지표 중 판매율·노쇼율·신규·재방문(SalesMetrics)을 뺀 나머지. 투리 전체만 센다 */
export type PlatformMetrics = {
  /**
   * 거래액: 기간 안에 확정된 예약 중 취소되거나 무효가 되지 않은 것의 합(12/23). 노쇼는 넣고, 돌려준 옵션은 뺀다.
   * bookingAmount는 예약 금액(판매가 + 고른 옵션, 쿠폰 전), paidAmount는 실제 결제액,
   * cancelledAmount는 취소·무효라서 뺀 예약 금액이다. reservations는 확정된 예약 모두(취소된 것도 센다)
   */
  sales: {
    reservations: number;
    bookingAmount: number;
    paidAmount: number;
    cancelledAmount: number;
  };
  /** 예약 전환율 = paid ÷ total. 기간 안에 시작한 홀딩 중 끝난 것(결제·시간 끝·그만둠)만 */
  holds: { total: number; paid: number };
  /**
   * 취소율 = byActor 합 ÷ confirmed. 서비스 시작이 기간 안인 예약만.
   * autoCancelled는 예약이 생기기 전에 저절로 취소된 결제 수라 취소율에 넣지 않는다(byActor.system은 지금 쓰는 곳이 없어 0이다)
   */
  cancellations: {
    confirmed: number;
    byActor: Record<CancelActor, number>;
    autoCancelled: number;
  };
  /** 만족도 평균 = total ÷ count(별 1~5개) */
  ratings: { total: number; count: number };
  /** 게시한 매물 수(한 시술·시간대 따로). daily의 합과 같다 */
  posted: { slots: number; windows: number };
  /** 기간 안에 매물을 하나라도 게시한 샵 수 */
  activeShops: number;
  /** 평균 노출 시간 = minutes ÷ slots. 한 시술 매물만 */
  exposure: { slots: number; minutes: number };
  /** 60일 재이용률 = returned ÷ customers. sameShop은 샵마다 따로 센 첫 예약과 그 샵 재예약 */
  reuse: {
    platform: { customers: number; returned: number };
    sameShop: { customers: number; returned: number };
  };
  /** 기간의 모든 한국 날짜(없는 날은 0), 이른 날부터 */
  daily: DailyMetrics[];
};
