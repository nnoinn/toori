import { cn } from 'cn';
import { Star } from 'lucide-react';

import { RATED_TITLE, RATING_PRIVACY_NOTE, RATING_SCORES, ratedScoreText } from './rating-texts';

/** 별 하나. 채운 별은 공통 색 이름 warning(노란색)이다. 색 코드는 쓰지 않는다 */
export function StarIcon({ filled, className }: { filled: boolean; className?: string }) {
  return (
    <Star
      aria-hidden
      className={cn(filled ? 'fill-warning text-warning' : 'text-muted-foreground/40', className)}
    />
  );
}

/** 남긴 별점 그림. 화면 읽기 프로그램은 "별 5개 중 4개"로 읽는다 */
export function RatingStars({ score }: { score: number }) {
  return (
    <span role="img" aria-label={ratedScoreText(score)} className="flex items-center gap-0.5">
      {RATING_SCORES.map((star) => (
        <StarIcon key={star} filled={star <= score} className="size-5" />
      ))}
    </span>
  );
}

/** 이미 남긴 별점(rated). 남긴 바로 뒤에도 같은 모양을 쓰고, 그때만 children에 "남겼어요" 안내가 온다 */
export function RatedView({ score, children }: { score: number; children?: React.ReactNode }) {
  return (
    <>
      <div className="flex items-center gap-2">
        <h3 className="font-semibold">{RATED_TITLE}</h3>
        <RatingStars score={score} />
      </div>
      {children}
      <p className="text-xs text-muted-foreground">{RATING_PRIVACY_NOTE}</p>
    </>
  );
}
