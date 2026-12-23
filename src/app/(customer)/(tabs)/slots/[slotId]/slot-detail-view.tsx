import Link from 'next/link';
import { ChevronRight, Clock } from 'lucide-react';

import { Card } from '@/components/ui/card';
import { Countdown } from '@/components/ui/countdown';
import { MenuName } from '@/components/ui/menu-name';
import { Price } from '@/components/ui/price';
import { SlotBadges } from '@/components/ui/slot-badge';
import { DesignerNameButton } from '@/features/designer-profile/designer-name-button';
import { ShopSlotRow } from '@/features/map/slot-list/shop-group';
import type { ListItem } from '@/features/map/slot-list/types';
import { formatKst } from '@/lib/time';

import { formatDuration } from '@/lib/format';
import {
  DetailSection,
  DetailTop,
  RefundPolicyDetails,
  ShopLinkButtons,
  ShopLocationBlock,
  ShopPhoneLink,
  ShopProfileLink,
} from '@/features/slot-detail/detail-parts';
import { InterestButton } from '../../home/favorites/interest-button';
import { shopProfilePath } from '../../shops/[shopId]/shop-format';
import { type DetailTab, DetailTabs } from '@/features/slot-detail/detail-tabs';
import { ExtraOptionsList } from '@/features/slot-detail/extra-options-list';
import { MENU_INFO_SECTION_ID, MenuInfoSection } from '@/features/slot-detail/menu-info-section';
import { FavoriteButton } from './favorite-button';
import { ReportLink } from './report-link';
import { slotReportTarget } from './report-rules';
import { ReserveButton } from './reserve-button';
import { ShareButton } from './share-button';
import { slotShareText, slotShareTitle } from './share-rules';

import type { SlotDetail } from './types';

type SlotDetailViewProps = {
  slot: SlotDetail;
  /** 서버가 준 "지금"(ISO) */
  serverNow: string;
  /** 이 샵을 팔로우했는지(#215, C-211). 고객으로 로그인하지 않았으면 false */
  favorite: boolean;
  /** 관심 동네·팔로우한 샵 새 매물 알림에 동의했는지([팔로우] 버튼의 동의 권유) */
  interestAlertAgreed: boolean;
  /** 이 매물을 관심 매물로 두었는지(C-211). 고객으로 로그인하지 않았으면 false */
  slotInterested: boolean;
  /** 이 매물을 신고했는지(C-311). 고객으로 로그인하지 않았으면 false */
  reported: boolean;
  /** 고객으로 로그인했는지([신고]를 누르면 창을 열지, 로그인으로 보낼지) */
  customer: boolean;
  /** 이 샵의 다른 매물(지금 매물은 빼고, 시작이 가까운 순) */
  otherItems: ListItem[];
  /** 서비스 점검으로 새 홀딩을 막는 동안 [예약하기] 자리에 보일 문구(A-117, #919). 막지 않으면 null */
  holdPauseLabel: string | null;
};

/** 탭과 칸. 칸이 늘면(예: 후기) 여기에 하나 더하고 같은 id의 칸을 둔다 */
const TABS: DetailTab[] = [
  { id: MENU_INFO_SECTION_ID, label: '시술 정보' },
  { id: 'shop-info', label: '샵 정보' },
  { id: 'location', label: '위치' },
  { id: 'other-slots', label: '이 샵의 다른 매물' },
];

/**
 * 매물 상세 (J7, C-301~C-305, C-308). 11/18 회의 피드백 5번 A안(지도 앱 장소 상세처럼):
 * 위에 사진 묶음 → 샵 이름 → 탭(시술 정보·샵 정보·위치·이 샵의 다른 매물)과 칸. 오른쪽(PC)은 가격·예약하기 상자.
 * C-309 ②: 사진은 그 매물 메뉴의 시술 사진만(없으면 샵 사진 전체), 샵 정보 칸은 전화·외부 링크·[샵 프로필 보기]만 두고
 * 샵 소개·영업시간은 샵 프로필(/shops/[shopId])에서 본다.
 * 폰: 사진 → 샵 이름 → 가격·예약 상자 → 탭과 칸(회색 배경 위 흰 카드, #359 2번), 아래 고정 예약 바.
 * PC(md 이상): 가운데 최대 1024px 두 칸. 오른쪽 상자는 스크롤해도 따라온다.
 * 예약하기는 10분 홀딩을 걸고 예약 확인 화면으로 간다(reserve-button.tsx). 사진 묶음·샵 정보 조각·환불 규정은 시간대 상세(#308)와 같이 쓴다
 */
export function SlotDetailView({
  slot,
  serverNow,
  favorite,
  interestAlertAgreed,
  slotInterested,
  reported,
  customer,
  otherItems,
  holdPauseLabel,
}: SlotDetailViewProps) {
  const { menu, shop } = slot;
  const nonRefundable = slot.badges.includes('nonRefundable');
  const duration = formatDuration(menu.durationMinutes);

  return (
    // PC: 오른쪽 상자가 네 줄(사진·샵 이름·탭과 칸)에 걸쳐 있다. 마지막 줄을 1fr로 두어 상자 높이가 위 줄을 늘리지 않게 한다
    <article className="flex flex-1 flex-col gap-3 pb-24 md:mx-auto md:grid md:w-full md:max-w-5xl md:grid-cols-[minmax(0,1fr)_380px] md:grid-rows-[auto_auto_1fr] md:items-start md:gap-x-8 md:gap-y-4 md:px-6 md:py-6">
      <DetailTop imageUrls={slot.imageUrls} shopName={shop.name} photosKey={slot.slotId} />

      <div className="flex items-start justify-between gap-3 px-4 max-md:flex-wrap md:col-start-1 md:row-start-2 md:px-0">
        {/* 샵 이름을 누르면 샵 프로필(C-309) */}
        <h1 className="flex min-w-0 items-baseline gap-2 max-md:flex-1">
          <Link
            href={shopProfilePath(shop.shopId)}
            className="flex min-w-0 items-center gap-0.5 hover:underline"
          >
            <span className="truncate text-xl font-bold">{shop.name}</span>
            <ChevronRight className="size-5 shrink-0 text-muted-foreground" aria-hidden />
          </Link>
          <span className="shrink-0 text-sm text-muted-foreground">{slot.shopCategory}</span>
        </h1>
        <FavoriteButton
          shopId={shop.shopId}
          returnPath={`/slots/${slot.slotId}`}
          favorite={favorite}
          interestAlertAgreed={interestAlertAgreed}
        />
      </div>

      <Card className="mx-4 gap-3 px-4 text-base md:sticky md:top-22 md:col-start-2 md:row-span-3 md:row-start-1 md:mx-0 md:p-5">
        {/* 오른쪽 위 [공유](C-310)와 [관심 매물](C-211). 공유 링크를 붙이면 할인율·시간·샵 이름 미리보기 그림이 뜨고, 관심 매물은 관심 화면 [매물 보기]에 모은다 */}
        <div className="flex items-start justify-between gap-2">
          <div className="flex min-w-0 flex-col gap-1">
            <p className="text-sm text-muted-foreground">{shop.name}</p>
            {/* 디자이너 이름(S-110)은 카드처럼 메뉴 이름 옆에 적은 그대로 한 곳에만 둔다(12/4 정찬형). 적었을 때만 보인다.
                보이는 디자이너면 이름 옆에 작은 사진을 두고, 이름이나 사진을 누르면 프로필 창이 열린다(C-312).
                숨긴 디자이너는 이름만 보인다 */}
            <h2 className="text-xl font-bold">
              {slot.designer && menu.designerName ? (
                <span className="min-w-0">
                  {menu.name}
                  <span className="font-normal text-muted-foreground">
                    {' '}
                    <span aria-hidden>·</span>{' '}
                    <DesignerNameButton
                      designer={slot.designer}
                      name={menu.designerName}
                      exceptKey={`slot:${slot.slotId}`}
                    />
                  </span>
                </span>
              ) : (
                <MenuName name={menu.name} designerName={menu.designerName} wrap />
              )}
            </h2>
          </div>
          <div className="flex shrink-0 items-start gap-1.5">
            <ShareButton
              slotId={slot.slotId}
              title={slotShareTitle(slot)}
              text={slotShareText(slot)}
            />
            <InterestButton
              target={{ kind: 'slot', id: slot.slotId }}
              interested={slotInterested}
            />
          </div>
        </div>
        <SlotBadges kinds={slot.badges} />
        <Price
          listPrice={slot.listPrice}
          salePrice={slot.salePrice}
          discountRate={slot.discountRate}
        />
        {/* 추가 요금 옵션(S-111 ①): 가격 바로 아래. 옵션이 없으면 그리지 않는다 */}
        <ExtraOptionsList options={menu.extraOptions} />
        <div className="flex flex-col gap-1 rounded-xl bg-muted/60 p-3 text-sm">
          <p className="flex items-center gap-2">
            <Clock className="size-4 text-muted-foreground" aria-hidden />
            <span>
              {formatKst(new Date(slot.startAt))}
              {duration ? ` · ${duration}` : ''}
            </span>
          </p>
          <Countdown
            targetAt={slot.startAt}
            serverNow={serverNow}
            className={
              nonRefundable ? 'pl-6 font-semibold text-destructive' : 'pl-6 text-muted-foreground'
            }
          />
        </div>
        <RefundPolicyDetails />
        <div className="hidden md:block">
          <ReserveButton
            slotId={slot.slotId}
            availability={slot.availability}
            holdPauseLabel={holdPauseLabel}
          />
        </div>
      </Card>

      {/* 탭은 이 묶음 안에서 위쪽에 붙어 따라온다(칸이 끝나면 멈춘다) */}
      <div className="flex flex-col gap-3 md:col-start-1 md:row-start-3">
        <DetailTabs tabs={TABS} />

        <MenuInfoSection
          menu={menu}
          listPrice={slot.listPrice}
          salePrice={slot.salePrice}
          discountRate={slot.discountRate}
        />

        <DetailSection id="shop-info" title="샵 정보">
          <ShopPhoneLink phone={shop.phone} />
          <ShopLinkButtons shop={shop} />
          <ShopProfileLink shopId={shop.shopId} />
        </DetailSection>

        <DetailSection id="location" title="위치">
          <ShopLocationBlock shop={shop} />
        </DetailSection>

        <DetailSection id="other-slots" title="이 샵의 다른 매물">
          {otherItems.length > 0 ? (
            <ul className="flex flex-col">
              {otherItems.map((item) => (
                <li key={item.kind === 'slot' ? item.slotId : item.windowId}>
                  <ShopSlotRow item={item} serverNow={serverNow} />
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">지금 이 샵에 다른 매물이 없어요.</p>
          )}
        </DetailSection>

        {/* 맨 아래 회색 작은 글자로 [신고](C-311). 시간대 안에서 만든 매물은 그 시간대를 신고한다. 다른 매물로 옮기면 처음부터 그린다 */}
        <ReportLink
          key={slot.slotId}
          target={slotReportTarget(slot)}
          reported={reported}
          customer={customer}
          returnPath={`/slots/${slot.slotId}`}
          className="px-2 md:px-0"
        />
      </div>

      <div className="fixed inset-x-0 bottom-[calc(3.5rem+env(safe-area-inset-bottom))] z-20 mx-auto w-full max-w-[480px] border-t bg-background p-3 md:hidden">
        <ReserveButton
          slotId={slot.slotId}
          availability={slot.availability}
          holdPauseLabel={holdPauseLabel}
        />
      </div>
    </article>
  );
}
