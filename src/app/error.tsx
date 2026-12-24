'use client';

import Link from 'next/link';

import { Logo } from '@/components/ui/logo';
import { PageError } from '@/components/ui/page-error';

// 자기 오류 화면이 없는 곳(원장님 가입·초대·되살리기 등)과 메뉴 틀 자체가 실패했을 때. 전체 404(not-found.tsx)와 같은 모양이다
export default function RootError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-6 bg-background px-4">
      <Link href="/">
        <Logo className="h-7" />
      </Link>
      <PageError
        className="rounded-xl bg-card py-10"
        retry={retry}
        links={[{ href: '/', label: '첫 화면으로' }]}
      />
    </main>
  );
}
