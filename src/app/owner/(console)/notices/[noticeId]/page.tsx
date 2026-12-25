import { Suspense } from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';

import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { NoticeArticle } from '@/components/ui/notice-article';
import { EmptyState, LoadingCards } from '@/components/ui/state';
import { isUuid } from '@/lib/uuid';
import { ensureMemberPage } from '@/server/auth';
import { getNotice, noticeHref } from '@/server/notices';

import { OWNER_NOTIFICATIONS_PATH } from '../../notifications/owner-notifications';
import { OwnerPage } from '../../owner-page';

export const metadata: Metadata = { title: '공지' };

type Params = Promise<{ noticeId: string }>;

// 원장님 공지 본문 (A-107, 연결 24, #683). 주소: /owner/notices/[noticeId]
// 알림함의 "[공지] 제목" 줄과 화면 위 공지 띠(제목·[자세히 보기])가 연다. 띠가 끝난 공지도 본다.
// 원장님 대상(전체·원장님만) 공지만 보이고, 없거나 고객만 공지면 "찾을 수 없어요". 공지 읽기는 강규민 getNotice, 본문은 공통 UI NoticeArticle.
// [←]는 앞 화면(띠를 누른 화면이나 알림함)으로, 주소로 바로 들어왔으면 알림함으로 간다. PC 기준
export default function OwnerNoticePage({ params }: { params: Params }) {
  return (
    <OwnerPage title="공지" width="narrow" backHref={OWNER_NOTIFICATIONS_PATH}>
      <Suspense fallback={<LoadingCards count={1} />}>
        <NoticeContent params={params} />
      </Suspense>
    </OwnerPage>
  );
}

async function NoticeContent({ params }: { params: Params }) {
  const { noticeId } = await params;
  // 로그인하지 않았으면 로그인 화면(로그인 뒤 이 공지로 돌아온다), 원장님 가입 전이면 /owner/join 으로 보낸다
  await ensureMemberPage(
    isUuid(noticeId) ? noticeHref('owner', noticeId) : OWNER_NOTIFICATIONS_PATH,
  );
  const notice = await getNotice(noticeId, 'owner');
  if (!notice) return <NotFound />;
  return (
    <Card>
      <CardContent>
        {/* 화면 제목 '공지'가 h1이라 공지 제목은 h2 */}
        <NoticeArticle notice={notice} headingLevel="h2" />
      </CardContent>
    </Card>
  );
}

function NotFound() {
  return (
    <Card>
      <EmptyState
        title="공지를 찾을 수 없어요"
        description="주소를 다시 확인하거나 알림함에서 공지를 골라 주세요"
        action={
          <Button asChild variant="outline">
            <Link href={OWNER_NOTIFICATIONS_PATH}>알림함으로</Link>
          </Button>
        }
      />
    </Card>
  );
}
