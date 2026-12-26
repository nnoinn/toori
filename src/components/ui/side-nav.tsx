'use client';

import { Suspense, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { cn } from 'cn';
import { Lock, Menu, type LucideIcon } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Logo } from '@/components/ui/logo';
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from '@/components/ui/sheet';

export type SideNavItem = {
  href: string;
  label: string;
  icon: LucideIcon;
  /**
   * href 말고도 이 메뉴에 든 화면의 주소. 그 화면과 그 아래 화면에서도 선택 표시한다
   * 예: 운영자 '이의제기·신고·문의' 하나에 든 신고와 문의(#1075)
   */
  alsoFor?: readonly string[];
  /** true면 잠금 표시하고 누를 수 없다(예: 입점 승인 전 '매물 등록') */
  locked?: boolean;
  /** 잠긴 이유. 화면에 작게 보여준다 */
  lockedReason?: string;
};

type SideNavProps = {
  /** 메뉴 제목. 예: '원장님', '운영자' */
  title: string;
  items: SideNavItem[];
  /** 가장 바깥 주소. 이 주소는 정확히 같을 때만 선택 표시한다. 예: '/owner' */
  rootHref: string;
  /**
   * 메뉴 맨 아래(왼쪽 아래) footer 바로 위에 둘 메뉴. 위 메뉴와 같은 모양·선택 표시이고, 폰에서 누르면 메뉴가 닫힌다.
   * 예: 원장님 [문의하기](S-413). 없으면 비워 둔다
   */
  footerItems?: SideNavItem[];
  /** 메뉴 맨 아래(왼쪽 아래)에 둘 것. 예: 로그아웃 버튼. 없으면 비워 둔다 */
  footer?: React.ReactNode;
};

type NavLinksProps = Omit<SideNavProps, 'title' | 'footer' | 'footerItems'> & {
  onNavigate?: () => void;
};

function NavLinks({
  items,
  rootHref,
  onNavigate,
  pathname,
}: NavLinksProps & { pathname: string | null }) {
  return (
    <ul className="flex flex-col gap-1">
      {items.map(({ href, alsoFor = [], label, icon: Icon, locked, lockedReason }) => {
        const active =
          pathname !== null &&
          (href === rootHref
            ? pathname === href
            : [href, ...alsoFor].some(
                (path) => pathname === path || pathname.startsWith(`${path}/`),
              ));
        if (locked) {
          return (
            <li key={href}>
              <span
                aria-disabled="true"
                className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm text-muted-foreground"
              >
                <Icon className="size-4" aria-hidden />
                <span className="flex-1">{label}</span>
                <Lock className="size-3.5" aria-label="잠김" />
              </span>
              {lockedReason ? (
                <p className="px-3 pb-1 text-xs text-muted-foreground">{lockedReason}</p>
              ) : null}
            </li>
          );
        }
        return (
          <li key={href}>
            <Link
              href={href}
              onClick={onNavigate}
              aria-current={active ? 'page' : undefined}
              className={cn(
                'flex items-center gap-2 rounded-lg px-3 py-2 text-sm',
                active ? 'bg-muted font-semibold' : 'text-muted-foreground hover:bg-muted/60',
              )}
            >
              <Icon className="size-4" aria-hidden />
              {label}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

function ActiveNavLinks(props: NavLinksProps) {
  return <NavLinks {...props} pathname={usePathname()} />;
}

// 지금 주소(usePathname)는 주소에 값이 들어가는 화면(예: /owner/slots/[id])을 미리 만들 때 알 수 없어서,
// 읽는 부분만 <Suspense>로 감싼다(Cache Components). 그동안은 선택 표시 없는 메뉴를 보여준다.
function NavLinksWithPath(props: NavLinksProps) {
  return (
    <Suspense fallback={<NavLinks {...props} pathname={null} />}>
      <ActiveNavLinks {...props} />
    </Suspense>
  );
}

// 메뉴 머리: 로고(누르면 가장 바깥 주소로) + 메뉴 제목
function NavHeading({ title, rootHref }: Pick<SideNavProps, 'title' | 'rootHref'>) {
  return (
    <div className="flex items-center gap-2">
      <Link href={rootHref} className="flex items-center">
        <Logo className="h-5" />
      </Link>
      <span className="font-bold">{title}</span>
    </div>
  );
}

/** 원장님·운영자 화면 메뉴. PC는 왼쪽 고정 메뉴, 폰은 위쪽 막대의 메뉴 버튼으로 연다 */
export function SideNav({ title, items, rootHref, footerItems, footer }: SideNavProps) {
  const [open, setOpen] = useState(false);
  const hasBottom = Boolean(footer) || (footerItems?.length ?? 0) > 0;
  const bottom = (onNavigate?: () => void) => (
    <>
      {footerItems && footerItems.length > 0 ? (
        <NavLinksWithPath items={footerItems} rootHref={rootHref} onNavigate={onNavigate} />
      ) : null}
      {footer}
    </>
  );

  return (
    <>
      <aside className="hidden w-56 shrink-0 border-r md:block" aria-label={`${title} 메뉴`}>
        {/* 화면을 내려도 메뉴가 따라오고, footer는 화면 맨 아래(왼쪽 아래)에 붙는다 */}
        <div className="sticky top-0 flex h-dvh flex-col p-4">
          <div className="mb-4 px-3">
            <NavHeading title={title} rootHref={rootHref} />
          </div>
          <NavLinksWithPath items={items} rootHref={rootHref} />
          {hasBottom ? <div className="mt-auto flex flex-col gap-1 pt-4">{bottom()}</div> : null}
        </div>
      </aside>

      <div className="sticky top-0 z-40 flex h-14 items-center gap-2 border-b bg-background px-4 md:hidden">
        <Sheet open={open} onOpenChange={setOpen}>
          <SheetTrigger asChild>
            <Button variant="ghost" size="icon" aria-label="메뉴 열기">
              <Menu className="size-5" />
            </Button>
          </SheetTrigger>
          <SheetContent side="left" className="w-64 p-4">
            <SheetHeader className="p-0">
              <SheetTitle className="px-3">{title}</SheetTitle>
            </SheetHeader>
            <NavLinksWithPath items={items} rootHref={rootHref} onNavigate={() => setOpen(false)} />
            {hasBottom ? (
              <div className="mt-auto flex flex-col gap-1">{bottom(() => setOpen(false))}</div>
            ) : null}
          </SheetContent>
        </Sheet>
        <NavHeading title={title} rootHref={rootHref} />
      </div>
    </>
  );
}
