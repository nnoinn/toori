import { cn } from 'cn';

/** "디자이너 지수"(S-110). 원장님 메뉴 화면과 같은 말로 보여 준다 */
export function designerLabel(designerName: string): string {
  return `디자이너 ${designerName}`;
}

/**
 * 메뉴 이름과 디자이너 이름 한 줄(S-110, 12/2 정찬형): "여성 커트 · 디자이너 지수". 디자이너 이름이 없으면 메뉴 이름만 보인다.
 * 매물 카드·샵 묶음 안 짧은 줄·샵 프로필 메뉴가 같이 쓴다.
 * 기본은 한 줄이라 줄이 모자랄 때만 둘 다 길이에 맞춰 말줄임(…)으로 줄인다.
 * wrap이면 줄이지 않고 다음 줄로 넘긴다(샵 프로필 메뉴처럼 이름을 다 보여 줄 곳)
 */
export function MenuName({
  name,
  designerName,
  wrap = false,
  className,
}: {
  name: string;
  /** 비어 있으면 null(이름을 적지 않은 메뉴·매물) */
  designerName?: string | null;
  wrap?: boolean;
  className?: string;
}) {
  if (wrap) {
    return (
      <span className={cn('min-w-0', className)}>
        {name}
        {designerName ? (
          <span className="font-normal text-muted-foreground">
            {' '}
            <span aria-hidden>·</span> {designerLabel(designerName)}
          </span>
        ) : null}
      </span>
    );
  }
  return (
    <span className={cn('flex min-w-0 items-baseline', className)}>
      <span className="min-w-0 truncate">{name}</span>
      {designerName ? (
        <>
          <span aria-hidden className="shrink-0 px-1 font-normal text-muted-foreground">
            ·
          </span>
          <span className="min-w-0 truncate font-normal text-muted-foreground">
            {designerLabel(designerName)}
          </span>
        </>
      ) : null}
    </span>
  );
}
