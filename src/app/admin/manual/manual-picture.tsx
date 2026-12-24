'use client';

import { useState } from 'react';

import { pictureUrl } from './pictures';

/** 매뉴얼 사진 한 장. 새 화면을 막 머지해서 아직 사진이 없으면 안내를 보여 준다 */
export function ManualPicture({
  shot,
  alt,
  width,
  height,
}: {
  shot: string;
  alt: string;
  width: number;
  height: number;
}) {
  const [missing, setMissing] = useState(false);
  if (missing) {
    return (
      <p className="rounded-lg bg-muted p-6 text-center text-muted-foreground">
        사진을 준비하고 있어요. 조금 뒤에 다시 열어 주세요.
      </p>
    );
  }
  return (
    // 다른 곳(GitHub 릴리스)에 있는 사진이라 next/image로 줄이지 않는다
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={pictureUrl(shot)}
      alt={alt}
      width={width}
      height={height}
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setMissing(true)}
      className="h-auto w-full rounded-lg ring-1 ring-foreground/10"
    />
  );
}
