'use server';

// 예약 완료 화면의 예약 내용 (J11, C-405). 결제 확인(confirmPayment)이 예약을 확정한 뒤 결과 화면이 부른다.
// 조회는 내 예약 상세(J12)와 같은 것을 쓴다(본인 예약만, X-102). 화면에 필요한 값만 돌려준다.

import {
  getMyReservationDetail,
  type MyReservationDetail,
} from '@/app/(customer)/(tabs)/reservations/queries';
import { ok, type Result } from '@/lib/result';

export type CompletedReservation = {
  menuName: string;
  /** 디자이너 이름(S-110). 내 예약 상세와 같은 값이고, 비어 있으면 null이라 보이지 않는다 */
  designerName: string | null;
  /** ISO */
  startAt: string;
  durationMinutes: number;
  /** 실제 결제액 */
  amount: number;
  /**
   * 지금 예약 상태(예정 confirmed / 취소 / 이용 완료). 결제 결과 주소를 나중에 다시 열었을 때 예정이 아니면
   * 결과 화면이 "예약이 확정됐어요" 대신 예약 상세로 보낸다(#1012 40번)
   */
  status: MyReservationDetail['status'];
  shop: {
    shopId: string;
    name: string;
    roadAddress: string;
    addressDetail: string | null;
    lat: number;
    lng: number;
  };
};

export async function loadCompletedReservation(
  reservationId: string,
): Promise<Result<CompletedReservation>> {
  const result = await getMyReservationDetail(reservationId);
  if (!result.ok) return result;
  const { menuName, designerName, startAt, durationMinutes, payment, status, shop } = result.data;
  return ok({
    menuName,
    designerName,
    startAt,
    durationMinutes,
    amount: payment.amount,
    status,
    shop: {
      shopId: shop.shopId,
      name: shop.name,
      roadAddress: shop.roadAddress,
      addressDetail: shop.addressDetail,
      lat: shop.lat,
      lng: shop.lng,
    },
  });
}
