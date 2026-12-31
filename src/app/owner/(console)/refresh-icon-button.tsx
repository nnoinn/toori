import { RotateCw } from 'lucide-react';

import { Button } from '@/components/ui/button';

/**
 * 새로고침 아이콘 버튼(12/31 nnoinn, #1209). 다른 사람이 먼저 바꿔 저장하지 못했을 때(edited-by-other.ts) 안내 가까이에 둔다.
 * 무엇을 다시 읽는지는 화면마다 달라서 onClick으로 받는다
 */
export function RefreshIconButton({
  size = 'icon-lg',
  disabled,
  onClick,
}: {
  /** 옆 버튼의 높이에 맞춘다: lg 버튼 옆이면 icon-lg, sm이면 icon-sm */
  size?: 'icon-lg' | 'icon-sm';
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <Button
      type="button"
      variant="outline"
      size={size}
      aria-label="새로고침"
      disabled={disabled}
      onClick={onClick}
    >
      <RotateCw aria-hidden />
    </Button>
  );
}
