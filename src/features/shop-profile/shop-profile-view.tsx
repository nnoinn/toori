// 샵 프로필(C-309)의 그리는 부분. 원장님 수정 화면 옆 미리보기(#839)도 이 부품을 그대로 쓰도록 손님 화면 폴더 밖에 둔다.
// DB 조회는 손님 화면 폴더(shops/[shopId]/page.tsx·queries.ts)에 있다.

import { ChevronDown } from 'lucide-react';

import { Card } from '@/components/ui/card';
import { DesignerList } from '@/features/designer-profile/designer-list';
import type { ListItem } from '@/features/map/slot-list/types';

import {
  DetailSection,
  DetailTop,
  ShopHoursList,
  ShopLinkButtons,
  ShopLocationBlock,
  ShopPhoneLink,
} from '@/features/slot-detail/detail-parts';
import { DetailTabs } from '@/features/slot-detail/detail-tabs';
import { FavoriteButton } from '@/app/(customer)/(tabs)/slots/[slotId]/favorite-button';
import { ReportLink } from '@/app/(customer)/(tabs)/slots/[slotId]/report-link';
import {
  sellerInfoRows,
  shouldShowDesignerFilter,
} from '@/app/(customer)/(tabs)/shops/[shopId]/shop-format';
import type { ShopProfile } from '@/app/(customer)/(tabs)/shops/[shopId]/types';

import { SHOP_DESIGNERS_TAB, shopProfileTabs } from './profile-tabs';
import { DesignerFilter, DESIGNER_FILTER_TEXTS } from './designer-filter';
import { ShopMenuBoard } from './shop-menu-board';
import { ShopSlotList } from './shop-slot-list';

type ShopProfileViewProps = {
  profile: ShopProfile;
  /** 서버가 준 "지금"(ISO) */
  serverNow: string;
  /** 이 샵에 지금 올라온 매물(시간대 포함, 시작이 가까운 순) 첫 쪽 */
  items: ListItem[];
  /** 매물이 더 있으면 다음 쪽 커서([더 보기]). 미리보기는 넘기지 않아 [더 보기]가 없다 */
  nextCursor?: string | null;
  /** 이 샵을 팔로우했는지(#215, C-211). 고객으로 로그인하지 않았으면 false */
  favorite: boolean;
  /** 관심 동네·팔로우한 샵 새 매물 알림에 동의했는지([팔로우] 버튼의 동의 권유) */
  interestAlertAgreed: boolean;
  /** 이 샵을 신고했는지(C-311). 고객으로 로그인하지 않았으면 false */
  reported: boolean;
  /** 고객으로 로그인했는지([신고]를 누르면 창을 열지, 로그인으로 보낼지) */
  customer: boolean;
  /** 팔로우·신고하다 로그인·약관 동의로 갔을 때 돌아올 주소(이 프로필) */
  returnPath: string;
  /** 원장님 화면 옆 미리보기(#839)로 그리는지. 칸 안에서 스크롤해서 탭 표시는 첫 탭에 둔다 */
  preview?: boolean;
  /** '지금 매물'을 거른 디자이너(주소의 ?designer=, C-312). null이면 [전체]. 미리보기는 거르는 버튼이 없다 */
  selectedDesignerId?: string | null;
};

/**
 * 샵 프로필 (C-309). 매물 상세와 같은 틀로 위에 사진 묶음 → 샵 이름·[팔로우] → 탭(지금 매물·디자이너·메뉴·샵 정보·위치)과 칸,
 * 맨 아래 접힌 판매자 정보. 매물을 누르면 매물(시간대) 상세로 간다. 디자이너 칸(C-312)은 디자이너를 둔 샵에만 있다.
 * PC(md 이상)는 가운데 최대 768px 한 칸이다(오른쪽 예약 상자가 없어서)
 */
export function ShopProfileView({
  profile,
  serverNow,
  items,
  nextCursor = null,
  favorite,
  interestAlertAgreed,
  reported,
  customer,
  returnPath,
  preview = false,
  selectedDesignerId = null,
}: ShopProfileViewProps) {
  const { shop } = profile;
  // 원장님 샵 정보 미리보기(#888)처럼 디자이너를 넘기지 않으면 디자이너 칸이 없다
  const designers = profile.designers ?? [];
  const selectedName =
    designers.find((designer) => designer.designerId === selectedDesignerId)?.name ?? null;
  return (
    <article className="flex flex-1 flex-col gap-3 pb-6 md:mx-auto md:w-full md:max-w-3xl md:gap-4 md:px-6 md:py-6">
      <DetailTop imageUrls={profile.imageUrls} shopName={shop.name} photosKey={shop.shopId} />

      <div className="flex items-start justify-between gap-3 px-4 max-md:flex-wrap md:px-0">
        <h1 className="flex min-w-0 items-baseline gap-2 max-md:flex-1">
          <span className="truncate text-xl font-bold">{shop.name}</span>
          <span className="shrink-0 text-sm text-muted-foreground">{profile.category}</span>
        </h1>
        <FavoriteButton
          shopId={shop.shopId}
          returnPath={returnPath}
          favorite={favorite}
          serverNow={serverNow}
          interestAlertAgreed={interestAlertAgreed}
        />
      </div>

      <div className="flex flex-col gap-3">
        <DetailTabs tabs={shopProfileTabs(designers.length > 0)} followScroll={!preview} />

        <DetailSection id="shop-slots" title="지금 매물">
          {!preview && shouldShowDesignerFilter(designers.length, selectedDesignerId) ? (
            <DesignerFilter
              shopId={profile.shop.shopId}
              designers={designers}
              selectedId={selectedDesignerId}
            />
          ) : null}
          {items.length > 0 ? (
            <ShopSlotList
              key={selectedDesignerId ?? 'all'}
              shopId={shop.shopId}
              designerId={selectedDesignerId}
              first={{ items, nextCursor, serverNow }}
            />
          ) : (
            <p className="text-sm text-muted-foreground">
              {selectedName
                ? DESIGNER_FILTER_TEXTS.empty(selectedName)
                : '지금 이 샵에 올라온 매물이 없어요.'}
            </p>
          )}
        </DetailSection>

        {/* 디자이너(C-312): 원장님이 숨기지 않은 디자이너를 정한 순서로. 누르면 프로필 창. 디자이너가 없는 샵은 칸이 없다 */}
        {designers.length > 0 ? (
          <DetailSection id={SHOP_DESIGNERS_TAB.id} title={SHOP_DESIGNERS_TAB.label}>
            <DesignerList designers={designers} />
          </DetailSection>
        ) : null}

        {/* 메뉴판(12/19 회의): 서비스 종류별로 묶어 이름·디자이너·정가·소요 시간, 옵션은 접어서 */}
        <DetailSection id="shop-menus" title="메뉴">
          {profile.menus.length > 0 ? (
            <ShopMenuBoard menus={profile.menus} />
          ) : (
            <p className="text-sm text-muted-foreground">원장님이 아직 메뉴를 올리지 않았어요.</p>
          )}
        </DetailSection>

        <DetailSection id="shop-about" title="샵 정보">
          {shop.description ? (
            <p className="text-sm whitespace-pre-line">{shop.description}</p>
          ) : (
            <p className="text-sm text-muted-foreground">샵 소개가 아직 없어요.</p>
          )}
          <ShopHoursList businessHours={shop.businessHours} />
          <ShopPhoneLink phone={shop.phone} />
          <ShopLinkButtons shop={shop} />
        </DetailSection>

        <DetailSection id="shop-location" title="위치">
          <ShopLocationBlock shop={shop} />
        </DetailSection>

        <SellerInfoDetails profile={profile} />

        {/* 맨 아래 회색 작은 글자로 [신고](C-311). 다른 샵으로 옮기면 처음부터 그린다 */}
        <ReportLink
          key={shop.shopId}
          target={{ kind: 'shop', id: shop.shopId }}
          reported={reported}
          customer={customer}
          returnPath={returnPath}
          className="px-2 md:px-0"
        />
      </div>
    </article>
  );
}

/** 판매자 정보(C-309): 맨 아래에 접어 둔다. 값은 원장님이 입점 때 낸 사업자 정보 */
function SellerInfoDetails({ profile }: { profile: ShopProfile }) {
  return (
    <Card className="mx-4 px-4 py-3 text-sm md:mx-0 md:px-5">
      <details className="group">
        <summary className="flex cursor-pointer list-none items-center justify-between font-medium text-muted-foreground max-md:min-h-10">
          판매자 정보
          <ChevronDown className="size-4 transition-transform group-open:rotate-180" aria-hidden />
        </summary>
        {/* 값 칸은 minmax(0,1fr). 1fr은 띄어쓰기 없는 긴 상호·주소만큼 넓어져서 끝이 잘렸다(#1012 18번) */}
        <dl className="grid grid-cols-[6.5rem_minmax(0,1fr)] gap-x-3 gap-y-1.5 pt-3">
          {sellerInfoRows(profile.seller).map((row) => (
            <div key={row.label} className="contents">
              <dt className="text-muted-foreground">{row.label}</dt>
              <dd className="break-keep">{row.value}</dd>
            </div>
          ))}
        </dl>
      </details>
    </Card>
  );
}
