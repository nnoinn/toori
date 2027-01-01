'use client';

import { useState, useTransition } from 'react';

import { Button } from '@/components/ui/button';
import { useRefresh } from '@/components/ui/use-refresh';
import { setAdEnabled } from '@/server/ads/admin';

import { RESULT_UNKNOWN_MESSAGE } from '../result-unknown';

// [켜기]·[끄기] (A-110 ②). 광고는 지우지 않고 끈다. 누르면 바로 바꾸고 목록을 새로 읽는다(처리 기록이 남는다)
export function ToggleAdAction({
  adId,
  enabled,
  title,
}: {
  adId: string;
  enabled: boolean;
  title: string;
}) {
  const refresh = useRefresh();
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function toggle() {
    setError(null);
    startTransition(async () => {
      try {
        const result = await setAdEnabled({ adId, enabled: !enabled });
        if (!result.ok) {
          setError(result.error.message);
          return;
        }
        await refresh();
      } catch {
        setError(RESULT_UNKNOWN_MESSAGE);
      }
    });
  }

  return (
    <span className="inline-flex flex-col items-end gap-1">
      <Button
        variant="outline"
        size="sm"
        disabled={pending}
        aria-label={`${title} ${enabled ? '끄기' : '켜기'}`}
        onClick={toggle}
      >
        {enabled ? '끄기' : '켜기'}
      </Button>
      {error ? (
        <span role="alert" className="text-xs text-destructive">
          {error}
        </span>
      ) : null}
    </span>
  );
}
