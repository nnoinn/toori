'use client';

import Image, { type ImageProps } from 'next/image';
import { useState } from 'react';
import { cn } from 'cn';
import { ImageIcon } from 'lucide-react';

/**
 * 감싸는 칸을 채우는 사진 한 장(fill). 파일이 안 열리면 깨진 그림 대신 사진이 없을 때와 같은 사진 아이콘을 둔다
 * (#1012 19번, #1056). 원장님이 사진을 바꾸거나 지우면 예전 파일이 지워져서, 화면을 열어 두었거나 뒤로 가기로 돌아온 손님에게
 * 깨진 그림이 보였다. 화면이 살아나기 전에 실패한 사진도 next/image가 onError를 다시 불러 준다.
 * 사진 한 장 자리에는 PhotoFrame을 쓰고(그 안에서 이 부품을 쓴다), 칸을 직접 만드는 곳(폰 사진 줄, 크게 보기, 광고)만 바로 쓴다.
 * blankClassName: 사진 아이콘 칸의 색(크게 보기처럼 어두운 바탕이면 바꾼다)
 */
export function PhotoImage({
  src,
  alt,
  blankClassName,
  ...props
}: Omit<ImageProps, 'src' | 'fill' | 'onError'> & { src: string; blankClassName?: string }) {
  // 안 열린 사진 주소. 사진이 바뀌면(주소가 다르면) 다시 보여 준다
  const [brokenSrc, setBrokenSrc] = useState<string | null>(null);
  if (brokenSrc === src) {
    return (
      <div
        className={cn(
          'absolute inset-0 flex items-center justify-center bg-muted text-muted-foreground/50',
          blankClassName,
        )}
      >
        <ImageIcon className="size-6" aria-hidden />
      </div>
    );
  }
  return <Image {...props} src={src} alt={alt} fill onError={() => setBrokenSrc(src)} />;
}
