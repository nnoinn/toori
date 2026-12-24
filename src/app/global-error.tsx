'use client';

import { Button } from '@/components/ui/button';
import { ErrorState } from '@/components/ui/state';
import { SITE_NAME } from '@/lib/site';

import 'pretendard/dist/web/variable/pretendardvariable-dynamic-subset.css';
import './globals.css';

// 맨 바깥 틀(layout.tsx)이나 오류 화면(error.tsx)까지 실패했을 때만 나온다. 틀을 대신하므로 html·body와 글꼴·스타일을 직접 넣는다.
// 여기까지 왔으면 화면에 남은 것을 믿을 수 없어서, 다시 시도는 새로고침이다
export default function GlobalError() {
  return (
    <html lang="ko">
      <body className="antialiased">
        <title>{`화면을 불러오지 못했어요 | ${SITE_NAME}`}</title>
        <main className="flex min-h-dvh flex-col items-center justify-center bg-background px-4">
          <ErrorState
            className="rounded-xl bg-card py-10"
            titleAs="h1"
            title="화면을 불러오지 못했어요"
            description="잠시 후 다시 시도해 주세요."
            action={
              <Button
                type="button"
                className="max-md:h-10"
                onClick={() => window.location.reload()}
              >
                다시 시도
              </Button>
            }
          />
        </main>
      </body>
    </html>
  );
}
