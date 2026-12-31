import { RotateCw } from 'lucide-react';

import { Button } from '@/components/ui/button';

/** 그사이 값이 바뀌어 막힌 창에서 [취소] 자리에 두는 새로고침 버튼(AIREVIEW-14, OPS-59). 아이콘만 보인다(12/31 동훈) */
export function RefreshButton({ onClick, disabled }: { onClick: () => void; disabled: boolean }) {
  return (
    <Button
      variant="outline"
      size="icon"
      aria-label="새로고침"
      onClick={onClick}
      disabled={disabled}
    >
      <RotateCw aria-hidden />
    </Button>
  );
}
