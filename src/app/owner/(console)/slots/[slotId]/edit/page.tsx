import { Suspense } from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { isUuid } from '@/lib/uuid';

import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState, ErrorState, LoadingCards } from '@/components/ui/state';
import { getDb } from '@/db';
import { SLOT_STATUS_LABELS } from '@/features/slot-status/slot-status';
import { getRequestNow } from '@/lib/request-time';
import { ensureMemberPage } from '@/server/auth';
import { readShopReviewStatus } from '@/server/shops/review-store';

import { OwnerPage } from '../../../owner-page';
import { NO_MENUS } from '../../no-menus';
import { SlotForm } from '../../slot-form';
import { validateSlotDraft } from '../../slot-draft-store';
import { selectSlotFormData } from '../../slot-form-data';
import {
  editStartWindow,
  openedValues,
  SLOT_EDIT_MESSAGES,
  slotEditProblem,
} from '../../slot-edit';
import { selectSlotForEdit } from '../../slot-edit-store';

export const metadata: Metadata = { title: '매물 수정' };

type Params = Promise<{ slotId: string }>;

// 매물 수정 (O10, S-206). 주소: /owner/slots/[slotId]/edit
// 등록 3탭 화면을 지금 값으로 채워서 연다. 판매 전이고 결제 중이 아닌 매물만 고칠 수 있다. PC 기준
export default function SlotEditPage({ params }: { params: Params }) {
  return (
    <OwnerPage title="매물 수정" width="wide" backHref="/owner">
      <Suspense fallback={<LoadingCards count={2} />}>
        <SlotEditContent params={params} />
      </Suspense>
    </OwnerPage>
  );
}

/** 입점 승인 → 그 샵 매물 → 지금 고칠 수 있는지 차례로 보고, 되면 등록 3탭 화면을 지금 값으로 채워 연다 */
async function SlotEditContent({ params }: { params: Params }) {
  const { slotId } = await params;
  // 모양이 틀린 id는 로그인 뒤 돌아올 주소에 넣지 않고 대시보드로 돌아오게 한다
  const validId = isUuid(slotId);
  // 로그인하지 않았으면 로그인 화면, 원장님 가입 전이면 /owner/join 으로 보낸다
  const auth = await ensureMemberPage(validId ? `/owner/slots/${slotId}/edit` : '/owner');
  const db = getDb();

  const review = await readShopReviewStatus(db, auth.shopId);
  if (review && review.status !== 'approved') {
    return <CannotEdit message="입점 승인 후에 매물을 고칠 수 있어요" />;
  }

  const now = await getRequestNow();
  const slot = validId ? await selectSlotForEdit(db, auth, slotId) : null;
  if (!slot) return <CannotEdit message={SLOT_EDIT_MESSAGES.SLOT_NOT_FOUND} />;
  const problem = slotEditProblem(slot, now);
  if (problem) {
    return (
      <CannotEdit
        message={SLOT_EDIT_MESSAGES[problem]}
        description={`판매 전(${SLOT_STATUS_LABELS.scheduled}·${SLOT_STATUS_LABELS.published})이고 고객이 결제 중이 아닌 매물만 고칠 수 있어요`}
      />
    );
  }

  // 등록 화면과 같은 값. 고치는 매물 자신은 겹치는 시간으로 보지 않는다
  const data = await selectSlotFormData(db, auth, now, { excludeSlotId: slot.id });
  if (!data) return <ErrorState description="샵을 찾을 수 없어요" />;
  if (data.menus.length === 0) {
    const { title, description } = NO_MENUS[auth.role];
    return <CannotEdit message={title} description={description} />;
  }

  // 게시중이면 48시간 안, 게시예정이면 14일 안의 시각만 보여준다(S-205)
  const startWindow = editStartWindow(slot, now);
  // 매물 메뉴를 숨겼거나 업종을 바꿨으면 메뉴부터 다시 고른다
  const menuId = data.menus.some((menu) => menu.id === slot.menuId) ? slot.menuId : null;
  // 열 때 지금 메뉴·시각을 서버가 한 번 확인한다(#23 B2). 문제없으면 ③ 할인율부터 열어서 할인율만 고치기가 빨라지고,
  // 걸리면(예: 영업시간을 바꿔 그 시각이 밖) 그 단계에서 이유와 함께 연다
  const check = menuId
    ? await validateSlotDraft(db, auth, { menuId, startAt: slot.startAt.toISOString() }, now, {
        excludeSlotId: slot.id,
        window: startWindow,
      })
    : null;

  return (
    <SlotForm
      shopId={auth.shopId}
      nowIso={now.toISOString()}
      {...data}
      edit={{
        slotId: slot.id,
        menuId,
        startAt: slot.startAt.toISOString(),
        discountRate: slot.discountRate,
        newCustomerOnly: slot.newCustomerOnly,
        opened: openedValues(slot),
        startWindow,
        openStep: check?.ok ? 3 : menuId ? 2 : 1,
        problem: !menuId ? MENU_GONE_MESSAGE : check && !check.ok ? check.error.message : null,
      }}
    />
  );
}

/** 매물의 메뉴를 지금 고를 수 없을 때(숨김·업종 변경) 수정 화면 ①에 보여줄 문구 */
const MENU_GONE_MESSAGE =
  '이 매물의 메뉴는 숨겼거나 지금 업종에 없는 메뉴예요. 메뉴부터 다시 골라 주세요';

/** 고칠 수 없을 때 이유와 [대시보드로] */
function CannotEdit({ message, description }: { message: string; description?: string }) {
  return (
    <Card>
      <EmptyState
        title={message}
        description={description}
        action={
          <Button asChild variant="outline">
            <Link href="/owner">대시보드로</Link>
          </Button>
        }
      />
    </Card>
  );
}
