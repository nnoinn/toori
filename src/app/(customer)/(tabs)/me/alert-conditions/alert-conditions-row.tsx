import Link from 'next/link';
import { ChevronRight } from 'lucide-react';

import { ALERT_CONDITIONS_PATH, alertConditionsRowNote } from './alert-condition-rules';

/**
 * 내 정보 > 알림의 '조건 알림' 줄(C-604, #750 Q1). 누르면 조건 알림 설정으로 간다.
 * count는 만든 조건 수이고, 불러오지 못했으면 null이라 개수 없이 보여 준다
 */
export function AlertConditionsRow({ count }: { count: number | null }) {
  return (
    <Link
      href={ALERT_CONDITIONS_PATH}
      className="-mx-2 flex min-h-10 items-center justify-between gap-3 rounded-lg px-2 py-1 transition-colors hover:bg-muted/60"
    >
      <span className="flex flex-col gap-1">
        <span className="text-sm font-medium">조건 알림</span>
        <span className="text-xs text-muted-foreground">{alertConditionsRowNote(count)}</span>
      </span>
      <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
    </Link>
  );
}
