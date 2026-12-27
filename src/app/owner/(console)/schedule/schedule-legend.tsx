// 예약 현황 색 설명 (S-402). 칸 색은 예약 상세의 상태 배지와 같다(status-style.ts). 서버에서 그리는 부품이다.

import { cn } from 'cn';

import { RESERVATION_VIEW_STYLE } from '../status-style';
import { SCHEDULE_STATE_LABELS, SCHEDULE_STATES } from './schedule';

export function ScheduleLegend() {
  return (
    <ul aria-label="칸 색" className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
      {SCHEDULE_STATES.map((state) => (
        <li key={state} className="flex items-center gap-1.5">
          <span
            aria-hidden
            className={cn(
              'size-3 rounded-sm ring-1 ring-foreground/10',
              RESERVATION_VIEW_STYLE[state],
            )}
          />
          {SCHEDULE_STATE_LABELS[state]}
        </li>
      ))}
    </ul>
  );
}
