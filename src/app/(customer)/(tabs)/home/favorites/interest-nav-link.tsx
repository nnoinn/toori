import Link from 'next/link';
import { cn } from 'cn';
import { Heart } from 'lucide-react';

import { INTEREST_PATH } from './interest-tabs';

/**
 * 위 메뉴의 하트(관심, C-211). 누르면 관심 화면(INTEREST_PATH)으로 가고, 이름은 그 화면 제목과 같은 '관심'이다.
 * 12/19 회의(C-213, #932)에서 홈 바로가기의 [관심]을 여기로 옮겼다. PC는 위쪽 메뉴의 알림 종 왼쪽,
 * 폰은 위쪽 메뉴가 없어서 홈 화면 위 오른쪽 알림 종 왼쪽에 둔다. 모양은 알림 종과 같은 크기의 아이콘 버튼이다.
 * 로그인하지 않았으면 관심 화면이 로그인으로 보냈다가 돌아온다(ensureCustomerPage)
 */
export function InterestNavLink({ className }: { className?: string }) {
  return (
    <Link
      href={INTEREST_PATH}
      aria-label="관심"
      className={cn(
        'inline-flex size-10 shrink-0 items-center justify-center rounded-lg text-foreground hover:bg-muted',
        className,
      )}
    >
      <Heart className="size-5" aria-hidden />
    </Link>
  );
}
