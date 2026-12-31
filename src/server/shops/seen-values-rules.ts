// 운영자가 입점 심사 화면에서 보고 정한 값이 그사이 바뀌었는지 본다 (AIREVIEW-14, #1157 리뷰). DB를 쓰지 않는다.
// 승인 대기 중에도 원장님은 사업자 정보와 샵 정보를 고칠 수 있다. 화면을 연 때의 값을 승인·반려할 때 같이 보내서
// 지금 값과 다르면 처리하지 않는다(매물·메뉴의 SLOT-19와 같은 방식).
// 심사에서 견주는 값만 본다. 전화번호·영업시간·소개·사진·정산 계좌는 심사에서 견주지 않아서 뺀다

import { z } from 'zod';

const seenSchema = z.object({
  category: z.string(),
  businessName: z.string(),
  representativeName: z.string(),
  businessRegistrationNumber: z.string(),
  openedOn: z.string(),
  /** 등록증 파일. 원장님이 새로 올렸거나 뒷자리를 가린 사진으로 바뀌면 경로가 바뀐다 */
  businessDocPath: z.string().nullable(),
  shopName: z.string(),
  roadAddress: z.string(),
  addressDetail: z.string().nullable(),
});

/** 심사 화면에서 보는 값. 화면을 연 때의 값을 승인·반려할 때 같이 보낸다 */
export type SeenShopValues = z.infer<typeof seenSchema>;

/** 안내에 쓰는 이름. 심사 화면에 적힌 이름과 같다. 차례대로 보여 준다 */
const LABELS: Record<keyof SeenShopValues, string> = {
  category: '업종',
  businessName: '상호',
  representativeName: '대표자',
  businessRegistrationNumber: '사업자등록번호',
  openedOn: '개업일자',
  businessDocPath: '사업자등록증',
  shopName: '샵 이름',
  roadAddress: '주소',
  addressDetail: '주소',
};

/** 그사이 값이 바뀌어 처리하지 않았을 때의 실패 코드. 화면은 이 코드면 [새로 보기]를 보여 준다 */
export const SEEN_VALUES_CHANGED = 'CHANGED_MEANWHILE';

/**
 * 본 값(seen)이 지금 값(current)과 다르면 운영자에게 보여 줄 안내, 같으면 null.
 * 본 값을 보내지 않았거나 모양이 틀리면 비교할 수 없으므로 바뀐 것으로 본다
 */
export function seenValuesProblem(current: SeenShopValues, seen: unknown): string | null {
  const parsed = seenSchema.safeParse(seen);
  if (!parsed.success) return '화면의 값을 확인하지 못했어요. 새로 보고 다시 해 주세요';
  const changed = (Object.keys(LABELS) as (keyof SeenShopValues)[])
    .filter((field) => parsed.data[field] !== current[field])
    .map((field) => LABELS[field]);
  if (changed.length === 0) return null;
  return `그사이 바뀐 값이 있어요: ${[...new Set(changed)].join(', ')}. 새로 보고 다시 해 주세요`;
}
