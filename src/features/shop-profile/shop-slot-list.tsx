'use client';

import { useLayoutEffect, useState } from 'react';

import { Button } from '@/components/ui/button';
import { maintenanceMessageOf } from '@/lib/maintenance-message';
import { loadShopSlots } from '@/app/(customer)/(tabs)/shops/[shopId]/actions';
import { ShopSlotRow } from '@/features/map/slot-list/shop-group';
import { listItemKey } from '@/features/map/slot-list/types';

import { appendShopSlots, replaceFirstPage, type ShopSlotPages } from './shop-slot-pages';

export const SHOP_SLOTS_TEXTS = {
  more: '더 보기',
  loading: '불러오는 중…',
  moreFailed: '더 불러오지 못했어요. 다시 눌러 주세요.',
} as const;

/**
 * 샵 프로필 '지금 매물' 줄과 [더 보기](C-309, #1012 손-2). 첫 쪽(20개)은 페이지가 싣고, 누르면 다음 쪽을 이어 붙인다.
 * 디자이너를 바꾸면(?designer=) 처음부터 보도록 부르는 쪽에서 key를 준다
 */
export function ShopSlotList({
  shopId,
  designerId,
  first,
}: {
  shopId: string;
  /** '지금 매물'을 거른 디자이너. null이면 [전체] */
  designerId: string | null;
  /** 서버가 실은 첫 쪽 */
  first: ShopSlotPages;
}) {
  const [shown, setShown] = useState({ first, pages: first });
  // [더 보기]가 실패하면 보여 줄 문구를 담는다(전체 점검 중이면 점검 문구, A-117)
  const [more, setMore] = useState<'idle' | 'loading' | { failed: string }>('idle');
  // 샵 프로필을 떠나면 Next.js가 이 화면을 숨겨 두었다가 그대로 다시 보여준다(Activity). 지난 실패 문구는 떠날 때 지운다
  useLayoutEffect(() => () => setMore('idle'), []);

  // 서버가 첫 쪽을 새로 보내면([팔로우]를 누른 뒤 등) 펼친 매물은 두고 앞쪽만 바꾼다
  if (shown.first.serverNow !== first.serverNow) {
    setShown({ first, pages: replaceFirstPage(shown.pages, first) });
  }
  const { items, nextCursor, serverNow } = shown.pages;

  async function loadMore(cursor: string) {
    setMore('loading');
    try {
      const result = await loadShopSlots({ shopId, designerId, cursor });
      if (!result.ok) {
        setMore({ failed: SHOP_SLOTS_TEXTS.moreFailed });
        return;
      }
      setShown((prev) => ({ ...prev, pages: appendShopSlots(prev.pages, cursor, result.data) }));
      setMore('idle');
    } catch (caught) {
      setMore({ failed: maintenanceMessageOf(caught) ?? SHOP_SLOTS_TEXTS.moreFailed });
    }
  }

  return (
    <>
      <ul className="flex flex-col">
        {items.map((item) => (
          <li key={listItemKey(item)}>
            <ShopSlotRow item={item} serverNow={serverNow} />
          </li>
        ))}
      </ul>
      {nextCursor ? (
        <div className="flex flex-col items-center gap-2 pt-1">
          {typeof more === 'object' ? (
            <p role="alert" className="text-sm text-destructive">
              {more.failed}
            </p>
          ) : null}
          <Button
            type="button"
            variant="outline"
            className="h-10 px-8"
            disabled={more === 'loading'}
            onClick={() => void loadMore(nextCursor)}
          >
            {more === 'loading' ? SHOP_SLOTS_TEXTS.loading : SHOP_SLOTS_TEXTS.more}
          </Button>
        </div>
      ) : null}
    </>
  );
}
