'use client';

import { PageError } from '@/components/ui/page-error';

// 원장님 화면에서 오류가 났을 때. 왼쪽 메뉴는 그대로 두고 내용 자리에만 보인다
export default function OwnerConsoleError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <main className="flex flex-1 flex-col px-4 py-6">
      <PageError retry={retry} links={[{ href: '/owner', label: '대시보드로' }]} />
    </main>
  );
}
