// AI 입점 심사(A-115, #660)의 사업자등록증 읽기와 비교. 서버에서만 부른다.
// - 지시문(BUSINESS_DOC_INSTRUCTION)·답 모양(businessDocAnswerSchema): AI가 등록증에서 일곱 값을 읽는다
// - readBusinessDoc: AI 파일 읽기 공통 함수(readFilesWithAi)로 읽고, 실패는 걸린 이유(ai_failed·ai_limit·doc_unreadable)로 바꾼다
// - readBusinessDocWithRecheck: 읽은 값 때문에 걸리면 2차 모델로 한 번 더 읽고 그 결과로 판단한다(12/15 nnoinn, #857)
// - compareBusinessDoc: 원장님이 적은 값과 비교해 걸린 이유를 만든다. DB를 쓰지 않는다
// 원장님이 적은 값은 AI에게 주지 않는다. AI가 적은 값에 끌려가 맞다고 하지 않게, AI는 등록증만 보고 비교는 이 코드가 한다(stage3-spec A-115).
// 신청을 저장한 뒤 심사 흐름(같은 번호 샵·서비스 지역·반려 이력 확인, shop_reviews 기록, 자동 승인)은 다음 PR에서 이 함수들을 쓴다.

import 'server-only';

import { z } from 'zod';

import type { ShopReviewIssue, ShopReviewReadValues } from '@/db/schema/shops';
import type { AiFile, ReadFilesWithAi } from '@/server/ai/read-files';
import {
  SHOP_REVIEW_CATEGORY_KEYWORDS,
  SHOP_REVIEW_CATEGORY_NAMES,
  SHOP_REVIEW_CATEGORY_UNCLEAR,
  SHOP_REVIEW_COMPANY_MARKS,
} from '@/server/policy';

/** AI가 돌려줄 답 모양. 구조화 응답이 받는 기본 모양만 쓰고, 칸의 뜻은 지시문에 적는다 */
export const businessDocAnswerSchema = z.object({
  isBusinessRegistration: z.boolean(),
  businessRegistrationNumber: z.string().nullable(),
  businessName: z.string().nullable(),
  representativeName: z.string().nullable(),
  openedOn: z.string().nullable(),
  address: z.string().nullable(),
  businessType: z.string().nullable(),
  businessItem: z.string().nullable(),
});
export type BusinessDocAnswer = z.infer<typeof businessDocAnswerSchema>;

export const BUSINESS_DOC_INSTRUCTION = [
  '이 파일은 한국 국세청의 사업자등록증(또는 사업자등록증명) 사진이나 PDF예요. 여러 장이면 같은 문서로 보고 한 번만 답해 주세요.',
  '문서에 적힌 값을 아래 칸에 옮겨 주세요.',
  '- isBusinessRegistration: 사업자등록증·사업자등록증명이면 true. 다른 문서이거나, 등록증이라도 흐리거나 잘려서 등록번호·상호·대표자를 거의 읽을 수 없으면 false',
  "- businessRegistrationNumber: 등록번호. '000-00-00000' 모양으로",
  '- businessName: 상호(법인은 법인명)',
  '- representativeName: 성명(법인은 대표자)',
  "- openedOn: 개업연월일. 'YYYY-MM-DD' 모양으로",
  '- address: 사업장 소재지 전체(층·호수와 괄호 안 동 이름까지 적힌 그대로)',
  '- businessType: 업태. 여러 개면 쉼표로 이어서',
  '- businessItem: 종목. 여러 개면 쉼표로 이어서',
  '규칙',
  '- 보이는 글자를 그대로 옮기고, 고치거나 짐작해서 채우지 마세요.',
  "- '업태'·'종목'·'상호' 같은 칸 이름은 빼고 값만 옮기세요.",
  '- 사진이 옆으로 돌아가 있거나 비스듬하면 바로 세워서 읽으세요.',
  '- 문서에 없거나, 흐리거나 잘려서 확실하지 않은 칸은 null로 두세요.',
].join('\n');

/** 등록증을 읽은 결과. 읽었으면 값과 모델, 못 읽었으면 걸린 이유 하나 */
export type BusinessDocRead =
  | {
      ok: true;
      isBusinessRegistration: boolean;
      readValues: ShopReviewReadValues;
      model: string;
    }
  | { ok: false; issue: ShopReviewIssue };

/** AI 공통 함수의 실패를 걸린 이유로. 한도는 ai_limit, 읽지 못함은 doc_unreadable, 키 없음·API 오류는 ai_failed */
const ISSUE_BY_AI_ERROR: Record<string, string> = {
  AI_LIMIT: 'ai_limit',
  AI_UNREADABLE: 'doc_unreadable',
  AI_UNAVAILABLE: 'ai_failed',
};

/** 등록증 파일(사진 한 장이나 PDF)을 AI로 읽는다. 원장님 한 명의 등록증 읽기 한도에 들어간다 */
export async function readBusinessDoc(
  readFiles: ReadFilesWithAi<BusinessDocAnswer>,
  input: { ownerId: string; file: AiFile },
): Promise<BusinessDocRead> {
  const read = await readFiles({
    purpose: 'business_doc',
    ownerId: input.ownerId,
    files: [input.file],
    instruction: BUSINESS_DOC_INSTRUCTION,
    schema: businessDocAnswerSchema,
  });
  if (!read.ok) {
    return { ok: false, issue: { code: ISSUE_BY_AI_ERROR[read.error.code] ?? 'ai_failed' } };
  }
  const answer = businessDocAnswerSchema.safeParse(read.data.value);
  if (!answer.success) return { ok: false, issue: { code: 'doc_unreadable' } };
  const { isBusinessRegistration, ...values } = answer.data;
  return {
    ok: true,
    isBusinessRegistration,
    readValues: {
      businessRegistrationNumber: clean(values.businessRegistrationNumber),
      businessName: clean(values.businessName),
      representativeName: clean(values.representativeName),
      openedOn: clean(values.openedOn),
      address: clean(values.address),
      businessType: withoutLabel(values.businessType, '업태'),
      businessItem: withoutLabel(values.businessItem, '종목'),
    },
    model: read.data.model,
  };
}

/** 원장님이 입점 신청에 적은 값(shops) */
export type AppliedBusinessInfo = {
  businessRegistrationNumber: string;
  businessName: string;
  representativeName: string;
  openedOn: string;
  roadAddress: string;
  jibunAddress: string | null;
};

/**
 * 등록증을 읽고, 읽은 값 때문에 걸리면 2차 모델(recheck)로 한 번 더 읽어 그 결과로 판단한다(12/15 nnoinn, #857).
 * - 다시 읽는 때: 읽지 못함(doc_unreadable), 칸이 다름, 업종. 모두 맞거나 AI 실패·한도(ai_failed·ai_limit)면 다시 읽지 않는다
 * - recheck가 null이면(운영이 아님) 첫 결과 그대로다
 * - 2차를 부르지 못하면(오류·한도) 첫 결과를 쓴다. 운영자 확인인 것은 같고, 어느 칸이 걸렸는지는 남는다
 */
export async function readBusinessDocWithRecheck(
  readers: {
    readFiles: ReadFilesWithAi<BusinessDocAnswer>;
    recheck: ReadFilesWithAi<BusinessDocAnswer> | null;
  },
  input: { ownerId: string; file: AiFile; applied: AppliedBusinessInfo },
): Promise<BusinessDocRead> {
  const first = await readBusinessDoc(readers.readFiles, input);
  if (!readers.recheck || !needsRecheck(first, input.applied)) return first;
  const second = await readBusinessDoc(readers.recheck, input);
  return isAiFailure(second) ? first : second;
}

/** AI가 읽은 값 때문에 걸렸는지. 국세청·같은 번호 샵 같은 AI와 상관없는 이유는 여기서 보지 않는다 */
function needsRecheck(read: BusinessDocRead, applied: AppliedBusinessInfo): boolean {
  if (isAiFailure(read)) return false;
  return !read.ok || compareBusinessDoc(read, applied).length > 0;
}

/** AI를 부르지 못한 결과(오류·키 없음·한도). 읽었지만 읽지 못함(doc_unreadable)은 아니다 */
function isAiFailure(read: BusinessDocRead): boolean {
  return !read.ok && read.issue.code !== 'doc_unreadable';
}

/**
 * 등록증에서 읽은 값과 원장님이 적은 값을 비교해 걸린 이유를 만든다(stage3-spec A-115 '운영자 확인으로 넘기는 경우').
 * - 등록증이 아니거나 읽기 어려우면 doc_unreadable 하나만 둔다(나머지 비교는 뜻이 없다)
 * - 등록번호·상호·대표자·개업일자가 다르면 칸마다 한 줄. AI가 그 칸을 읽지 못했어도(null) 확인하지 못한 것이라 걸린다
 * - 사업장 주소가 샵 주소(도로명이나 지번)로 시작하지 않으면 address_mismatch
 * - 상호는 앞뒤의 법인 표시(주식회사·㈜ 등)를 빼고 비교한다
 * - 업종(judgeCategory): 투리 업종일 수도 아닐 수도 있으면 category_unclear, 아니거나 읽지 못했으면 category_not_allowed
 */
export function compareBusinessDoc(
  read: { isBusinessRegistration: boolean; readValues: ShopReviewReadValues },
  applied: AppliedBusinessInfo,
): ShopReviewIssue[] {
  if (!read.isBusinessRegistration) return [{ code: 'doc_unreadable' }];
  const values = read.readValues;
  const issues: ShopReviewIssue[] = [];
  const mismatch = (code: string, appliedValue: string, documentValue: string | null) =>
    issues.push(
      documentValue === null
        ? { code, applied: appliedValue }
        : { code, applied: appliedValue, document: documentValue },
    );

  if (!sameDigits(values.businessRegistrationNumber, applied.businessRegistrationNumber)) {
    mismatch(
      'number_mismatch',
      applied.businessRegistrationNumber,
      values.businessRegistrationNumber,
    );
  }
  if (!sameBusinessName(values.businessName, applied.businessName)) {
    mismatch('business_name_mismatch', applied.businessName, values.businessName);
  }
  if (!sameText(values.representativeName, applied.representativeName)) {
    mismatch('representative_mismatch', applied.representativeName, values.representativeName);
  }
  if (!sameDigits(values.openedOn, applied.openedOn)) {
    mismatch('opened_on_mismatch', applied.openedOn, values.openedOn);
  }
  if (!sameAddress(values.address, applied)) {
    mismatch('address_mismatch', applied.roadAddress, values.address);
  }
  const category = judgeCategory(values.businessType, values.businessItem);
  if (category !== 'allowed') {
    const code = category === 'unclear' ? 'category_unclear' : 'category_not_allowed';
    const document = [values.businessType, values.businessItem].filter(Boolean).join(' / ');
    issues.push(document ? { code, document } : { code });
  }
  return issues;
}

/** 앞뒤 공백을 지우고, 빈 글자는 null로 */
function clean(value: string | null): string | null {
  const trimmed = value?.trim() ?? '';
  return trimmed === '' ? null : trimmed;
}

/**
 * AI가 칸 이름까지 옮긴 값('업태 서비스업', '종목: 미용업')에서 앞의 칸 이름을 뗀다. 떼고 나서 비면 null.
 * 지시문에 '칸 이름은 빼고'를 적어도 Haiku가 업태 앞에 '업태'를 자주 붙였다(견본 시험 12/14, tests/ai-samples)
 */
function withoutLabel(value: string | null, label: string): string | null {
  const cleaned = clean(value);
  return cleaned === null
    ? null
    : clean(cleaned.replace(new RegExp(`^${label}\\s*[:：]?\\s*`), ''));
}

function digitsOf(value: string): string {
  return value.replace(/\D/g, '');
}

/** 숫자만 비교한다. 예: '123-45-67890'과 '1234567890', '2020-03-15'와 '2020.03.15' */
function sameDigits(document: string | null, applied: string): boolean {
  return document !== null && digitsOf(document) === digitsOf(applied);
}

/** 모양 통일(NFKC: '㈜' → '(주)', 전각 → 반각), 띄어쓰기 없애기, 영문 소문자로 */
function normalizeText(value: string): string {
  return value.normalize('NFKC').replace(/\s+/g, '').toLowerCase();
}

function sameText(document: string | null, applied: string): boolean {
  return document !== null && normalizeText(document) === normalizeText(applied);
}

/** 상호 비교. 앞뒤의 법인 표시를 빼고 본다. 예: '주식회사 투리뷰티'와 '투리뷰티', '투리뷰티㈜'와 '(주)투리뷰티' */
function sameBusinessName(document: string | null, applied: string): boolean {
  return document !== null && withoutCompanyMark(document) === withoutCompanyMark(applied);
}

/** 모양을 맞춘 상호에서 앞과 뒤의 법인 표시를 뗀다. 떼고 나서 비면(상호가 법인 표시뿐이면) 떼지 않는다 */
function withoutCompanyMark(value: string): string {
  const name = normalizeText(value);
  const front = SHOP_REVIEW_COMPANY_MARKS.find((mark) => name.startsWith(mark)) ?? '';
  const rest = name.slice(front.length);
  const back = SHOP_REVIEW_COMPANY_MARKS.find((mark) => rest.endsWith(mark)) ?? '';
  return rest.slice(0, rest.length - back.length) || name;
}

/** 시·도 긴 이름 → 짧은 이름(카카오 주소가 쓰는 모양). 등록증은 '경기도 안산시…'처럼 긴 이름을 쓴다 */
const SIDO_SHORT_NAMES: Record<string, string> = {
  서울특별시: '서울',
  부산광역시: '부산',
  대구광역시: '대구',
  인천광역시: '인천',
  광주광역시: '광주',
  대전광역시: '대전',
  울산광역시: '울산',
  세종특별자치시: '세종',
  경기도: '경기',
  강원특별자치도: '강원',
  강원도: '강원',
  충청북도: '충북',
  충청남도: '충남',
  전북특별자치도: '전북',
  전라북도: '전북',
  전라남도: '전남',
  경상북도: '경북',
  경상남도: '경남',
  제주특별자치도: '제주',
};

/**
 * 주소를 낱말로 나눈다. 괄호 안(동 이름)과 쉼표를 지우고, 글자 바로 뒤에 붙은 번호는 떼고('고잔로12' → '고잔로', '12'),
 * 첫 낱말의 시·도를 짧은 이름으로 바꾼다
 */
function addressWords(value: string): string[] {
  const text = value
    .normalize('NFKC')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/,/g, ' ')
    .replace(/([^\d\s-])(\d)/g, '$1 $2');
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length > 0) words[0] = SIDO_SHORT_NAMES[words[0]] ?? words[0];
  return words;
}

/**
 * 등록증 주소가 샵 주소(도로명이나 지번)의 낱말로 그대로 시작하면 같은 곳으로 본다. 그 뒤의 층·호수·건물 이름은 달라도 된다.
 * 낱말끼리 비교해서 건물 번호가 다르면(고잔로 12와 고잔로 123, 12-1) 같지 않다
 */
function sameAddress(document: string | null, applied: AppliedBusinessInfo): boolean {
  if (document === null) return false;
  const doc = addressWords(document);
  return [applied.roadAddress, applied.jibunAddress].some((address) => {
    if (!address) return false;
    const base = addressWords(address);
    return base.length > 0 && base.every((word, i) => doc[i] === word);
  });
}

/**
 * 업태·종목으로 업종을 판단한다(차례와 이유는 정책값 SHOP_REVIEW_CATEGORY_* 설명).
 * '미용업' 같은 이름은 앞뒤에 다른 말이 없어야 맞는 업종이라, 쉼표·빗금·줄로 나눈 업태·종목 하나하나와 똑같은지 본다.
 * 띄어쓰기로는 나누지 않는다('피부 미용업'에서 '미용업'만 떼어 맞다고 하지 않게)
 */
function judgeCategory(
  businessType: string | null,
  businessItem: string | null,
): 'allowed' | 'unclear' | 'not_allowed' {
  const names = [businessType, businessItem]
    .flatMap((value) => (value ?? '').normalize('NFKC').split(/[,、/;|\n]/))
    .map(normalizeText);
  const has = (words: readonly string[]) =>
    names.some((name) => words.some((word) => name.includes(word)));
  const exact: readonly string[] = SHOP_REVIEW_CATEGORY_NAMES;
  if (has(SHOP_REVIEW_CATEGORY_KEYWORDS) || names.some((name) => exact.includes(name))) {
    return 'allowed';
  }
  return has(SHOP_REVIEW_CATEGORY_UNCLEAR) ? 'unclear' : 'not_allowed';
}
