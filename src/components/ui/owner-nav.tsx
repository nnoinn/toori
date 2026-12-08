'use client';

import {
  CalendarDays,
  ChartColumn,
  LayoutDashboard,
  LogOut,
  MessageCircleQuestion,
  SquarePlus,
  Store,
  UserRound,
  Wallet,
} from 'lucide-react';
import { cn } from 'cn';

import { Button } from '@/components/ui/button';
import { SideNav } from '@/components/ui/side-nav';
import { useSignOut } from '@/components/ui/use-sign-out';

type OwnerNavProps = {
  /** 입점 승인 전이면 false. '매물 등록'을 잠근다(S-102). 서버에서도 따로 막아야 한다 */
  canCreateSlot?: boolean;
};

// 원장님 메뉴(대시보드 / 예약 현황 / 매물 등록 / 매장 설정 / 내 계정 / 정산 / 통계). 주소는 정민석이 화면을 만들면서 바꿀 수 있다(바꾸면 여기만 고친다).
// 왼쪽 아래에 [문의하기](S-413, 12/6)와 로그아웃(O7 ①). 내 계정 화면(#307)에도 같은 로그아웃 버튼(OwnerSignOutButton)이 있다.
// '이용 안내'(S-412)는 디자인 통일(사이클 4)에서 [문의하기] 곁에 들어온다(#705)
export function OwnerNav({ canCreateSlot = true }: OwnerNavProps) {
  return (
    <SideNav
      title="원장님"
      rootHref="/owner"
      items={[
        { href: '/owner', label: '대시보드', icon: LayoutDashboard },
        // 예약 현황 캘린더(S-402). 자주 보는 화면이라 대시보드 바로 아래(11/15 정민석, #23)
        { href: '/owner/schedule', label: '예약 현황', icon: CalendarDays },
        {
          href: '/owner/slots/new',
          label: '매물 등록',
          icon: SquarePlus,
          locked: !canCreateSlot,
          lockedReason: '입점 승인 후에 등록할 수 있어요',
        },
        { href: '/owner/settings', label: '매장 설정', icon: Store },
        // 로그인 계정, 이 기기 알림(O12), 고객센터, 로그아웃(#307)
        { href: '/owner/account', label: '내 계정', icon: UserRound },
        // 정산 내역(O15, S-502). 정산서(S-501)도 같은 화면에 더한다
        { href: '/owner/settlements', label: '정산', icon: Wallet },
        // 월별 통계(S-504): 달력으로 날마다 거래와 살린 시간. 대시보드는 가볍게 두려고 따로 뺐다(11/20 정민석)
        { href: '/owner/stats', label: '통계', icon: ChartColumn },
      ]}
      // 원장님 문의하기(S-413): 보낸 문의 목록과 [새 문의 쓰기]. 입점 승인 전에도 열린다(입점·가입 문의, #719)
      footerItems={[{ href: '/owner/inquiries', label: '문의하기', icon: MessageCircleQuestion }]}
      footer={<OwnerSignOutButton />}
    />
  );
}

/**
 * 원장님 로그아웃. 메뉴 아래와 내 계정 화면(#307)이 같이 쓴다. 로그아웃하고 첫 화면(고객/원장님 로그인과 로그인 없이 둘러보기)을
 * 새로 연다. 고객 로그아웃과 같은 곳이다(11/12 nnoinn, 점검 9-1. 전에는 원장님 로그인 화면 /login?mode=owner였다).
 * 순서(이 기기 알림 구독 지우기 → 로그아웃 → 화면 새로 열기)는 고객 로그아웃과 같은 useSignOut이 맡는다
 */
export function OwnerSignOutButton({
  variant = 'nav',
}: {
  /** nav: 왼쪽 메뉴 아래(글자 버튼), page: 내 계정 화면(테두리 버튼) */
  variant?: 'nav' | 'page';
}) {
  const { signOutNow: logOut, pending, error } = useSignOut();

  return (
    <div className="flex flex-col gap-1">
      <Button
        type="button"
        variant={variant === 'nav' ? 'ghost' : 'outline'}
        size={variant === 'nav' ? 'default' : 'lg'}
        className={cn(
          'gap-2',
          variant === 'nav' && 'w-full justify-start px-3 text-muted-foreground',
          variant === 'page' && 'w-fit',
        )}
        disabled={pending}
        onClick={logOut}
      >
        <LogOut className="size-4" aria-hidden />
        {pending ? '로그아웃 중…' : '로그아웃'}
      </Button>
      {error ? (
        <p role="alert" className={cn('text-xs text-destructive', variant === 'nav' && 'px-3')}>
          {error}
        </p>
      ) : null}
    </div>
  );
}
