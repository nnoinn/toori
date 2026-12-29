'use client';

// 관심 화면의 [매물 보기]와 [샵 보기](C-211). 서버 화면이 준 것을 그리고, 하트나 팔로우를 바꾸면 이 부분만 다시 읽는다(useFreshSource, SHOW-48).
// '마감된 매물' 칸과 팔로우한 샵은 앞 20개를 서버 화면이 싣고, [더 보기]를 누르면 다음 20개를 받아 붙인다(#1012 손-4).
// 버튼의 모양과 말은 샵 프로필의 [더 보기]와 같다

import { useLayoutEffect, useState } from 'react';
import Link from 'next/link';
import { cn } from 'cn';

import { Button, buttonVariants } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/state';
import { ShopGroupList } from '@/features/map/slot-list/shop-group';
import { INTEREST_GROUP_PREVIEW_COUNT, type ShopGroup } from '@/features/map/slot-list/shop-groups';
import { ListItemRow } from '@/features/map/slot-list/slot-list';
import { type ListItem, listItemKey } from '@/features/map/slot-list/types';
import { maintenanceMessageOf } from '@/lib/maintenance-message';

import {
  loadClosedInterests,
  loadInterestShops,
  reloadInterestShops,
  reloadInterestSlots,
} from './actions';
import type { InterestShopsSource, InterestSlotsSource } from './interest-sources';
import {
  addItems,
  type FirstItems,
  nextKeys,
  renewItems,
  shownItems,
  startItems,
} from './more-items';
import { interestIdsFrom } from './slot-interest-rules';
import { useFreshSource } from './use-saved-marks';

const MORE_TEXTS = {
  more: '더 보기',
  loading: '불러오는 중…',
  failed: '더 불러오지 못했어요. 다시 눌러 주세요.',
} as const;

/** 실패하면 보여 줄 문구를 담는다(전체 점검 중이면 점검 문구, A-117) */
type Step = 'idle' | 'loading' | { failed: string };

/** 서버 화면이 준 앞쪽에 [더 보기]로 받은 것을 이어 붙인다(more-items.ts) */
function useMoreItems<T>(source: FirstItems<T>, keyOf: (item: T) => string) {
  const [state, setState] = useState(() => startItems(source, keyOf));
  const [step, setStep] = useState<Step>('idle');
  // 이 화면을 떠나면 Next.js가 숨겨 두었다가 그대로 다시 보여준다(Activity). 지난 실패 문구는 떠날 때 지운다
  useLayoutEffect(() => () => setStep('idle'), []);

  // 다시 읽으면(하트를 끈 뒤, 팔로우를 끊고 돌아온 뒤 등) 새 순서를 따르고, 펼친 것은 그대로 둔다
  if (state.serverNow !== source.serverNow) setState(renewItems(state, source, keyOf));

  return {
    items: shownItems(state),
    /** 더 받을 것이 있으면 [더 보기]를 보여 준다 */
    hasMore: nextKeys(state).length > 0,
    step,
    /** 받기 시작한다. 이번에 물을 열쇠를 준다 */
    start(): string[] {
      setStep('loading');
      return nextKeys(state);
    },
    /** 받은 것을 붙인다. 받지 못했으면 null과 보여 줄 문구 */
    finish(asked: string[], items: T[] | null, failed: string = MORE_TEXTS.failed) {
      if (items) setState((prev) => addItems(prev, asked, items, keyOf));
      setStep(items ? 'idle' : { failed });
    },
  };
}

function MoreButton({ step, onClick }: { step: Step; onClick: () => void }) {
  return (
    <div className="flex flex-col items-center gap-2 pt-1">
      {typeof step === 'object' ? (
        <p role="alert" className="text-sm text-destructive">
          {step.failed}
        </p>
      ) : null}
      <Button
        type="button"
        variant="outline"
        className="h-10 px-8"
        disabled={step === 'loading'}
        onClick={onClick}
      >
        {step === 'loading' ? MORE_TEXTS.loading : MORE_TEXTS.more}
      </Button>
    </div>
  );
}

/** 흰 판 모양. 불러오는 동안의 회색 틀과 같은 것을 화면이 준다 */
type Frame = { frameClassName: string };
type ListProps<T> = FirstItems<T> & Frame;

/** [매물 보기]의 '마감된 매물' 칸. order는 마감된 관심 매물 전부의 열쇠(interestKey)다. 흐리게 보여 주되 눌러서 상세는 볼 수 있다 */
function ClosedInterestList({ frameClassName, ...source }: ListProps<ListItem>) {
  const { items, hasMore, step, start, finish } = useMoreItems(source, listItemKey);

  async function loadMore() {
    const keys = start();
    try {
      const result = await loadClosedInterests(interestIdsFrom(keys));
      finish(keys, result.ok ? result.data : null);
    } catch (caught) {
      finish(keys, null, maintenanceMessageOf(caught) ?? MORE_TEXTS.failed);
    }
  }

  return (
    <section aria-label="마감된 매물" className="flex flex-col gap-2">
      <h2 className="px-4 text-sm font-semibold text-muted-foreground md:px-0">
        마감된 매물 {source.order.length}개
      </h2>
      <ul className={cn(frameClassName, 'opacity-50 [&>li]:border-b')}>
        {items.map((item) => (
          <li key={listItemKey(item)}>
            <ListItemRow item={item} serverNow={source.serverNow} />
          </li>
        ))}
      </ul>
      {hasMore ? <MoreButton step={step} onClick={() => void loadMore()} /> : null}
    </section>
  );
}

const shopIdOf = (group: ShopGroup) => group.shop.shopId;

/** [샵 보기]의 샵 묶음 목록. order는 지금 예약할 수 있는 매물이 있는 팔로우한 샵 전부의 id다. 샵마다 매물을 2개까지 먼저 보여 준다 */
function InterestShopList({ frameClassName, ...source }: ListProps<ShopGroup>) {
  const { items, hasMore, step, start, finish } = useMoreItems(source, shopIdOf);

  async function loadMore() {
    const shopIds = start();
    try {
      const result = await loadInterestShops({ shopIds });
      finish(shopIds, result.ok ? result.data : null);
    } catch (caught) {
      finish(shopIds, null, maintenanceMessageOf(caught) ?? MORE_TEXTS.failed);
    }
  }

  return (
    <>
      <ShopGroupList
        groups={items}
        serverNow={source.serverNow}
        frameClassName={frameClassName}
        previewCount={INTEREST_GROUP_PREVIEW_COUNT}
      />
      {hasMore ? <MoreButton step={step} onClick={() => void loadMore()} /> : null}
    </>
  );
}

const listLink = (
  <Link href="/home/list" className={buttonVariants({ className: 'max-md:h-10' })}>
    매물 목록 보기
  </Link>
);

const reloadSlots = () => reloadInterestSlots().catch(() => null);
const reloadShops = () => reloadInterestShops().catch(() => null);

/** [매물 보기]: 관심 매물. 지금 예약할 수 있는 매물 위, 마감된 매물은 흐리게 아래 칸 */
export function InterestSlotsView({
  source,
  frameClassName,
}: { source: InterestSlotsSource } & Frame) {
  const { open, closedKeys, closed, serverNow } = useFreshSource('interest', source, reloadSlots);

  if (open.length === 0 && closedKeys.length === 0) {
    return (
      <EmptyState
        title="아직 관심 매물이 없어요"
        description="매물 상세의 '관심 매물'을 누르면 그 매물을 여기서 모아 볼 수 있어요."
        action={listLink}
      />
    );
  }

  return (
    <section aria-label="관심 매물" className="flex flex-col gap-4">
      <p className="px-4 text-sm text-muted-foreground md:px-0">최근에 관심 표시한 순이에요.</p>
      {open.length > 0 ? (
        <ul
          aria-label="지금 예약할 수 있는 관심 매물"
          className={cn(frameClassName, '[&>li]:border-b')}
        >
          {open.map((item) => (
            <li key={listItemKey(item)}>
              <ListItemRow item={item} serverNow={serverNow} />
            </li>
          ))}
        </ul>
      ) : (
        <p className="mx-4 rounded-xl border bg-card p-4 text-sm text-muted-foreground md:mx-0">
          지금 예약할 수 있는 관심 매물이 없어요.
        </p>
      )}
      {closedKeys.length > 0 ? (
        <ClosedInterestList
          order={closedKeys}
          first={closed}
          serverNow={serverNow}
          frameClassName={frameClassName}
        />
      ) : null}
    </section>
  );
}

/** [샵 보기]: 팔로우한 샵마다 지금 예약할 수 있는 매물을 2개까지 */
export function InterestShopsView({
  source,
  frameClassName,
}: { source: InterestShopsSource } & Frame) {
  const { shopCount, ...shops } = useFreshSource('follow', source, reloadShops);

  if (shopCount === 0) {
    return (
      <EmptyState
        title="아직 팔로우한 샵이 없어요"
        description="매물을 보다가 샵 이름 옆 '팔로우'를 누르면 그 샵의 매물을 여기서 모아 볼 수 있어요."
        action={listLink}
      />
    );
  }

  return (
    <section aria-label="팔로우한 샵" className="flex flex-col gap-2">
      <p className="px-4 text-sm text-muted-foreground md:px-0">
        팔로우한 샵 {shopCount}곳 중 지금 예약할 수 있는 매물이 있는 {shops.order.length}곳이에요.
        샵마다 시작이 가까운 순으로 {INTEREST_GROUP_PREVIEW_COUNT}개까지 보여줘요.
      </p>
      {shops.order.length === 0 ? (
        <EmptyState
          title="팔로우한 샵에 지금 올라온 매물이 없어요"
          description="팔로우한 샵에 새 매물이 올라오면 여기에 보여요."
        />
      ) : (
        <InterestShopList {...shops} frameClassName={frameClassName} />
      )}
    </section>
  );
}
