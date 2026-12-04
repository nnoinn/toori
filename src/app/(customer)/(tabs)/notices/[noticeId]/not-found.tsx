import Link from 'next/link';

import { buttonVariants } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/state';
import { CUSTOMER_HOME } from '@/server/auth/paths';

// 공지 본문에서 notFound()일 때: 없는 공지, 원장님만 대상인 공지, 공지 번호 모양이 아닌 주소(page.tsx).
// 전체 404 대신 고객 메뉴 안에서 홈으로 돌아가게 한다(샵 프로필과 같다)
export default function NoticeNotFound() {
  return (
    <main className="flex flex-1 flex-col px-4 py-6 md:mx-auto md:w-full md:max-w-2xl md:px-6 md:py-10">
      <h1 className="sr-only">공지</h1>
      <EmptyState
        title="공지를 찾을 수 없어요"
        description="지금은 볼 수 없는 공지예요."
        action={
          <Link href={CUSTOMER_HOME} className={buttonVariants({ className: 'max-md:h-10' })}>
            홈으로
          </Link>
        }
      />
    </main>
  );
}
