import { Suspense } from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { isUuid } from '@/lib/uuid';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Price } from '@/components/ui/price';
import { SlotBadges } from '@/components/ui/slot-badge';
import { EmptyState, LoadingCards } from '@/components/ui/state';
import { getDb } from '@/db';
import { formatDuration } from '@/lib/format';
import { getRequestNow } from '@/lib/request-time';
import { formatEndTime, formatKst } from '@/lib/time';
import { ensureMemberPage } from '@/server/auth';
import { PUBLISH_PAUSED_MESSAGE, readPublishPause } from '@/server/shops';
import { calcSalePrice, serviceTypeLabel } from '@/server/policy';
import { readShopReviewStatus } from '@/server/shops/review-store';

import { OwnerPage } from '../../../owner-page';
import { optionsSummaryText } from '../../../settings/menu/menu-options';
import { validateSlotDraft } from '../../slot-draft-store';
import { publishPauseNoticeLine } from '../../publish-pause-notice';
import { RELIST_MESSAGES, relistDraftMessage, relistProblem } from '../../relist';
import { relistInput, selectSlotForRelist } from '../../relist-store';
import { seenMenu } from '../../seen-menu';
import { RelistActions } from './relist-actions';

export const metadata: Metadata = { title: '매물 재등록' };

type Params = Promise<{ slotId: string }>;

// 취소 시간대 재등록 (O13, S-408·S-208). 주소: /owner/slots/[slotId]/relist
// 대시보드의 '취소' 매물 [재등록]과, 고객 취소 알림(강규민 W16, 연결 #14·#132)에서 들어온다.
// 원래 매물과 같은 조건으로 새 매물을 바로 게시한다. 누르기 전에 등록과 같은 확인을 미리 하고,
// 지금 메뉴 값으로 계산한 가격을 보여준다(저장할 때 다시 확인한다). PC 기준
export default function SlotRelistPage({ params }: { params: Params }) {
  return (
    <OwnerPage title="매물 재등록" width="narrow" backHref="/owner">
      <Suspense fallback={<LoadingCards count={1} />}>
        <RelistContent params={params} />
      </Suspense>
    </OwnerPage>
  );
}

/** 입점 승인 → 게시 멈춤 → 그 샵의 취소 매물 → 재등록할 수 있는지 → 등록 확인을 차례로 보고, 되면 새 매물 미리보기를 보여준다 */
async function RelistContent({ params }: { params: Params }) {
  const { slotId } = await params;
  // 모양이 틀린 id는 로그인 뒤 돌아올 주소에 넣지 않고 대시보드로 돌아오게 한다
  const validId = isUuid(slotId);
  // 로그인하지 않았으면 로그인 화면, 원장님 가입 전이면 /owner/join 으로 보낸다
  const auth = await ensureMemberPage(validId ? `/owner/slots/${slotId}/relist` : '/owner');
  const db = getDb();

  const review = await readShopReviewStatus(db, auth.shopId);
  if (review && review.status !== 'approved') {
    return <CannotRelist message="입점 승인 후에 재등록할 수 있어요" />;
  }
  // 운영자가 새 매물 게시를 멈춘 샵(#373 ④, #472). 매물 등록도 막혀서 [매물 등록하기]는 두지 않는다
  // 그 아래에 운영자가 목록에서 고른 사유 한 줄(#499 ②)
  const pause = await readPublishPause(auth.shopId, db);
  if (pause) {
    return <CannotRelist message={PUBLISH_PAUSED_MESSAGE} notice={publishPauseNoticeLine(pause)} />;
  }

  const now = await getRequestNow();
  const slot = await selectSlotForRelist(db, auth, slotId);
  if (!slot) return <CannotRelist message={RELIST_MESSAGES.SLOT_NOT_FOUND} />;
  const problem = relistProblem(slot, now);
  if (problem) return <CannotRelist message={RELIST_MESSAGES[problem]} />;

  // 메뉴·영업시간·시간 겹침을 미리 확인해서 누르기 전에 알려 준다
  const draft = await validateSlotDraft(db, auth, relistInput(slot), now);
  if (!draft.ok) {
    return (
      <CannotRelist message={relistDraftMessage(draft.error.code, draft.error.message)} newSlot />
    );
  }
  const { menu, start, end } = draft.data;
  const salePrice = calcSalePrice(menu.listPrice, slot.discountRate);

  return (
    <Card>
      <CardHeader>
        <CardTitle>예약이 취소됐어요. 같은 매물을 다시 올릴까요?</CardTitle>
        <p className="text-sm text-muted-foreground">
          취소된 매물과 같은 조건으로 새 매물을 바로 게시해요. 취소된 매물은 기록으로 남아요.
        </p>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <dl className="grid grid-cols-[6rem_minmax(0,1fr)] items-center gap-y-3 text-sm">
          <dt className="text-muted-foreground">시간</dt>
          <dd className="font-medium">
            {formatKst(start)} ~ {formatEndTime(start, end)}
          </dd>
          <dt className="text-muted-foreground">서비스</dt>
          <dd>
            {serviceTypeLabel(menu.serviceType)} · {formatDuration(menu.durationMinutes)} ·{' '}
            {menu.name}
            {menu.designerName ? ` · ${menu.designerName}` : null}
          </dd>
          <dt className="text-muted-foreground">가격</dt>
          <dd>
            <Price
              listPrice={menu.listPrice}
              salePrice={salePrice}
              discountRate={slot.discountRate}
              size="sm"
            />
          </dd>
          {menu.extraOptions.length > 0 ? (
            <>
              <dt className="text-muted-foreground">옵션</dt>
              <dd>{optionsSummaryText(menu.extraOptions)}</dd>
            </>
          ) : null}
          {slot.newCustomerOnly ? (
            <>
              <dt className="text-muted-foreground">조건</dt>
              <dd>
                <SlotBadges kinds={['newCustomerOnly']} />
              </dd>
            </>
          ) : null}
        </dl>
        {menu.listPrice !== slot.listPrice ? (
          <p className="rounded-lg bg-muted p-3 text-sm">
            메뉴 정가가 바뀌어서 지금 정가로 계산했어요. 할인율은 취소된 매물과 같아요.
          </p>
        ) : null}
        <RelistActions shopId={auth.shopId} slotId={slot.id} seen={seenMenu(menu)} />
      </CardContent>
    </Card>
  );
}

/**
 * 재등록할 수 없을 때. 메뉴·시간 문제면 매물 등록으로 새로 올릴 수 있게 버튼을 같이 둔다.
 * notice는 이유 아래 작은 글씨 한 줄(게시 멈춤이면 운영자가 고른 사유, #499 ②)
 */
function CannotRelist({
  message,
  newSlot = false,
  notice = null,
}: {
  message: string;
  newSlot?: boolean;
  notice?: string | null;
}) {
  return (
    <Card>
      <EmptyState
        title="재등록할 수 없어요"
        description={message}
        action={
          <div className="flex flex-col items-center gap-3">
            {notice ? <p className="text-xs text-muted-foreground">{notice}</p> : null}
            <div className="flex gap-2">
              <Button asChild variant="outline">
                <Link href="/owner">대시보드로</Link>
              </Button>
              {newSlot ? (
                <Button asChild>
                  <Link href="/owner/slots/new">매물 등록하기</Link>
                </Button>
              ) : null}
            </div>
          </div>
        }
      />
    </Card>
  );
}
