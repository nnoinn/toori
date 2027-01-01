'use client';

import { useEffect, useRef } from 'react';

import { cn } from 'cn';

/**
 * 목록 위에 보여 주는 안내(디자이너·메뉴 설정). 목록이 길면 아래쪽 줄을 누를 때 안내 자리가 화면 밖이라, 막힌 이유가
 * 보이지 않는다(DESIGNER-19). 그래서 안내가 새로 나오면 그 안내가 보이는 곳으로 화면을 옮긴다. 이미 보이면 그대로 둔다.
 * text가 null이면 아무것도 그리지 않는다
 */
export function ListNotice({ tone, text }: { tone: 'error' | 'done'; text: string | null }) {
  const notice = useRef<HTMLParagraphElement>(null);
  // 이미 보여 준 안내. 다른 화면에 갔다 돌아오면 effect가 다시 돌아서(Activity), 그때 또 옮기지 않게 한다
  const shown = useRef<string | null>(null);
  useEffect(() => {
    if (text !== shown.current) {
      notice.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
    shown.current = text;
  }, [text]);

  if (text === null) return null;
  return (
    <p
      ref={notice}
      role={tone === 'error' ? 'alert' : 'status'}
      className={cn(
        'scroll-mt-20 scroll-mb-8 text-sm',
        tone === 'error' ? 'text-destructive' : 'font-medium text-primary',
      )}
    >
      {text}
    </p>
  );
}
