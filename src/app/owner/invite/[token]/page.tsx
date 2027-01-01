import { Suspense } from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';

import { buttonVariants } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { LoadingCards } from '@/components/ui/state';
import { formatKst } from '@/lib/time';
import { getCheckedAccount } from '@/server/auth';
import { DEFAULT_NEXT, loginPath, ownerInvitePath } from '@/server/auth/paths';
import { readShopInvite } from '@/server/members';

import { afterAcceptPath } from '../../(console)/account/profile/profile-rules';
import { InviteAccept } from '../invite-accept';
import { closedLinkView, INVITE_JOINED_TEXT, INVITE_TEXT, inviteRoleLabel } from '../invite-texts';

export const metadata: Metadata = { title: '샵 초대' };

type Params = Promise<{ token: string }>;

// 초대 받기 (S-415 '초대 받기', #795). 원장님이 설정 > 디자이너에서 만든 링크를 연 사람이 이 샵에 디자이너·매니저로 들어온다.
// 로그인하지 않았으면 proxy가 원장님 쪽 로그인으로 보내고 로그인하면 이리로 돌아온다(MEMBER-02).
// 무엇을 보여 줄지는 강규민 readShopInvite(#898)가 정한다. 로그인 확인은 <Suspense> 안에서 한다(기술 가이드 2장). PC 기준
export default function OwnerInvitePage({ params }: { params: Params }) {
  return (
    <Suspense fallback={<LoadingCards count={1} />}>
      <InviteContent params={params} />
    </Suspense>
  );
}

async function InviteContent({ params }: { params: Params }) {
  const { token } = await params;
  const invite = await readShopInvite(token);
  // 기한이 지났거나, 썼거나, 취소됐거나, 없는 링크(이유는 나누지 않는다)
  if (!invite.ok) {
    return closedLinkView(await getCheckedAccount()) === 'joined' ? (
      <InviteJoined />
    ) : (
      <InviteClosed message={invite.error.message} />
    );
  }
  const { viewer } = invite.data;
  // proxy가 먼저 보내지만, 그사이 로그인이 풀렸으면 여기서 한 번 더 보낸다
  if (viewer.state === 'login_required') redirect(loginPath('owner', ownerInvitePath(token)));

  return (
    <InviteAccept
      token={token}
      afterPath={afterAcceptPath(invite.data.designerName !== null)}
      shopName={invite.data.shopName}
      roleLabel={inviteRoleLabel(invite.data.designerName, invite.data.grantManager)}
      expiresLabel={`${formatKst(invite.data.expiresAt)}까지`}
      viewer={viewer}
    />
  );
}

/** 쓸 수 없는 링크지만 이미 샵에 들어와 있는 계정: 새 링크 대신 원장님 화면으로 보낸다(MEMBER-27) */
function InviteJoined() {
  return (
    <Card>
      <CardContent className="flex flex-col items-start gap-4">
        <h1 className="text-xl font-bold">{INVITE_TEXT.pageTitle}</h1>
        <div className="flex flex-col gap-1">
          <p className="font-medium">{INVITE_JOINED_TEXT.title}</p>
          <p className="text-sm text-muted-foreground">{INVITE_JOINED_TEXT.body}</p>
        </div>
        <Link href={DEFAULT_NEXT.owner} className={buttonVariants({ size: 'lg' })}>
          {INVITE_TEXT.toOwner}
        </Link>
      </CardContent>
    </Card>
  );
}

function InviteClosed({ message }: { message: string }) {
  return (
    <Card>
      <CardContent className="flex flex-col items-start gap-4">
        <h1 className="text-xl font-bold">{INVITE_TEXT.pageTitle}</h1>
        <p role="alert">{message}</p>
        <Link href="/" className={buttonVariants({ variant: 'outline' })}>
          {INVITE_TEXT.toHome}
        </Link>
      </CardContent>
    </Card>
  );
}
