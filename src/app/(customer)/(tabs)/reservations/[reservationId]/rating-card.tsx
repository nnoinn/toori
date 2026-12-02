import type { RatingState } from '@/server/ratings/rules';

import { DetailCard } from './detail-card';
import { RatingForm } from './rating-form';
import { RATING_REGION_LABEL, ratingDeadlineText, showsRatingCard } from './rating-texts';
import { RatedView } from './rating-view';

/**
 * 내 예약 상세의 별점 칸 (C-508, 연결 #23 #691). 예약 요약 바로 아래에 둬서 별점 알림을 누르면 바로 보인다.
 * 서버가 준 상태(getRatingState) 그대로 그린다.
 * - open: 별 1~5개 고르기와 [남기기], 마감 시각
 * - rated: 남긴 별점
 * - closed(기간 지남)·not_ended(아직 안 끝남)·none(취소·무효·노쇼 등): 칸이 없다
 */
export function RatingCard({
  reservationId,
  state,
}: {
  reservationId: string;
  state: RatingState;
}) {
  if (!showsRatingCard(state)) return null;
  return (
    <DetailCard aria-label={RATING_REGION_LABEL}>
      {state.status === 'rated' ? (
        <RatedView score={state.score} />
      ) : (
        <RatingForm
          key={reservationId}
          reservationId={reservationId}
          deadline={ratingDeadlineText(new Date(state.closesAt.getTime() - 24 * 60 * 60 * 1000))}
        />
      )}
    </DetailCard>
  );
}
