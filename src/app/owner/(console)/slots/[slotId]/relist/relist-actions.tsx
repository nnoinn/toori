'use client';

// 재등록 화면의 [예, 다시 올리기]·[아니요] (O13, S-408). 성공하면 서버 함수가 대시보드로 보낸다.
// 그사이 같은 시간에 다른 매물을 올렸거나 이미 재등록했으면 화면을 새로 읽어서, 버튼 대신 이유와 [대시보드로]를 보여준다(SLOT-29).
// 화면을 연 사이 메뉴의 정가·옵션 등이 바뀌었으면 한 번 멈춰서 알리고 지금 값을 다시 받는다. 한 번 더 누르면 그 값으로 올라간다(SLOT-20).
// 올라갔는데 답을 받지 못해 다시 눌렀으면 "이미 다시 올렸어요"가 나온다(SLOT-21)

import { useState, useTransition } from 'react';
import Link from 'next/link';
import { unstable_rethrow } from 'next/navigation';

import { Button } from '@/components/ui/button';
import { useRefresh } from '@/components/ui/use-refresh';

import { relistSlot } from '../../actions';
import { RESULT_UNKNOWN_MESSAGE } from '../../already-posted';
import { mustReadRelistAgain } from '../../relist';
import type { SeenMenu } from '../../seen-menu';

export function RelistActions({
  shopId,
  slotId,
  seen,
}: {
  shopId: string;
  slotId: string;
  /** 이 화면이 보여 주는 메뉴 값 */
  seen: SeenMenu;
}) {
  const refresh = useRefresh();
  const [message, setMessage] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  /** [예, 다시 올리기]. 성공하면 서버 함수가 대시보드로 보내므로 여기서는 실패 문구만 다룬다 */
  function relist() {
    setMessage(null);
    startTransition(async () => {
      let result;
      try {
        result = await relistSlot(shopId, slotId, seen);
      } catch (caught) {
        // 대시보드로 보내는 신호(redirect)는 Next.js가 처리하도록 다시 던진다
        unstable_rethrow(caught);
        setMessage(RESULT_UNKNOWN_MESSAGE);
        return;
      }
      if (result.ok) return;
      setMessage(result.error.message);
      // 새로 읽을 때까지 버튼이 잠긴다. 메뉴 값만 바뀐 때는 한 번 더 누르면 보이는 값으로 올라간다
      if (mustReadRelistAgain(result.error.code)) await refresh();
    });
  }

  return (
    <div className="flex flex-col items-end gap-2">
      {message ? (
        <p role="alert" className="text-sm text-destructive">
          {message}
        </p>
      ) : null}
      <div className="flex gap-2">
        <Button asChild variant="outline" size="lg">
          <Link href="/owner">아니요</Link>
        </Button>
        <Button type="button" size="lg" disabled={pending} onClick={relist}>
          {pending ? '올리는 중…' : '예, 다시 올리기'}
        </Button>
      </div>
    </div>
  );
}
