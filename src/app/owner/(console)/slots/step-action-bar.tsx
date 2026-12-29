// 매물 등록의 [이전]·[다음]·[등록하기] 줄. 서비스·시간 카드가 길어도 끝까지 내리지 않고 누르게 화면 아래에 늘 붙어 있고,
// 카드 끝까지 내리면 제자리에 놓인다(12/21 회의). 한 시술 매물(slot-form.tsx)과 시간대 매물(window/window-form.tsx)이 같이 쓴다.

import Link from 'next/link';
import { cn } from 'cn';

import { Button } from '@/components/ui/button';

import { ignoreSecondPress } from '../../second-press';
import { ALREADY_POSTED } from './already-posted';

/**
 * 버튼 줄이 붙어 있는 동안 키보드로 옮긴 칸이 그 줄 뒤에 가리지 않게 하는 여백. 버튼 줄을 담는 칸에 준다
 */
export const STEP_ACTION_BAR_SCROLL = '[&_:is(a,button,input)]:scroll-mb-28';

export function StepActionBar({
  message,
  messageAction,
  children,
}: {
  /** 안내. 버튼을 누른 자리에서 바로 보이게 버튼 위에 둔다. 이미 올라간 매물(ALREADY_POSTED)이면 [대시보드로]를 같이 둔다 */
  message: string | null;
  /** 오류 안내 옆에 둘 버튼(예: [새로 보기]) */
  messageAction?: React.ReactNode;
  children: React.ReactNode;
}) {
  // 이미 올라간 매물은 실패가 아니라서 빨간 글씨로 보이지 않게 한다(SLOT-21)
  const posted = message === ALREADY_POSTED.message;
  return (
    <div
      // -mx-1: 카드 테두리(칸 밖 1px)가 버튼 줄 옆으로 비치지 않게 조금 넓게 덮는다
      className="sticky bottom-0 z-10 -mx-1 flex flex-col gap-2 border-t bg-background px-1 py-3"
    >
      {message ? (
        <div className="flex flex-wrap items-center gap-2">
          <p role="alert" className={cn('text-sm', posted ? 'font-medium' : 'text-destructive')}>
            {message}
          </p>
          {posted ? (
            <Button asChild variant="outline" size="sm">
              <Link href="/owner">대시보드로</Link>
            </Button>
          ) : (
            messageAction
          )}
        </div>
      ) : null}
      {/* 단계가 바뀌면 [다음] 자리에 새 버튼([등록하기] 등)이 나온다. 빠르게 두 번 누른 두 번째가 그 버튼을 누르지 않게 한다(SLOT-25) */}
      <div className="flex justify-end gap-2" onClickCapture={ignoreSecondPress}>
        {children}
      </div>
    </div>
  );
}
