import type { RatingState } from '@/server/ratings/rules';

import { DetailCard } from './detail-card';
import { RatingForm } from './rating-form';
import { RATING_REGION_LABEL, ratingDeadlineText, showsRatingCard } from './rating-texts';
import { RatedView } from './rating-view';

/**
 * 내 예약 상세의 별점 칸 (C-508, 연결 #23 #691). 예약 요약 바로 아래에 둬서 별점 알림을 누르면 바로 보인다.
 * 서버가 준 상태(getRatingState) 그대로 그린다.
 * - open: 별 1~5개. 누르면 바로 저장하고 마감 시각 전에는 다른 별을 눌러 고친다(이미 남긴 별은 켜 둔다)
 * - rated: 이제 고칠 수 없는 남긴 별점(7일이 지났거나 남긴 뒤 취소·무효·노쇼가 됨)
 * - closed(남기지 않고 기간 지남)·not_ended(아직 안 끝남)·none(취소·무효·노쇼 등): 칸이 없다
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
        <RatingForm reservationId={reservationId} initialScore={state.score} deadline="" />
      ) : (
        // 서버의 별이 바뀌면(다른 기기에서 고침 등) 새로 시작한다. 이 화면에서 고친 별은 다시 읽기 전까지 그대로다
        <RatingForm
          key={`${reservationId}:${state.score ?? 'none'}`}
          reservationId={reservationId}
          initialScore={state.score}
          deadline={ratingDeadlineText(state.closesAt)}
        />
      )}
    </DetailCard>
  );
}
