import { Suspense } from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { OwnerSignOutButton } from '@/components/ui/owner-nav';
import { LoadingCards } from '@/components/ui/state';
import { getRequestNow } from '@/lib/request-time';
import { getCheckedAccount } from '@/server/auth';
import { OWNER_JOIN_PATH } from '@/server/auth/paths';

import { WithdrawOwner } from '../(console)/account/withdraw-owner';
import { ownerStartRedirect, START_TEXT } from './start-rules';

export const metadata: Metadata = { title: START_TEXT.title };

// 샵이 없는 원장님 쪽 계정의 화면 (S-415, #795). 스스로 나갔거나 내보내진 디자이너·매니저가 원장님 쪽에 들어오면 온다.
// [내 샵 입점 신청하기](MEMBER-13)는 가입 화면(/owner/join)으로 가고, 그 화면이 이름·번호를 채워 준다.
// [계정 탈퇴](MEMBER-15)는 내 계정과 같은 창을 쓴다. 로그인 확인은 <Suspense> 안에서 한다(기술 가이드 2장)
export default function OwnerStartPage() {
  return (
    <Suspense fallback={<LoadingCards count={1} />}>
      <OwnerStartContent />
    </Suspense>
  );
}

async function OwnerStartContent() {
  const account = await getCheckedAccount();
  const to = ownerStartRedirect(account);
  if (to) redirect(to);

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h1>{START_TEXT.title}</h1>
        </CardTitle>
        <p className="text-sm text-muted-foreground">{START_TEXT.description}</p>
      </CardHeader>
      <CardContent className="flex flex-col gap-4 text-sm">
        <Button asChild size="lg" className="w-fit">
          <Link href={OWNER_JOIN_PATH}>{START_TEXT.join}</Link>
        </Button>
        <p className="font-medium">{START_TEXT.invite}</p>
        <p className="text-muted-foreground">로그인한 계정: {account?.email}</p>
        <div className="flex flex-wrap items-start gap-2">
          <OwnerSignOutButton variant="page" />
          <WithdrawOwner
            who={{ kind: 'shopless' }}
            hasCustomerAccount={account?.customerId != null}
            serverNow={(await getRequestNow()).toISOString()}
          />
        </div>
      </CardContent>
    </Card>
  );
}
