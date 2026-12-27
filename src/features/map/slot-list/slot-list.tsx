'use client';

import { useEffect, useLayoutEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { cn } from 'cn';

import { Button } from '@/components/ui/button';
import { SlotCard } from '@/components/ui/slot-card';
import { ErrorState, LoadingList } from '@/components/ui/state';
import { SlotInterestHeart } from '@/app/(customer)/(tabs)/home/favorites/slot-interests';

import { formatDistance } from './distance';
import { type ListAd, ListAdCard } from './list-ad-card';
import { withListAds } from './list-ads';
import { ShopGroupList } from './shop-group';
import { groupByShop } from './shop-groups';
import { applySortToSearch, SLOT_SORTS, type SlotSort } from './sort';
import { type ListItem, listItemKey } from './types';
import { WindowCard, windowMenuText } from './window-card';

type SlotListProps = {
  items: ListItem[];
  /** 서버가 준 "지금"(ISO). 남은 시간 계산 기준 */
  serverNow: string;
  /** 고른 정렬. 없으면 정렬 탭을 숨긴다(팔로우한 샵 매물은 빠른 시간순만) */
  sort?: SlotSort;
  /** loading: 처음 불러오는 중, error: 불러오지 못함 */
  status?: 'ready' | 'loading' | 'error';
  errorMessage?: string;
  onRetry?: () => void;
  /** 더 불러올 매물이 있으면 목록 끝에 닿았을 때 onLoadMore를 부른다 */
  hasMore?: boolean;
  loadingMore?: boolean;
  onLoadMore?: () => void;
  /** 다음 쪽을 받지 못한 이유. 있으면 저절로 더 부르지 않고 목록 끝에 안내와 [다시 시도]를 둔다 */
  moreError?: string | null;
  /** 매물이 없을 때 보여줄 것 */
  empty: React.ReactNode;
  /**
   * 목록 판 모양. 한 줄은 왼쪽 글 + 오른쪽 사진이고, 줄 사이는 구분선이다(지도 앱 장소 목록처럼, 11/18 정찬형).
   * page: 폰은 화면 폭, PC는 둥근 흰 판(매물 목록·팔로우한 샵 매물). panel: 지도 옆 칸, 폰의 지도 아래 목록. 둘 다 한 줄씩 쌓는다
   */
  columns?: 'page' | 'panel';
  /**
   * 매물 사이에 끼울 광고 카드(A-110 list_card). 매물 6개마다 하나이고, 거리순 샵 묶음은 매물 수를 더해 6개 이상이 된 묶음 뒤다(list-ads.ts).
   * 여러 개면 순서대로 돌려 쓴다. 넘기지 않거나 비었으면 지금과 같다(매물 목록 화면만 넘긴다)
   */
  ads?: readonly ListAd[];
};

// 흰 판(샵 묶음 목록도 같이 쓴다). 줄마다 아래 구분선을 긋고, 마지막 줄의 선은 판 밖으로 밀어 숨긴다(-mb-px + overflow-hidden)
const FRAME_CLASS = {
  page: 'overflow-hidden bg-card md:rounded-2xl md:border',
  panel: 'overflow-hidden border-y bg-card md:border-b-0',
} as const;

/** 고른 정렬을 다 보이게 밀 때 줄 끝과 두는 사이(px). 폰의 줄 여백(px-4)과 같다 */
const SORT_TAB_MARGIN = 16;

/** 정렬 탭 (C-205). 고른 정렬은 주소창에 저장한다 */
export function SortTabs({ sort }: { sort: SlotSort }) {
  const router = useRouter();
  const rowRef = useRef<HTMLDivElement>(null);

  // 폰에서는 줄이 화면보다 넓어서 고른 정렬이 끝에서 잘릴 수 있다. 처음 그릴 때와 바꿀 때 다 보일 만큼만 이 줄을 옆으로 민다.
  // scrollIntoView는 페이지나 지도 아래 목록까지 위아래로 움직일 수 있어서(내려 보다가 뒤로 왔을 때 등) 쓰지 않는다
  useLayoutEffect(() => {
    const row = rowRef.current;
    const tab = row?.querySelector('[aria-selected="true"]');
    if (!row || !tab) return;
    const rowBox = row.getBoundingClientRect();
    const tabBox = tab.getBoundingClientRect();
    const hiddenRight = tabBox.right + SORT_TAB_MARGIN - rowBox.right;
    const hiddenLeft = rowBox.left + SORT_TAB_MARGIN - tabBox.left;
    if (hiddenRight > 0) row.scrollLeft += hiddenRight;
    else if (hiddenLeft > 0) row.scrollLeft -= hiddenLeft;
  }, [sort]);

  function select(next: SlotSort) {
    if (next === sort) return;
    const query = applySortToSearch(new URLSearchParams(window.location.search), next).toString();
    // 지금 화면 주소는 그대로 두고 주소 뒤 값만 바꾼다
    const path = window.location.pathname;
    router.replace(query ? `${path}?${query}` : path, { scroll: false });
  }

  return (
    // 다섯 개가 한 줄이다. 칸이 좁으면(PC 지도 옆 목록 400px) 버튼 여백을 줄여 다 보이게 하고, 더 좁은 폰에서는 옆으로 밀어 본다
    <div className="@container">
      <div
        ref={rowRef}
        role="tablist"
        aria-label="정렬"
        // -my-1 py-1: 옆으로 미는 칸은 밖으로 나간 것을 자른다. 키보드 초점 테두리가 잘리지 않게 위아래 자리를 둔다
        className="-my-1 flex [scrollbar-width:none] gap-0.5 overflow-x-auto px-3 py-1 max-md:gap-1 max-md:px-4 @md:gap-1"
      >
        {SLOT_SORTS.map((item) => (
          <button
            key={item.key}
            type="button"
            role="tab"
            aria-selected={sort === item.key}
            className={cn(
              // 폰에서는 손가락으로 누르기 쉽게 높이를 키운다(40px)
              'shrink-0 rounded-full px-2 py-1 text-sm whitespace-nowrap max-md:min-h-10 max-md:px-3 @md:px-3',
              sort === item.key
                ? 'bg-foreground font-semibold text-background'
                : 'text-muted-foreground',
            )}
            onClick={() => select(item.key)}
          >
            {item.label}
          </button>
        ))}
      </div>
    </div>
  );
}

/**
 * 매물 카드 목록 (J4, C-204). 시간대 매물(#308)은 시간대 카드로 섞여 있다. 끝에 닿으면 다음 20개를 부른다(D8).
 * 거리순(기본)은 같은 샵 매물이 붙어 오므로 샵별로 묶어 보여준다(11/18 정찬형). 다른 정렬과 팔로우한 샵 매물은 매물 한 줄씩이다
 */
export function SlotList({
  items,
  serverNow,
  sort,
  status = 'ready',
  errorMessage,
  onRetry,
  hasMore = false,
  loadingMore = false,
  onLoadMore,
  moreError = null,
  empty,
  columns = 'page',
  ads = [],
}: SlotListProps) {
  const sentinelRef = useRef<HTMLDivElement>(null);
  const grouped = sort === 'near';
  const onLoadMoreRef = useRef(onLoadMore);

  useEffect(() => {
    onLoadMoreRef.current = onLoadMore;
  });

  useEffect(() => {
    const sentinel = sentinelRef.current;
    if (!sentinel || !hasMore || loadingMore) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) onLoadMoreRef.current?.();
      },
      { rootMargin: '200px' },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [hasMore, loadingMore, items.length]);

  return (
    <div className="flex flex-col gap-2">
      {sort ? <SortTabs sort={sort} /> : null}
      {status === 'loading' ? (
        <LoadingList count={4} className={FRAME_CLASS[columns]} />
      ) : status === 'error' ? (
        <ErrorState
          description={errorMessage}
          action={
            onRetry ? (
              <Button type="button" variant="outline" className="max-md:h-10" onClick={onRetry}>
                다시 시도
              </Button>
            ) : undefined
          }
        />
      ) : items.length === 0 ? (
        empty
      ) : grouped ? (
        <ShopGroupList
          groups={groupByShop(items)}
          serverNow={serverNow}
          frameClassName={FRAME_CLASS[columns]}
          ads={ads}
        />
      ) : (
        <div className={FRAME_CLASS[columns]}>
          <ul className="-mb-px [&>li]:border-b">
            {withListAds(items, () => 1, ads).map((row) =>
              row.kind === 'entry' ? (
                <li key={listItemKey(row.entry)}>
                  <ListItemRow item={row.entry} serverNow={serverNow} />
                </li>
              ) : (
                <li key={`ad:${row.order}:${row.ad.id}`}>
                  <ListAdCard ad={row.ad} />
                </li>
              ),
            )}
          </ul>
        </div>
      )}
      {status === 'ready' && hasMore && moreError ? (
        <div
          role="alert"
          className={cn(
            'mx-4 my-2 flex items-center justify-between gap-3 rounded-lg border bg-card px-3 py-2 text-sm',
            columns === 'page' && 'md:mx-0',
          )}
        >
          <span>{moreError}</span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="max-md:h-10"
            onClick={onLoadMore}
          >
            다시 시도
          </Button>
        </div>
      ) : status === 'ready' && hasMore ? (
        <div ref={sentinelRef} className="py-2">
          {loadingMore ? <LoadingList count={2} className={FRAME_CLASS[columns]} /> : null}
        </div>
      ) : null}
    </div>
  );
}

/**
 * 목록 한 줄(매물이면 SlotCard, 시간대면 WindowCard). 왼쪽 글 + 오른쪽 사진. 줄 사이 선은 감싸는 쪽(ul)이 긋는다.
 * 매물 목록·관심 화면·고객 홈(로비)·샵 프로필의 매물 칸이 같이 쓴다.
 * 매물·시간대 카드 모두 사진 위에 관심 매물 하트를 얹는다(C-211)
 */
export function ListItemRow({ item, serverNow }: { item: ListItem; serverNow: string }) {
  return item.kind === 'slot' ? (
    <SlotCard
      layout="list"
      href={`/slots/${item.slotId}`}
      imageUrl={item.imageUrl}
      shopName={item.shopName}
      category={item.category}
      menuName={item.menuName}
      designerName={item.designerName}
      startAt={item.startAt}
      serverNow={serverNow}
      listPrice={item.listPrice}
      salePrice={item.salePrice}
      discountRate={item.discountRate}
      badges={item.badges}
      distanceText={formatDistance(item.distanceMeters)}
      action={
        <SlotInterestHeart target={{ kind: 'slot', id: item.slotId }} menuName={item.menuName} />
      }
    />
  ) : (
    <WindowCard
      href={`/windows/${item.windowId}`}
      imageUrl={item.imageUrl}
      shopName={item.shopName}
      category={item.category}
      firstMenuName={item.firstMenuName}
      menuCount={item.menuCount}
      designerNames={item.designerNames}
      startAt={item.startAt}
      endAt={item.endAt}
      maxDiscountRate={item.maxDiscountRate}
      minSalePrice={item.minSalePrice}
      distanceText={formatDistance(item.distanceMeters)}
      action={
        <SlotInterestHeart
          target={{ kind: 'window', id: item.windowId }}
          menuName={windowMenuText(item.firstMenuName, item.menuCount)}
        />
      }
    />
  );
}
