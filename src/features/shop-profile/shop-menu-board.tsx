// 샵 프로필 메뉴판(C-309, 12/19 회의 #932)의 그리는 부분. 묶기·순서·옵션 제목 규칙은 menu-board.ts.
// 원장님 샵 정보 미리보기(#888)도 샵 프로필 부품(shop-profile-view.tsx)째로 이 부품을 그린다.

import { ChevronDown } from 'lucide-react';
import { useId } from 'react';

import { MenuName } from '@/components/ui/menu-name';
import { ExtraOptionsList } from '@/features/slot-detail/extra-options-list';
import { formatDuration, formatWon } from '@/lib/format';

import type { ShopMenuItem } from '@/app/(customer)/(tabs)/shops/[shopId]/types';

import { menuBoardGroups, menuOptionsSummary } from './menu-board';

/**
 * 메뉴판: 서비스 종류 제목 아래에 그 종류의 메뉴 줄. 줄마다 이름·디자이너(S-110)와 정가, 그 아래 소요 시간.
 * 추가 요금 옵션(S-111)은 있는 메뉴만 "추가 요금 옵션 N개"로 접어 두고 누르면 펼친다(옵션이 많은 메뉴가 메뉴판을 길게 만들지 않게).
 * 메뉴가 하나도 없을 때의 안내는 부르는 쪽(shop-profile-view.tsx)이 그린다
 */
export function ShopMenuBoard({ menus }: { menus: readonly ShopMenuItem[] }) {
  const idPrefix = useId();
  return (
    <div className="flex flex-col gap-4">
      {menuBoardGroups(menus).map((group, index) => {
        // 화면 읽기 프로그램이 목록을 종류 이름과 같이 읽게 제목을 목록에 잇는다(aria-labelledby)
        const titleId = group.label ? `${idPrefix}-type-${index}` : undefined;
        return (
          <div key={group.serviceType ?? ''} className="flex flex-col">
            {group.label ? (
              <h3 id={titleId} className="text-sm font-semibold">
                {group.label}
              </h3>
            ) : null}
            <ul aria-labelledby={titleId} className="flex flex-col divide-y text-sm">
              {group.menus.map((menu) => (
                <MenuBoardItem key={menu.menuId} menu={menu} />
              ))}
            </ul>
          </div>
        );
      })}
    </div>
  );
}

/** 메뉴 한 줄. 소요 시간과 옵션은 값이 있을 때만 보인다 */
function MenuBoardItem({ menu }: { menu: ShopMenuItem }) {
  const duration = formatDuration(menu.durationMinutes ?? 0);
  const optionsSummary = menuOptionsSummary(menu.extraOptions);
  return (
    <li className="flex flex-col gap-0.5 py-2.5">
      <div className="flex items-baseline justify-between gap-3">
        <span data-slot="menu-board-name" className="min-w-0">
          <MenuName name={menu.name} designerName={menu.designerName} wrap />
        </span>
        <span className="shrink-0 tabular-nums">{formatWon(menu.listPrice)}</span>
      </div>
      {duration ? <p className="text-xs text-muted-foreground">{duration}</p> : null}
      {optionsSummary && menu.extraOptions ? (
        <details className="group">
          <summary className="flex w-fit cursor-pointer list-none items-center gap-1 text-xs text-muted-foreground max-md:min-h-8">
            {optionsSummary}
            <ChevronDown
              className="size-3.5 transition-transform group-open:rotate-180"
              aria-hidden
            />
          </summary>
          {/* PC는 칸이 넓어서 옵션 금액이 메뉴 정가 줄과 헷갈리지 않게 상자 폭을 줄인다(매물 상세 오른쪽 상자 정도) */}
          <ExtraOptionsList
            options={menu.extraOptions}
            showTitle={false}
            className="mt-1.5 md:max-w-sm"
          />
        </details>
      ) : null}
    </li>
  );
}
