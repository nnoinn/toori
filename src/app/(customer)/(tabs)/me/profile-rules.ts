// 내 정보 입력 규칙과 문구 (J9, C-103). 화면과 서버 함수가 같이 쓴다.
// 연락처는 예약 확인·노쇼 연락용이고, 인증 없이 형식만 검사한다(#17 Q6). 로그에 남기지 않는다.
// 예약 확인 화면(C-401)에서 연락처를 받을 때도 이 규칙을 쓴다.

import { z } from 'zod';

import { normalizePhone, PHONE_FORMAT_MESSAGE } from '@/lib/phone';
import { SITE_NAME } from '@/lib/site';
import { utcToKst } from '@/lib/time';
import type { OptionalConsentType } from '@/server/auth';
import { customerNameSchema } from '@/server/auth/customer-name';

/** 닉네임 최대 글자 수 */
export const NICKNAME_MAX_LENGTH = 20;

/** 이름 칸 아래 안내(#375). 예약한 샵에는 이름과 휴대폰 번호만 주고 닉네임은 주지 않는다(11/13 nnoinn) */
export const BOOKER_NAME_HELP = '예약한 샵에 예약자 이름으로 알려요.';

/** 내 예약 상세의 예약자 정보 안내(#375) */
export const BOOKER_INFO_NOTE =
  '예약한 샵에는 이름과 휴대폰 번호만 알려요. 내 정보에서 고칠 수 있어요.';

/** 닉네임 칸 아래 안내(#375). 닉네임은 투리 안에서만 쓴다 */
export const NICKNAME_HELP = `${SITE_NAME} 안에서만 써요. 샵에는 알리지 않아요.`;

/**
 * 고객 연락처. 비우면 null(지운다). 휴대폰만 받고(#19 D31) 저장 모양은 고객·원장님·샵 공통(010-1234-5678, 10/28 결정).
 * 내 정보(J9)와 예약 확인 화면(J10, C-401)이 같이 쓴다
 */
export const customerPhoneSchema = z
  .string()
  .trim()
  .transform((value, ctx) => {
    if (value === '') return null;
    const phone = normalizePhone(value, 'mobile');
    if (!phone) {
      ctx.addIssue({ code: 'custom', message: PHONE_FORMAT_MESSAGE });
      return z.NEVER;
    }
    return phone;
  });

/**
 * 닉네임에서 지우는, 화면에 보이지 않는 글자. 이름 규칙(src/server/auth/customer-name.ts의 INVISIBLE_CHARACTERS)과 같은 목록이고,
 * 한쪽만 바꾸면 profile-rules.test.ts가 실패한다. 첫 닉네임이 간편 로그인 이름이라 그림 문자가 흔해서,
 * ❤️·👩‍💻처럼 그림 문자 뒤에 붙어 모양을 만드는 글자($1)는 그대로 둔다
 */
const INVISIBLE_IN_NICKNAME =
  /(\p{Extended_Pictographic}\p{Emoji_Modifier}?[\u200D\uFE0F]+)|[\p{Default_Ignorable_Code_Point}\p{Cc}\u2800]/gu;

export const profileSchema = z.object({
  // 예약자 이름(#375). 가입 저장과 같은 규칙(앞뒤 공백 빼고 1~30자, 강규민 #409)
  name: customerNameSchema,
  nickname: z
    .string()
    .overwrite((nickname) => nickname.replace(INVISIBLE_IN_NICKNAME, '$1'))
    .trim()
    .min(1, '닉네임을 입력해 주세요')
    .max(NICKNAME_MAX_LENGTH, `닉네임은 ${NICKNAME_MAX_LENGTH}자까지 쓸 수 있어요`),
  // 비우면 연락처를 지운다(예약 전에 다시 받는다)
  phone: customerPhoneSchema,
});

export type ProfileInput = z.input<typeof profileSchema>;
export type Profile = z.output<typeof profileSchema>;
export type ProfileField = keyof ProfileInput;

export const PROFILE_FIELDS: readonly ProfileField[] = ['name', 'nickname', 'phone'];

/** 칸을 다시 확인해야 할 때의 문구(어느 칸인지 알 수 없을 때) */
export const CHECK_INPUT_MESSAGE = '입력한 내용을 확인해 주세요';

/** 내 정보 저장이 받는 것. 고친 칸만 받고, 받지 않은 칸은 그대로 둔다. 하나는 있어야 한다 */
export const profileChangeSchema = profileSchema
  .partial()
  .refine((change) => Object.values(change).some((value) => value !== undefined), {
    error: CHECK_INPUT_MESSAGE,
  });

/** before와 값이 달라진 칸. 저장할 때는 고친 칸만 보내고, 서버 값이 바뀌면 바뀐 칸만 화면에 맞춘다 */
export function changedFields(after: ProfileInput, before: ProfileInput): ProfileField[] {
  return PROFILE_FIELDS.filter((field) => after[field] !== before[field]);
}

/** 그 칸들의 값만 */
export function pickFields(
  values: ProfileInput,
  fields: readonly ProfileField[],
): Partial<ProfileInput> {
  return Object.fromEntries(fields.map((field) => [field, values[field]]));
}

/** "2026년 10월 28일" (한국 시간) */
export function formatKstDate(date: Date): string {
  const t = utcToKst(date);
  return `${t.year}년 ${t.month}월 ${t.day}일`;
}

/** 선택 동의 이름(동의 문구 1·6·7장, #267). 가입·내 정보·처리 결과가 같이 쓴다 */
export const OPTIONAL_CONSENT_NAMES: Record<OptionalConsentType, string> = {
  interest_alert: '관심 동네·팔로우한 샵 새 매물 알림',
  marketing: '이벤트·혜택 소식',
  // 조건 알림(C-604)의 '밤 9시~아침 8시에도 받기'. 화면 제목은 '야간 알림 수신 동의'(동의 문구 7-1, 12/7 nnoinn)
  night_alert: '야간 알림',
};

/**
 * 선택 동의·철회 처리 결과 (동의 문구 6-1, docs/legal/consent-texts.md).
 * 예: "투리 · 2026년 10월 28일에 이벤트·혜택 소식 수신 동의 처리가 끝났어요."
 */
export function consentResultMessage(
  type: OptionalConsentType,
  agreed: boolean,
  processedAt: Date,
): string {
  return `${SITE_NAME} · ${formatKstDate(processedAt)}에 ${OPTIONAL_CONSENT_NAMES[type]} 수신 ${agreed ? '동의' : '거부'} 처리가 끝났어요.`;
}

/**
 * 아낀 금액 아래 설명(C-108). 몇 건을 더했는지와 무엇을 더했는지(정가 − 실제 결제액, 쿠폰 포함) 알린다.
 * 노쇼·취소된 예약은 더하지 않는다(saved-amount.ts)
 */
export function savedAmountNote(visits: number): string {
  return visits > 0
    ? `방문을 마친 예약 ${visits}건에서 정가보다 덜 낸 금액을 더했어요(쿠폰 포함).`
    : '예약하고 방문을 마치면 정가보다 덜 낸 금액이 여기에 쌓여요.';
}
