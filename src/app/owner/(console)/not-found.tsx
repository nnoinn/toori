import Link from 'next/link';

import { buttonVariants } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/state';

// 원장님 화면에서 notFound()일 때: 매니저·디자이너가 자기 역할로 볼 수 없는 화면의 주소를 직접 열었다(S-415, MEMBER-07·08).
// ensureOwnerPage·ensureManagerPage가 부른다. 없는 주소는 이 화면이 아니라 전체 404(src/app/not-found.tsx)가 나온다
export default function OwnerNoAccess() {
  return (
    <main className="flex flex-1 flex-col px-4 py-6">
      <EmptyState
        titleAs="h1"
        title="접근 권한이 없어요"
        description="이 화면이 필요하면 원장님께 말씀해 주세요."
        action={
          <Link href="/owner" className={buttonVariants({ className: 'max-md:h-10' })}>
            대시보드로
          </Link>
        }
      />
    </main>
  );
}
