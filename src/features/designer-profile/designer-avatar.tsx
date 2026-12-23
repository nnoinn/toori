import Image from 'next/image';
import { cn } from 'cn';
import { UserRound } from 'lucide-react';

/**
 * 디자이너 사진(C-312). 손님 화면과 원장님 화면이 같이 쓴다. 사람 사진은 모두 둥근 모서리 사각형이다(12/22·12/23 nnoinn).
 * 모서리는 원장님 디자이너 고치기 창의 사진(96px에 12px)과 같은 비율(12.5%)이라 작은 사진(매물 상세 이름 옆)부터
 * 큰 사진(프로필 창)까지 같은 모양으로 보인다.
 * 사진이 없으면 같은 모양의 연회색 칸에 사람 그림을 둔다.
 * 크기는 감싸는 쪽이 className으로 정한다(예: 샵 프로필 칸·원장님 디자이너 목록 size-12, 프로필 창 size-20).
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
        'relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-[12.5%] bg-muted text-muted-foreground/60',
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
