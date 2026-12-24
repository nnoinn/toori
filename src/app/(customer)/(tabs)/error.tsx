'use client';

import { PageError } from '@/components/ui/page-error';
import { CUSTOMER_HOME } from '@/server/auth/paths';

// 메뉴가 있는 손님 화면에서 오류가 났을 때. 메뉴는 그대로 두고 내용 자리에만 보인다
export default function CustomerTabsError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <main className="flex flex-1 flex-col px-4 py-6 md:mx-auto md:w-full md:max-w-3xl">
      <PageError retry={retry} links={[{ href: CUSTOMER_HOME, label: '홈으로' }]} />
    </main>
  );
}
