import type { DesignerProfile } from '@/features/designer-profile/types';
import type { SlotWindowDetail } from '@/server/slot-windows';

import { InterestButton } from '../../home/favorites/interest-button';
import { DetailTop, ShopInfoSection } from '@/features/slot-detail/detail-parts';
import { ReportLink } from '../../slots/[slotId]/report-link';
import { WindowPicker } from './window-picker';

type WindowDetailViewProps = {
  window: SlotWindowDetail;
  /** 서버가 준 "지금"(ISO) */
  serverNow: string;
  /** 샵의 보이는 디자이너(C-312). 디자이너 묶음 제목에 작은 사진을 두고 누르면 프로필 창이 열린다 */
  designers: DesignerProfile[];
  /** 이 샵을 팔로우했는지(#215, C-211). 고객으로 로그인하지 않았으면 false */
  favorite: boolean;
  /** 관심 동네·팔로우한 샵 새 매물 알림에 동의했는지([팔로우] 버튼의 동의 권유) */
  interestAlertAgreed: boolean;
  /** 이 시간대에 관심 표시했는지(C-211). 고객으로 로그인하지 않았으면 false */
  windowInterested: boolean;
  /** 이 시간대를 신고했는지(C-311). 고객으로 로그인하지 않았으면 false */
  reported: boolean;
  /** 고객으로 로그인했는지([신고]를 누르면 창을 열지, 로그인으로 보낼지) */
  customer: boolean;
  /** 서비스 점검으로 새 홀딩을 막는 동안 [예약하기] 자리에 보일 문구(A-117, #919). 막지 않으면 null */
  holdPauseLabel: string | null;
  /** 지금 다른 손님이 결제 중이라 시각이 빠져 있는 매물(#1012) */
  payingSlotIds: string[];
};

/**
 * 시간대 상세 (#308). 원장님이 올린 시간대 안에서 손님이 서비스와 시작 시각(30분 단위)을 고르고 [예약하기]를 누른다.
 * 배치는 매물 상세와 같다. 폰: 사진 → 고르기 → 샵 정보, 아래 고정 예약 바.
 * PC(md 이상): 가운데 최대 1024px 두 칸. 왼쪽 사진·샵 정보, 오른쪽 고르기·예약하기 상자(스크롤해도 따라온다)
 */
export function WindowDetailView({
  window,
  serverNow,
  designers,
  favorite,
  interestAlertAgreed,
  windowInterested,
  reported,
  customer,
  holdPauseLabel,
  payingSlotIds,
}: WindowDetailViewProps) {
  return (
    <article className="flex flex-1 flex-col gap-3 pb-24 md:mx-auto md:grid md:w-full md:max-w-5xl md:grid-cols-[minmax(0,1fr)_380px] md:grid-rows-[auto_1fr] md:items-start md:gap-x-8 md:gap-y-6 md:px-6 md:py-6">
      <DetailTop
        imageUrls={window.imageUrls}
        shopName={window.shop.name}
        photosKey={window.windowId}
      />
      {/* 다른 시간대로 옮기면 고른 서비스·시각을 처음부터(Next.js가 떠난 화면을 숨겨 두었다가 다시 보여줘도 섞이지 않게) */}
      <WindowPicker
        key={window.windowId}
        window={window}
        designers={designers}
        holdPauseLabel={holdPauseLabel}
        payingSlotIds={payingSlotIds}
        action={
          <InterestButton
            target={{ kind: 'window', id: window.windowId }}
            interested={windowInterested}
          />
        }
      />
      {/* 왼쪽 칸(PC) 사진 아래: 샵 정보, 맨 아래 회색 작은 글자로 [신고](C-311) */}
      <div className="flex flex-col gap-3 md:col-start-1 md:row-start-2">
        <ShopInfoSection
          shop={window.shop}
          favorite={favorite}
          serverNow={serverNow}
          interestAlertAgreed={interestAlertAgreed}
          returnPath={`/windows/${window.windowId}`}
        />
        <ReportLink
          key={window.windowId}
          target={{ kind: 'window', id: window.windowId }}
          reported={reported}
          customer={customer}
          returnPath={`/windows/${window.windowId}`}
          className="px-2 md:px-0"
        />
      </div>
    </article>
  );
}
