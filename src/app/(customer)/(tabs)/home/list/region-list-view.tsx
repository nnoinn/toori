'use client';

import { useId } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { LoaderCircle, X } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/state';
import { ClearFiltersLink } from '@/features/map/clear-filters-link';
import { useListSearch } from '@/features/map/list-search';
import { noSlotsText } from '@/features/map/no-slots-text';
import type { ListAd } from '@/features/map/slot-list/list-ad-card';
import { SlotList } from '@/features/map/slot-list/slot-list';
import type { SlotSort } from '@/features/map/slot-list/sort';

import { applyKeywordToSearch } from '../search-rules';
import { useRegionSlots } from './use-region-slots';

type RegionListViewProps = {
  /** 화면에 적힌 동네·내 위치(locationKey). 바뀌면 다시 불러오고, 서버가 아는 위치와 다르면 화면을 새로 읽는다 */
  location: string;
  /** 제목에 붙일 범위 이름. 예: 안산시 단원구, 내 위치 · 안산시 단원구 */
  areaLabel: string;
  /** 검색어(C-210, 주소창 ?q=를 다듬은 것). 없으면 null */
  keyword: string | null;
  /** 필터를 하나라도 골랐는지. 매물이 없을 때 필터 때문인지 알려 준다 */
  filtered: boolean;
  sort: SlotSort;
  /** 서버가 준 "지금"(ISO). 목록을 받기 전 카드 남은 시간 기준 */
  serverNow: string;
  /** 매물이 없을 때 안내 아래에 둘 것(새 매물 알림 권유, C-208) */
  emptyAction?: React.ReactNode;
  /** 매물 사이에 끼울 광고 카드(A-110 list_card). 없거나 비었으면 카드를 그리지 않는다 */
  ads?: readonly ListAd[];
};

/**
 * 지도 없는 매물 목록 (#215 2장). 고른 동네(또는 내 위치가 속한 시·군·구) 안의 매물을 필터·정렬로 본다.
 * 다시 불러오는 동안 이전 목록을 두고 제목 옆에 작은 표시만, 실패하면 목록 위에 안내와 '다시 시도'(지도 홈과 같게).
 * 검색 중이면(C-210) 제목에 검색어와 [검색어 지우기]를 두고, 딱 맞는 매물을 다 보여 준 아래에 '비슷한 결과'를 나눠 보여 준다
 * (매물 수에 세지 않고 광고 카드도 넣지 않는다). 둘 다 없으면 같은 빈 화면(C-208)에 검색 안내를 쓴다
 */
export function RegionListView({
  location,
  areaLabel,
  keyword,
  filtered,
  sort,
  serverNow,
  emptyAction,
  ads,
}: RegionListViewProps) {
  const search = useSearchParams().toString();
  const { search: going, moving, hrefOf, change } = useListSearch();
  const withoutKeyword = applyKeywordToSearch(new URLSearchParams(going), '');
  const list = useRegionSlots({ location, search });
  const quoted = keyword ? `'${keyword}'` : null;
  // 딱 맞는 매물을 끝까지 불러온 뒤에만 아래에 붙인다(섞이지 않게)
  const similar = list.status === 'ready' && !list.hasMore ? list.similar : [];
  const similarTitleId = useId();

  return (
    <section aria-label="매물 목록" className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 px-4 md:px-0">
        <h1 className="font-semibold">
          {areaLabel} {quoted ? `${quoted} ` : ''}매물
          {list.total === null ? '' : ` ${list.total}개`}
        </h1>
        {keyword ? (
          // 검색만 풀고 필터·정렬은 그대로 둔다
          <Link
            href={hrefOf(withoutKeyword)}
            onNavigate={(event) => {
              event.preventDefault();
              change(withoutKeyword, true);
            }}
            className="flex h-8 items-center gap-1 rounded-full border bg-card px-3 text-xs text-muted-foreground hover:text-foreground"
          >
            검색어 지우기
            <X className="size-3.5" aria-hidden />
          </Link>
        ) : null}
        {list.refreshing || moving ? (
          <span role="status" className="flex items-center gap-1 text-xs text-muted-foreground">
            <LoaderCircle className="size-3.5 animate-spin" aria-hidden />
            불러오는 중…
          </span>
        ) : null}
      </div>
      {list.refreshError ? (
        <div
          role="alert"
          className="mx-4 flex items-center justify-between gap-3 rounded-lg border bg-card px-3 py-2 text-sm md:mx-0"
        >
          <span>{list.refreshError}</span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="max-md:h-10"
            onClick={list.retry}
          >
            다시 시도
          </Button>
        </div>
      ) : null}
      <div>
        <SlotList
          items={list.items}
          serverNow={list.serverNow ?? serverNow}
          sort={sort}
          status={list.status}
          errorMessage={list.errorMessage}
          onRetry={list.retry}
          hasMore={list.hasMore}
          loadingMore={list.loadingMore}
          onLoadMore={list.loadMore}
          moreError={list.moreError}
          ads={ads}
          empty={
            similar.length > 0 ? (
              <p className="px-4 py-2 text-sm text-muted-foreground md:px-0">
                {quoted}에 딱 맞는 매물은 없어요.
              </p>
            ) : (
              <EmptyState
                {...noSlotsText({ place: 'region', keyword, filtered })}
                action={
                  <div className="flex flex-col items-center gap-4">
                    {filtered ? <ClearFiltersLink /> : null}
                    {emptyAction}
                  </div>
                }
              />
            )
          }
        />
      </div>
      {similar.length > 0 ? (
        <section aria-labelledby={similarTitleId} className="mt-4 flex flex-col gap-2">
          <h2 id={similarTitleId} className="px-4 font-semibold md:px-0">
            비슷한 결과
          </h2>
          <SlotList items={similar} serverNow={list.serverNow ?? serverNow} empty={null} />
        </section>
      ) : null}
    </section>
  );
}
