'use client';

// 관심 화면의 '마감된 매물' 칸과 팔로우한 샵 목록(C-211). 앞 20개는 서버 화면이 싣고, [더 보기]를 누르면 다음 20개를 받아 붙인다(#1012 손-4).
// 버튼의 모양과 말은 샵 프로필의 [더 보기]와 같다

import { useLayoutEffect, useState } from 'react';
import { cn } from 'cn';

import { Button } from '@/components/ui/button';
import { ShopGroupList } from '@/features/map/slot-list/shop-group';
import { INTEREST_GROUP_PREVIEW_COUNT, type ShopGroup } from '@/features/map/slot-list/shop-groups';
import { ListItemRow } from '@/features/map/slot-list/slot-list';
import { type ListItem, listItemKey } from '@/features/map/slot-list/types';

import { loadClosedInterests, loadInterestShops } from './actions';
import {
  addItems,
  type FirstItems,
  nextKeys,
  renewItems,
  shownItems,
  startItems,
} from './more-items';
import { interestIdsFrom } from './slot-interest-rules';

const MORE_TEXTS = {
  more: '더 보기',
  loading: '불러오는 중…',
  failed: '더 불러오지 못했어요. 다시 눌러 주세요.',
} as const;

type Step = 'idle' | 'loading' | 'failed';

/** 서버 화면이 준 앞쪽에 [더 보기]로 받은 것을 이어 붙인다(more-items.ts) */
function useMoreItems<T>(source: FirstItems<T>, keyOf: (item: T) => string) {
  const [state, setState] = useState(() => startItems(source, keyOf));
  const [step, setStep] = useState<Step>('idle');
  // 이 화면을 떠나면 Next.js가 숨겨 두었다가 그대로 다시 보여준다(Activity). 지난 실패 문구는 떠날 때 지운다
  useLayoutEffect(() => () => setStep('idle'), []);

  // 서버가 화면을 새로 보내면(하트를 끈 뒤, 팔로우를 끊고 돌아온 뒤 등) 새 순서를 따르고, 펼친 것은 그대로 둔다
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
    /** 받은 것을 붙인다. 받지 못했으면 null */
    finish(asked: string[], items: T[] | null) {
      if (items) setState((prev) => addItems(prev, asked, items, keyOf));
      setStep(items ? 'idle' : 'failed');
    },
  };
}

function MoreButton({ step, onClick }: { step: Step; onClick: () => void }) {
  return (
    <div className="flex flex-col items-center gap-2 pt-1">
      {step === 'failed' ? (
        <p role="alert" className="text-sm text-destructive">
          {MORE_TEXTS.failed}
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

type ListProps<T> = FirstItems<T> & {
  /** 흰 판 모양. 화면 위쪽의 다른 목록과 같은 것 */
  frameClassName: string;
};

/** [매물 보기]의 '마감된 매물' 칸. order는 마감된 관심 매물 전부의 열쇠(interestKey)다. 흐리게 보여 주되 눌러서 상세는 볼 수 있다 */
export function ClosedInterestList({ frameClassName, ...source }: ListProps<ListItem>) {
  const { items, hasMore, step, start, finish } = useMoreItems(source, listItemKey);

  async function loadMore() {
    const keys = start();
    try {
      const result = await loadClosedInterests(interestIdsFrom(keys));
      finish(keys, result.ok ? result.data : null);
    } catch {
      finish(keys, null);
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
export function InterestShopList({ frameClassName, ...source }: ListProps<ShopGroup>) {
  const { items, hasMore, step, start, finish } = useMoreItems(source, shopIdOf);

  async function loadMore() {
    const shopIds = start();
    try {
      const result = await loadInterestShops({ shopIds });
      finish(shopIds, result.ok ? result.data : null);
    } catch {
      finish(shopIds, null);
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
