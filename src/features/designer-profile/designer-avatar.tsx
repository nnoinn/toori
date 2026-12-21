import Image from 'next/image';
import { cn } from 'cn';
import { UserRound } from 'lucide-react';

/**
 * 디자이너 사진 동그라미(C-312). 사진이 없으면 같은 크기의 연회색 동그라미에 사람 그림을 둔다.
 * 크기는 감싸는 쪽이 className으로 정한다(예: 샵 프로필 칸 size-12, 프로필 창 size-20).
 * 이름이 옆에 같이 보이는 곳에서 쓰므로 기본 alt는 비워 둔다(화면 읽기 프로그램이 이름을 두 번 읽지 않게)
 */
export function DesignerAvatar({
  photoUrl,
  sizes,
  alt = '',
  className,
}: {
  photoUrl: string | null;
  /** next/image sizes. 예: "48px" */
  sizes: string;
  alt?: string;
  className?: string;
}) {
  return (
    <span
      className={cn(
        'relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-muted text-muted-foreground/60',
        className,
      )}
    >
      {photoUrl ? (
        <Image src={photoUrl} alt={alt} fill sizes={sizes} className="object-cover" />
      ) : (
        <UserRound className="size-1/2" aria-hidden />
      )}
    </span>
  );
}
