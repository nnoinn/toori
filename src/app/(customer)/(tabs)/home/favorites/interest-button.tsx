'use client';

import { useLayoutEffect, useState } from 'react';
import { Heart } from 'lucide-react';
import { cn } from 'cn';

import { Button } from '@/components/ui/button';

import { type InterestTarget, interestKey } from './slot-interest-rules';
import { useSlotInterests } from './slot-interests';

/**
 * 매물·시간대 상세의 [관심 매물](C-211). 관심 화면 [매물 보기]에 모은다. 누르면 바로 하트를 바꿔 보여주고 서버에 저장한다.
 * 카드 하트와 같은 값(slot-interests.tsx)을 써서, 여기서 누르고 목록으로 돌아가도 카드 하트가 맞다.
 * 실패하면 원래대로 돌아오고 안내를 띄운다. 로그인 안 함·원장님 모드면 로그인 화면으로, 고객 계정이 없으면 약관 동의로 보내고
 * 이 상세로 돌아온다([팔로우]와 같게). 매물에 표시하는 것이라 '관심 매물'이라고 쓴다(샵은 [팔로우], 12/19 회의 #932)
 */
export function InterestButton({
  target,
  interested,
}: {
  target: InterestTarget;
  /** 서버가 본 지금 관심 여부. 화면 틀이 내 관심 매물을 다 읽기 전까지 이 값을 보여 준다. 고객으로 로그인하지 않았으면 false */
  interested: boolean;
}) {
  const interests = useSlotInterests();
  const [error, setError] = useState<string | null>(null);
  // 상세를 떠나면 Next.js가 이 화면을 숨겨 두었다가 그대로 다시 보여준다(Activity). 지난 실패 문구는 떠날 때 지운다
  useLayoutEffect(() => () => setError(null), []);

  const keys = interests?.keys ?? null;
  const key = interestKey(target);
  const shown = keys ? keys.has(key) : interested;
  // 다 읽기 전에는 잠근다(읽어 온 값이 방금 누른 값을 덮지 않게)
  const locked = keys === null || (interests?.pending.has(key) ?? false);

  async function toggle() {
    if (!interests) return;
    setError(null);
    const message = await interests.toggle(target, !shown);
    if (message) setError(message);
  }

  return (
    <div className="flex flex-col items-end gap-1">
      <Button
        type="button"
        variant="outline"
        size="sm"
        aria-pressed={shown}
        disabled={locked}
        onClick={toggle}
        className="gap-1 max-md:h-10 max-md:px-3"
      >
        <Heart className={cn('size-4', shown && 'fill-primary text-primary')} aria-hidden />
        관심 매물
      </Button>
      {error ? (
        <p role="alert" className="max-w-56 text-right text-sm text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}
