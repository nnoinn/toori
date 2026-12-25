import { Suspense } from 'react';

import { AccountWatchGate } from '@/components/ui/account-watch-gate';

// 원장님 쪽 화면 모두가 같이 쓰는 바깥 틀(통합 담당 현동훈). 메뉴가 있는 화면((console))과 초대 받기·가입·되살리기·샵 없는 계정의
// 모양은 각자의 틀이 정하고, 여기에는 모든 화면에 있어야 하는 것만 둔다.
// AccountWatchGate: 다른 탭에서 로그아웃하거나 계정을 바꾸면 이 탭도 새로 열어, 앞 계정의 화면에서 지금 계정에 저장하지 않게 한다(#1055)
export default function OwnerFrameLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <>
      {children}
      <Suspense fallback={null}>
        <AccountWatchGate />
      </Suspense>
    </>
  );
}
