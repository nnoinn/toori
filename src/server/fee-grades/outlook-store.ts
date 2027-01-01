// 앞으로 올릴 매물에 적용될 수수료 등급을 보여 주려고 읽는 값 (X-210, S-506, 연결 39). 서버에서만 부른다.
// 매물 하나의 등급은 화면에서 slotFeeGrade(@/server/settlements)로 고르고, 그 등급을 previewSettlement에 넘긴다.

import 'server-only';

import type { getDb } from '@/db';
import { partnerPeriodEndsAt, PLATFORM_FEE_LAUNCH_DATE } from '@/server/policy';

import { readShopFeeGrade, type ShopFeeGrade } from './grade-store';
import { hasPartnerRecord } from './partner-store';

export type ShopFeeOutlook = Pick<ShopFeeGrade, 'grade'> & {
  /** 플랫폼 수수료를 받지 않는 기간이 끝나는 때(0시). 바로 이어지는 다음 등급을 미리 받았으면 그 등급이 끝나는 때다. 끝나지 않거나 일반이면 null */
  endsAt: Date | null;
  /**
   * 아직 파트너가 아닌 샵이 이 시각 전에 첫 매물을 게시하면 파트너가 된다(마지막 날의 다음 날 0시).
   * 이미 파트너이거나 거둔 샵, 기간이 끝난 뒤, 런칭일을 정하기 전에는 null
   */
  partnerUntil: Date | null;
};

type DbReader = Pick<ReturnType<typeof getDb>, 'select'>;

/** 지금 등급과 그 등급이 이어지는 끝, 첫 매물을 올리면 파트너가 되는 기한. 권한은 보지 않는다 */
export async function readShopFeeOutlook(
  db: DbReader,
  { shopId, now }: { shopId: string; now: Date },
  { launchDate = PLATFORM_FEE_LAUNCH_DATE }: { launchDate?: string | null } = {},
): Promise<ShopFeeOutlook> {
  const current = await readShopFeeGrade(db, { shopId, at: now });
  let { endsAt } = current;
  while (endsAt) {
    const next = await readShopFeeGrade(db, { shopId, at: endsAt });
    if (next.grade === 'standard') break;
    endsAt = next.endsAt;
  }
  const periodEndsAt = partnerPeriodEndsAt(launchDate);
  const canBecomePartner =
    periodEndsAt !== null && now < periodEndsAt && !(await hasPartnerRecord(db, shopId));
  return { grade: current.grade, endsAt, partnerUntil: canBecomePartner ? periodEndsAt : null };
}
