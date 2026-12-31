import { cn } from '@/lib/utils';

/**
 * 운영자 표를 감싸는 상자(OPS-61, #1034). 표가 화면보다 넓으면 이 상자 안에서만 옆으로 움직인다.
 * `relative`가 꼭 있어야 한다. 없으면 표 안의 보이지 않는 글자(sr-only, 자리가 absolute다)가 상자를 빠져나가 화면 전체가 옆으로 밀린다.
 * 표가 흰 칸(Card) 안에 있으면 plain을 준다. 그러면 바탕과 테두리를 그리지 않는다.
 * 쓰는 법: <TableBox><table className="w-full min-w-[56rem] text-sm">…</table></TableBox>
 */
export function TableBox({
  plain = false,
  className,
  children,
}: {
  plain?: boolean;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div
      className={cn(
        'relative overflow-x-auto',
        !plain && 'rounded-xl bg-card ring-1 ring-foreground/10',
        className,
      )}
    >
      {children}
    </div>
  );
}

/**
 * 샵·서비스 이름처럼 사람이 길게 적을 수 있는 이름이 든 칸. 띄어쓰기 없는 긴 이름도 줄을 바꿔서 칸이 이름만큼 넓어지지 않는다.
 * 어느 샵인지 알아야 하므로 …으로 자르지 않는다. 가장 좁은 너비를 함께 정해야 짧은 이름이 한 글자씩 꺾이지 않는다
 */
export const NAME_CELL = 'min-w-30 wrap-anywhere';
/** 사람 이름·닉네임이 든 칸 */
export const PERSON_CELL = 'min-w-24 wrap-anywhere';
