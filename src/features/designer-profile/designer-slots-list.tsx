'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ChevronRight } from 'lucide-react';

import { Skeleton } from '@/components/ui/skeleton';
import { ShopSlotRow } from '@/features/map/slot-list/shop-group';
import { listItemKey } from '@/features/map/slot-list/types';
import { shopProfilePath } from '@/app/(customer)/(tabs)/shops/[shopId]/shop-format';

import { loadDesignerSlots } from './actions';
import type { DesignerSlots } from './designer-slots';
import { withoutDesignerName } from './slot-rows';

export const DESIGNER_SLOTS_TEXTS = {
  // 샵 프로필 '지금 매물'과 같은 이름(같은 것을 두 이름으로 부르지 않는다)
  title: '지금 매물',
  empty: '지금 올라온 매물이 없어요',
  failed: '매물을 불러오지 못했어요',
  more: '샵 프로필에서 더 보기',
} as const;

type State =
  | { status: 'loading' }
  | { status: 'failed' }
  | ({ status: 'done'; serverNow: string } & DesignerSlots);

/**
 * 디자이너 프로필 창 안 '지금 매물'(C-312). 창이 열릴 때 그려지므로 그때 서버에서 부른다.
 * 줄은 샵 프로필 '지금 매물'과 같은 줄(디자이너 이름만 뺀다)이고, 시작이 가까운 순서로 3개까지다. 더 있으면 샵 프로필의
 * 그 디자이너 매물로 가는 글자 링크를 둔다. 줄이나 링크를 누르면 onNavigate로 창을 닫는다
 */
export function DesignerSlotsList({
  designerId,
  exceptKey,
  onNavigate,
}: {
  designerId: string;
  /** 지금 보고 있는 매물·시간대(listItemKey 모양). 목록에서 뺀다 */
  exceptKey: string | null;
  onNavigate: () => void;
}) {
  const [state, setState] = useState<State>({ status: 'loading' });

  useEffect(() => {
    let alive = true;
    loadDesignerSlots({ designerId, exceptKey }).then(
      (result) => {
        if (!alive) return;
        setState(result.ok ? { status: 'done', ...result.data } : { status: 'failed' });
      },
      () => {
        if (alive) setState({ status: 'failed' });
      },
    );
    return () => {
      alive = false;
    };
  }, [designerId, exceptKey]);

  return (
    <section aria-label={DESIGNER_SLOTS_TEXTS.title} className="flex flex-col gap-1">
      <h3 className="text-sm font-medium text-muted-foreground">{DESIGNER_SLOTS_TEXTS.title}</h3>
      {state.status === 'loading' ? (
        <div aria-busy="true" className="flex flex-col gap-2 py-1">
          {[0, 1, 2].map((index) => (
            <Skeleton key={index} className="h-11 w-full" />
          ))}
        </div>
      ) : state.status === 'failed' ? (
        <p className="py-1 text-sm text-muted-foreground">{DESIGNER_SLOTS_TEXTS.failed}</p>
      ) : state.items.length === 0 ? (
        <p className="py-1 text-sm text-muted-foreground">{DESIGNER_SLOTS_TEXTS.empty}</p>
      ) : (
        // 줄(링크)을 누르면 창을 닫고 간다. 떠난 화면이 남아 있어도 돌아왔을 때 창이 열려 있지 않게
        <ul
          className="flex flex-col"
          onClick={(event) => {
            if ((event.target as HTMLElement).closest('a')) onNavigate();
          }}
        >
          {state.items.map((item) => (
            <li key={listItemKey(item)}>
              <ShopSlotRow item={withoutDesignerName(item)} serverNow={state.serverNow} />
            </li>
          ))}
        </ul>
      )}
      {state.status === 'done' && state.hasMore && state.shopId ? (
        <Link
          href={`${shopProfilePath(state.shopId, designerId)}#shop-slots`}
          onClick={onNavigate}
          className="inline-flex items-center gap-0.5 self-start rounded-md py-1 text-sm font-medium text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring/50"
        >
          {DESIGNER_SLOTS_TEXTS.more}
          <ChevronRight aria-hidden className="size-4" />
        </Link>
      ) : null}
    </section>
  );
}
