import { BackButton } from '@/components/ui/back-button';
import { CUSTOMER_HOME } from '@/server/auth/paths';

/**
 * 공지 본문 화면 틀(#683). 쿠폰함처럼 제목 줄 "공지"(폰은 왼쪽에 뒤로 가기, 주소로 바로 들어왔으면 홈으로)와
 * 가운데 폭의 흰 카드. 본문(page.tsx)과 찾을 수 없는 공지(not-found.tsx)가 같이 쓴다
 */
export function NoticeFrame({ children }: { children: React.ReactNode }) {
  return (
    <main className="flex flex-1 flex-col gap-4 px-4 py-3 md:mx-auto md:w-full md:max-w-2xl md:py-10">
      <div className="flex items-center gap-1 max-md:-ml-2">
        <BackButton fallbackHref={CUSTOMER_HOME} className="md:hidden" />
        <h1 className="text-2xl font-bold max-md:text-xl">공지</h1>
      </div>
      <div className="rounded-2xl border bg-card p-5 md:p-8">{children}</div>
    </main>
  );
}
