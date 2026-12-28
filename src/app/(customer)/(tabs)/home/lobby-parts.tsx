import Link from 'next/link';
import {
  ChevronRight,
  Heart,
  type LucideIcon,
  Map as MapIcon,
  MapPin,
  Scissors,
  Sparkles,
  Store,
} from 'lucide-react';

import { buttonVariants } from '@/components/ui/button';
import { LocationSwitcher } from '@/features/map/location-switcher';
import { ListItemRow } from '@/features/map/slot-list/slot-list';
import { type ListItem, listItemKey } from '@/features/map/slot-list/types';

import { FollowSummaryText } from './favorites/follow-summary-text';
import type { FollowSummary } from './favorites/interest-sources';
import { interestTabHref } from './favorites/interest-tabs';
import { LOBBY_TILES, type LobbyTileKey, PHONE_ROW_COUNT } from './lobby-rules';

// 고객 홈(로비) 조각 (11/15 회의 6번, 11/20 정찬형 A안). 흰 카드는 모두 같은 모양(둥근 모서리·테두리)이다.
// 오른쪽 상자(지도·팔로우한 샵)는 관심 동네 상자(AreaAlert variant="side")와 같은 모양으로 맞춘다

const CARD = 'rounded-2xl border bg-card';
const BOX = `${CARD} flex flex-col gap-3 p-4 text-sm`;
const BOX_TITLE = 'text-xs font-semibold text-muted-foreground';

const TILE_ICONS: Record<LobbyTileKey, LucideIcon> = {
  map: MapIcon,
  hair: Scissors,
  nail_lash: Sparkles,
  follow: Store,
};

/** 동네 줄: 지금 동네(누르면 동네 고르기), PC는 가운데 검색 칸(C-210), 지금 예약할 수 있는 할인 매물 수 */
export function LobbyAreaBar({
  label,
  selectedCode,
  total,
  search,
}: {
  label: string;
  selectedCode: string | null;
  /** 동네 안 매물 수(시간대는 1개로). 동네를 찾지 못했으면 null */
  total: number | null;
  /** 가운데 검색 칸(PC만). 폰은 바가 좁아서 홈이 바 아래에 따로 둔다 */
  search?: React.ReactNode;
}) {
  return (
    <div
      className={`${CARD} flex items-center justify-between gap-2 py-1 pr-4 pl-3 md:rounded-full`}
    >
      <div className="flex min-w-0 shrink-0 items-center">
        <MapPin className="size-5 shrink-0 text-muted-foreground" aria-hidden />
        <LocationSwitcher label={label} selectedCode={selectedCode} />
      </div>
      {search ? (
        <div className="hidden min-w-0 flex-1 justify-center md:flex">
          <div className="w-full max-w-md">{search}</div>
        </div>
      ) : null}
      {total === null ? null : (
        <p className="shrink-0 text-sm text-muted-foreground">
          <span className="max-md:hidden">지금 예약할 수 있는 </span>할인{' '}
          <b className="text-foreground">{total}개</b>
        </p>
      )}
    </div>
  );
}

/**
 * 바로가기 칸 3개(한 줄, C-213). 폰과 PC는 칸도 모양도 달라서 따로 그리고, 화면 크기에 맞는 쪽만 보인다.
 * - 폰: 흰 아이콘 칸 아래 이름(앱 아이콘처럼). 흰 칸은 폭을 셋으로 똑같이 나눠서, 칸 사이 간격까지 합치면
 *   아래 광고 칸·동네 줄과 양 끝이 맞는다(12/23 정찬형). 누르는 곳은 아이콘과 이름을 합친 칸 전체라 40px보다 크다
 * - PC: 흰 칸에 아이콘과 이름
 */
export function LobbyTiles() {
  return (
    <nav aria-label="바로가기">
      <ul className="grid grid-cols-3 gap-3 md:hidden">
        {LOBBY_TILES.phone.map(({ key, label, href }) => {
          const Icon = TILE_ICONS[key];
          return (
            <li key={key}>
              <Link
                href={href}
                className="flex flex-col items-center gap-1.5 text-center text-xs font-medium"
              >
                <span className="flex h-14 w-full items-center justify-center rounded-2xl border bg-card">
                  <Icon className="size-7 text-foreground/70" aria-hidden />
                </span>
                {label}
              </Link>
            </li>
          );
        })}
      </ul>
      <ul className="hidden grid-cols-3 gap-2.5 md:grid">
        {LOBBY_TILES.pc.map(({ key, label, href }) => {
          const Icon = TILE_ICONS[key];
          return (
            <li key={key}>
              <Link
                href={href}
                className="flex h-full flex-col items-start gap-3 rounded-2xl border bg-card p-4 text-sm font-semibold transition-colors hover:bg-muted/60"
              >
                <Icon className="size-5 text-foreground/70" aria-hidden />
                {label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/**
 * 매물 칸(곧 시작하는 매물·많이 할인하는 매물). 한 줄은 매물 목록과 같은 모양이고, 아래 [더 보기]는 그 정렬의 매물 목록이다.
 * 폰은 PHONE_ROW_COUNT줄까지만 보인다
 */
export function LobbySection({
  id,
  title,
  note,
  moreHref,
  items,
  serverNow,
}: {
  id: string;
  title: string;
  /** 제목 오른쪽 작은 글. 예: 시작이 가까운 순 */
  note: string;
  moreHref: string;
  items: readonly ListItem[];
  serverNow: string;
}) {
  return (
    <section aria-labelledby={`${id}-title`} className={`${CARD} overflow-hidden`}>
      <div className="flex items-baseline justify-between gap-3 px-4 pt-4 pb-1">
        <h2 id={`${id}-title`} className="font-bold">
          {title}
        </h2>
        <span className="text-xs text-muted-foreground">{note}</span>
      </div>
      <ul className="[&>li]:border-b">
        {items.map((item, index) => (
          <li
            key={listItemKey(item)}
            className={index >= PHONE_ROW_COUNT ? 'max-md:hidden' : undefined}
          >
            <ListItemRow item={item} serverNow={serverNow} />
          </li>
        ))}
      </ul>
      <Link
        href={moreHref}
        className="flex h-11 items-center justify-center gap-0.5 text-sm text-muted-foreground transition-colors hover:bg-muted/60"
      >
        더 보기
        <ChevronRight className="size-4" aria-hidden />
      </Link>
    </section>
  );
}

/** 오른쪽 지도 상자(PC). 지도 그림 대신 아이콘과 버튼만 둔다(진짜 작은 지도는 화면이 무거워져서, 11/20 정찬형) */
export function LobbyMapBox() {
  return (
    <div className={BOX}>
      <p className={BOX_TITLE}>지도</p>
      <p className="flex items-center gap-2 font-medium">
        <MapIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        가까운 샵과 매물을 지도에서 찾아요
      </p>
      <Link
        href="/home/map"
        className={buttonVariants({ variant: 'outline', className: 'w-full' })}
      >
        지도에서 가까운 샵 보기
      </Link>
    </div>
  );
}

/** 오른쪽 팔로우한 샵 상자(PC, C-211). summary가 null이면 로그인하지 않았다(누르면 로그인 뒤 팔로우한 샵 화면으로 간다) */
export function LobbyFavoritesBox({ summary }: { summary: FollowSummary | null }) {
  return (
    <div className={BOX}>
      <p className={BOX_TITLE}>팔로우한 샵</p>
      <p className="flex items-center gap-2 font-medium">
        <Heart className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        {summary ? (
          <FollowSummaryText summary={summary} />
        ) : (
          '로그인하면 팔로우한 샵의 매물을 모아 볼 수 있어요'
        )}
      </p>
      <Link
        href={interestTabHref('shops')}
        className={buttonVariants({ variant: 'outline', className: 'w-full' })}
      >
        팔로우한 샵 매물 보기
      </Link>
    </div>
  );
}

/** 흰 카드 틀(빈 화면·동네를 찾지 못함 안내를 감싼다) */
export function LobbyCard({ children }: { children: React.ReactNode }) {
  return <div className={CARD}>{children}</div>;
}
