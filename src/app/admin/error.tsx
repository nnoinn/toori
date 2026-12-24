'use client';

import { PageError } from '@/components/ui/page-error';

// 자기 오류 화면이 없는 운영자 화면(첫 화면·광고·기록·매뉴얼·알림 보내기)에서 오류가 났을 때. 왼쪽 메뉴는 그대로 두고 내용 자리에만 보인다
export default function AdminError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <main className="flex flex-1 flex-col p-6">
      <PageError
        retry={retry}
        links={[{ href: '/admin', label: '첫 화면으로' }]}
        className="rounded-xl bg-card"
      />
    </main>
  );
}
