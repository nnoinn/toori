// 운영자가 입점 심사 화면에서 보고 정한 값이 그사이 바뀌었는지 본다 (AIREVIEW-14, #1157 리뷰). DB를 쓰지 않는다.
// 승인 대기 중에도 원장님은 사업자 정보와 샵 정보를 고칠 수 있다. 화면을 연 때의 값을 승인·반려할 때 같이 보내서
// 지금 값과 다르면 처리하지 않는다(매물·메뉴의 SLOT-19와 같은 방식).
// 심사에서 견주는 값만 본다. 전화번호·영업시간·소개·사진·정산 계좌는 심사에서 견주지 않아서 뺀다.
// 승인된 샵의 [사업자 정보 수정] 창도 창을 연 때의 사업자 정보를 같은 방식으로 견준다(OPS-59)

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

const seenBusinessSchema = seenSchema.pick({
  businessName: true,
  representativeName: true,
  businessRegistrationNumber: true,
  openedOn: true,
  businessDocPath: true,
});

/** [사업자 정보 수정] 창에서 보는 값. 창을 연 때의 값을 저장할 때 같이 보낸다 */
export type SeenBusinessValues = z.infer<typeof seenBusinessSchema>;

/** 그사이 값이 바뀌어 처리하지 않았을 때의 실패 코드. 화면은 이 코드면 [취소] 자리에 새로고침 버튼을 둔다 */
export const SEEN_VALUES_CHANGED = 'CHANGED_MEANWHILE';

/** 그때의 안내. 무엇이 바뀌었는지는 적지 않고 한 줄로만 알린다(12/31 동훈) */
export const SEEN_VALUES_CHANGED_MESSAGE = '새로고침한 뒤 다시 시도해 주세요';

/** 본 값(seen)이 지금 값(current)과 다른지. 본 값을 보내지 않았거나 모양이 틀리면 비교할 수 없으므로 바뀐 것으로 본다 */
function isChanged<Values extends object>(
  schema: z.ZodType<Values>,
  fields: readonly (keyof Values)[],
  current: Values,
  seen: unknown,
): boolean {
  const parsed = schema.safeParse(seen);
  return !parsed.success || fields.some((field) => parsed.data[field] !== current[field]);
}

/** 입점 심사 화면에서 본 값이 바뀌었는지 */
export function seenValuesChanged(current: SeenShopValues, seen: unknown): boolean {
  return isChanged(seenSchema, seenSchema.keyof().options, current, seen);
}

/** [사업자 정보 수정] 창에서 본 값이 바뀌었는지 */
export function seenBusinessChanged(current: SeenBusinessValues, seen: unknown): boolean {
  return isChanged(seenBusinessSchema, seenBusinessSchema.keyof().options, current, seen);
}
