import Link from 'next/link';

import { buttonVariants } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/state';
import { CUSTOMER_HOME } from '@/server/auth/paths';

import { NoticeFrame } from './notice-frame';

// 공지 본문에서 notFound()일 때: 없는 공지, 원장님만 대상인 공지, 공지 번호 모양이 아닌 주소(getNotice가 null).
// 전체 404 대신 같은 틀(제목 줄 "공지") 안에서 홈으로 돌아가게 한다(샵 프로필과 같다)
export default function NoticeNotFound() {
  return (
    <NoticeFrame>
      <EmptyState
        title="공지를 찾을 수 없어요"
        description="지금은 볼 수 없는 공지예요."
        action={
          <Link href={CUSTOMER_HOME} className={buttonVariants({ className: 'max-md:h-10' })}>
            홈으로
          </Link>
        }
      />
    </NoticeFrame>
  );
}
