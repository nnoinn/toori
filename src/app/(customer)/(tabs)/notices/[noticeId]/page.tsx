import { cache, Suspense } from 'react';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { BackButton } from '@/components/ui/back-button';
import { NoticeArticle } from '@/components/ui/notice-article';
import { Skeleton } from '@/components/ui/skeleton';
import { CUSTOMER_HOME } from '@/server/auth/paths';
import { getNotice } from '@/server/notices';

type Params = Promise<{ noticeId: string }>;

// 공지 본문 (A-107, 연결 24, #683). 주소: /notices/[noticeId](noticeHref). 알림함의 공지 알림과 화면 위 공지 띠가 연다.
// 로그인하지 않아도 볼 수 있다. 고객이 대상인 공지(전체·고객만)만 보이고, 띠 기간이 끝난 공지도 열린다.
// 없는 공지와 원장님만 대상인 공지는 not-found.tsx. 폰은 왼쪽 위 뒤로 가기, PC는 가운데 폭에 흰 카드.
// 이 화면에서는 같은 공지의 띠를 숨긴다(공통 UI NoticeBanner)
export default function NoticePage({ params }: { params: Params }) {
  return (
    <main className="flex flex-1 flex-col gap-1 px-4 py-3 md:mx-auto md:w-full md:max-w-2xl md:gap-0 md:px-6 md:py-10">
      <div className="max-md:-ml-2 md:hidden">
        <BackButton fallbackHref={CUSTOMER_HOME} />
      </div>
      <div className="rounded-2xl border bg-card p-5 md:p-8">
        <Suspense fallback={<NoticeSkeleton />}>
          <NoticeContent params={params} />
        </Suspense>
      </div>
    </main>
  );
}

/** 공지 조회. 화면과 탭 제목(generateMetadata)이 같이 써서 한 요청에 한 번만 조회한다. 볼 수 없으면 null */
const loadNotice = cache((noticeId: string) => getNotice(noticeId, 'customer'));

/** 탭 제목: "12월 점검 안내 | 투리" */
export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const notice = await loadNotice((await params).noticeId);
  return { title: notice ? notice.title : '공지를 찾을 수 없어요' };
}

async function NoticeContent({ params }: { params: Params }) {
  const notice = await loadNotice((await params).noticeId);
  if (!notice) notFound();
  return <NoticeArticle notice={notice} />;
}

/** NoticeArticle과 같은 자리: 공지 표시, 제목, 쓴 시각, 본문 */
function NoticeSkeleton() {
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1.5">
        <Skeleton className="h-4 w-8" />
        <Skeleton className="h-7 w-2/3" />
        <Skeleton className="h-4 w-32" />
      </div>
      <Skeleton className="h-24 w-full" />
    </div>
  );
}
