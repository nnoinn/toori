// 매물 상세 화면에 넘기는 값 (J7). 서버 조회가 이 모양으로 만든다.
// 상태·배지·금액은 서버가 정해서 넘기고 화면은 계산하지 않는다.

import type { SlotBadgeKind } from '@/components/ui/slot-badge';
import type { ExtraOption } from '@/db/schema/shops';
import type { DesignerProfile } from '@/features/designer-profile/types';

/**
 * 고객이 지금 예약할 수 있는지.
 * - available: 게시중이고 홀딩 없음
 * - onHold: 다른 고객이 결제 중(C-404)
 * - mine: 내가 홀딩 중(#57 답: 본인용 표시)
 * - tooSoon: 팔리지 않았지만 시작 20분 전이 지나 새 예약을 받지 않음(HOLD-15, #931)
 * - closed: 예약됨·마감·취소·완료 등 더는 예약할 수 없음
 */
export type SlotAvailability = 'available' | 'onHold' | 'mine' | 'tooSoon' | 'closed';

export type SlotDetail = {
  slotId: string;
  /** 시간대 안에서 고객이 [예약하기]로 만든 매물이면 그 시간대(#308). 한 시술 매물은 null. 이 매물의 신고는 시간대로 한다(C-311) */
  windowId: string | null;
  availability: SlotAvailability;
  badges: SlotBadgeKind[];
  /** 서비스 시작 시각(ISO) */
  startAt: string;
  listPrice: number;
  salePrice: number;
  discountRate: number;
  menu: {
    name: string;
    /** 서비스 종류 이름(업종별 고정 목록). 예: "펌" */
    serviceType: string;
    description: string | null;
    durationMinutes: number;
    /** 디자이너 이름(S-110, 매물을 올릴 때 메뉴에서 옮겨 적은 값). 비어 있으면 null이고 화면에 보이지 않는다 */
    designerName: string | null;
    /** 추가 요금 옵션(S-111 ①, 매물을 올릴 때 메뉴에서 복사한 값). 원장님이 적은 순서 그대로, 없으면 빈 목록 */
    extraOptions: ExtraOption[];
  };
  /**
   * 매물 디자이너의 프로필(C-312). 이름 옆 작은 사진과 프로필 창에 쓴다. 원장님이 숨긴 디자이너(샵을 그만둔 디자이너)나
   * '정하지 않음'이면 null이고, 그때는 menu.designerName(이름)만 보이거나 아무것도 보이지 않는다
   */
  designer: DesignerProfile | null;
  /** 샵 업종 이름. 예: "미용실" */
  shopCategory: string;
  /** 샵의 시·군·구 코드("이 샵의 다른 매물"을 찾을 때 쓴다) */
  sigunguCode: string;
  shop: {
    shopId: string;
    name: string;
    roadAddress: string;
    addressDetail: string | null;
    phone: string;
    lat: number;
    lng: number;
    /** shops.business_hours 그대로(화면에서 detail-format으로 정리) */
    businessHours: unknown;
    description: string | null;
    instagramUrl: string | null;
    naverPlaceUrl: string | null;
  };
  /** 대표 이미지가 먼저, 그다음 스타일 이미지(공개 주소) */
  imageUrls: string[];
};
