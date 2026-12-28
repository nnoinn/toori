import { Suspense } from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { cn } from 'cn';

import { LoadingList } from '@/components/ui/state';
import { getRequestNow } from '@/lib/request-time';
import { ensureCustomerPage } from '@/server/auth';

import { InterestShopsView, InterestSlotsView } from './interest-lists';
import { readInterestShops, readInterestSlots } from './interest-sources';
import {
  INTEREST_TABS,
  type InterestTab,
  interestTabHref,
  parseInterestTab,
} from './interest-tabs';

export const metadata: Metadata = { title: '관심' };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const FRAME = 'overflow-hidden bg-card md:rounded-2xl md:border';

// 관심 (#215 2장, C-209, C-211). 주소: /home/favorites(그대로). 고객 홈(/home) [관심]에서 들어온다.
// [매물 보기](기본, ?tab 없음)와 [샵 보기](?tab=shops) 두 탭이다(C-211).
// - 매물 보기: 관심 표시한 매물을 최근에 표시한 순으로. 마감된 매물은 흐리게 아래 '마감된 매물' 칸(slot-interest-store.ts)
// - 샵 보기: 팔로우한 샵마다 묶어서(11/15 회의 3번) 그 샵의 지금 예약할 수 있는 매물을 시작이 가까운 순으로 2개까지 보여 주고
//   더 있으면 [매물 N개 더 보기]로 편다. 지금 매물이 없는 팔로우한 샵은 보여주지 않는다(11/18 정찬형)
// 마감된 매물과 팔로우한 샵이 20개보다 많으면 [더 보기]로 끝까지 볼 수 있다(#1012 손-4). 읽기는 interest-sources.ts, 그리기는 interest-lists.tsx
// 관심은 고객 계정에 저장하므로 로그인이 필요하다. 로그인 뒤 이 화면으로 돌아온다
export default function FavoritesPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <main className="flex flex-1 flex-col gap-3 py-3 md:mx-auto md:w-full md:max-w-2xl md:px-6 md:py-6">
      <Suspense fallback={<LoadingList count={4} className={FRAME} />}>
        <FavoritesContent searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

async function FavoritesContent({ searchParams }: { searchParams: SearchParams }) {
  const tab = parseInterestTab((await searchParams).tab);
  // 홈의 [팔로우]로 들어온 손님은 로그인 뒤에도 [샵 보기]로 돌아온다
  const { customerId } = await ensureCustomerPage(interestTabHref(tab));
  const now = await getRequestNow();
  return (
    <>
      <h1 className="px-4 text-lg font-bold md:px-0">관심</h1>
      <InterestTabs current={tab} />
      {tab === 'slots' ? (
        <InterestSlotsView
          source={await readInterestSlots(customerId, now)}
          frameClassName={FRAME}
        />
      ) : (
        <InterestShopsView
          source={await readInterestShops(customerId, now)}
          frameClassName={FRAME}
        />
      )}
    </>
  );
}

/** [매물 보기]·[샵 보기]. 주소창 ?tab= 으로 바꾼다(뒤로 가기로 돌아올 수 있게) */
function InterestTabs({ current }: { current: InterestTab }) {
  return (
    <nav aria-label="관심 보기" className="flex gap-1 px-4 md:px-0">
      {INTEREST_TABS.map((tab) => (
        <Link
          key={tab.key}
          href={interestTabHref(tab.key)}
          aria-current={tab.key === current ? 'page' : undefined}
          className={cn(
            'flex h-9 items-center rounded-full px-4 text-sm max-md:h-10',
            tab.key === current
              ? 'bg-foreground font-semibold text-background'
              : 'text-muted-foreground hover:bg-muted',
          )}
        >
          {tab.label}
        </Link>
      ))}
    </nav>
  );
}
