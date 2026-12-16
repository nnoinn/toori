// 사업자등록증 견본 시험(A-115 '자동 승인 켜고 끄기와 견본 품질 시험')의 채점. 진짜 AI를 부르지 않는 계산이라 npm test로도 검사한다.
// 통과 기준(🟡 stage3-spec A-115): 걸려야 하는데 걸린 이유가 하나도 없는 장(잘못 자동 승인) 0건, 걸린 이유가 정답과 같은 장 90% 이상.
// 칸 정확도와 지어낸 칸은 기록만 한다
import type { ShopReviewReadValues } from '@/db/schema/shops';

import {
  type AppliedBusinessInfo,
  type BusinessDocRead,
  compareBusinessDoc,
} from './business-doc-ai';

/** 견본의 정답(tests/ai-samples/business_doc/*.json의 expect) */
export type BusinessDocSampleExpect = {
  /** 정상·걸려야 함·다른 서류·사진 상태 */
  group: string;
  isBusinessRegistration: boolean;
  /** AI가 읽어야 할 일곱 칸. 사진에서 읽을 수 없는 칸은 null */
  values: ShopReviewReadValues;
  /** 원장님이 신청에 적은 값 */
  applied: AppliedBusinessInfo;
  /** 받아 주는 걸린 이유 묶음(사람이 봐도 애매한 장은 둘). 빈 묶음은 '걸린 이유 없음' */
  issues: string[][];
};

/** 견본 시험 통과 기준(🟡 stage3-spec A-115) */
export const BUSINESS_DOC_SAMPLE_PASS = { issuesRate: 0.9, wrongAutoApprove: 0 } as const;

export type BusinessDocSampleScore = {
  issues: string[];
  issuesOk: boolean;
  /** 걸려야 하는데 걸린 이유가 하나도 없음 */
  wrongAutoApprove: boolean;
  /** 본 칸과 맞은 칸. 정답도 AI도 등록증이라고 한 장만 센다 */
  fields: number;
  fieldsRight: number;
  /** 사진에서 읽을 수 없는 칸인데 값을 적은 칸 */
  invented: string[];
  /** 틀린 칸과 읽은 값(결과표에 적는다) */
  mistakes: string[];
};

const FIELDS = [
  'businessRegistrationNumber',
  'businessName',
  'representativeName',
  'openedOn',
  'address',
  'businessType',
  'businessItem',
] as const satisfies (keyof ShopReviewReadValues)[];

/** 견본 한 장을 읽은 결과를 정답과 맞춰 본다. 걸린 이유는 심사와 같은 비교(compareBusinessDoc)로 만든다 */
export function scoreBusinessDocSample(
  expected: BusinessDocSampleExpect,
  read: BusinessDocRead,
): BusinessDocSampleScore {
  const issues = (read.ok ? compareBusinessDoc(read, expected.applied) : [read.issue]).map(
    (issue) => issue.code,
  );
  const score: BusinessDocSampleScore = {
    issues,
    issuesOk: expected.issues.some((accepted) => sameCodes(accepted, issues)),
    wrongAutoApprove: issues.length === 0 && expected.issues.every((codes) => codes.length > 0),
    fields: 0,
    fieldsRight: 0,
    invented: [],
    mistakes: [],
  };
  if (!read.ok || !read.isBusinessRegistration) return score;

  if (!expected.isBusinessRegistration) {
    // 등록증이 아닌데 등록증으로 읽은 장: 무엇을 읽었는지 보여 준다
    const texts = FIELDS.map((field) => `${field}: ${read.readValues[field] ?? '(빈칸)'}`);
    score.mistakes.push('등록증으로 읽음', ...texts);
    return score;
  }
  for (const field of FIELDS) {
    const want = expected.values[field];
    const got = read.readValues[field];
    score.fields += 1;
    if (sameField(field, want, got)) {
      score.fieldsRight += 1;
      continue;
    }
    score.mistakes.push(`${field}: ${got ?? '(빈칸)'}`);
    if (want === null) score.invented.push(field);
  }
  return score;
}

/** 여러 장의 합계와 통과 여부 */
export function summarizeBusinessDocSamples(scores: BusinessDocSampleScore[]) {
  const count = (pick: (score: BusinessDocSampleScore) => number) =>
    scores.reduce((sum, score) => sum + pick(score), 0);
  const issuesRight = count((score) => Number(score.issuesOk));
  const wrongAutoApprove = count((score) => Number(score.wrongAutoApprove));
  const fields = count((score) => score.fields);
  const fieldsRight = count((score) => score.fieldsRight);
  const issuesRate = scores.length === 0 ? null : issuesRight / scores.length;
  return {
    samples: scores.length,
    issuesRight,
    issuesRate,
    wrongAutoApprove,
    fields,
    fieldsRight,
    fieldsRate: fields === 0 ? null : fieldsRight / fields,
    invented: count((score) => score.invented.length),
    passed:
      issuesRate !== null &&
      issuesRate >= BUSINESS_DOC_SAMPLE_PASS.issuesRate &&
      wrongAutoApprove <= BUSINESS_DOC_SAMPLE_PASS.wrongAutoApprove,
  };
}

function sameCodes(a: string[], b: string[]): boolean {
  return [...a].sort().join() === [...b].sort().join();
}

/** 칸 비교: 숫자 칸은 숫자만, 글자 칸은 모양(NFKC)·띄어쓰기·쉼표·가운뎃점을 무시한다 */
function sameField(
  field: keyof ShopReviewReadValues,
  want: string | null,
  got: string | null,
): boolean {
  if (want === null || got === null) return want === got;
  const normalize = (value: string) =>
    field === 'businessRegistrationNumber' || field === 'openedOn'
      ? value.replace(/\D/g, '')
      : value
          .normalize('NFKC')
          .replace(/[\s,·]/g, '')
          .toLowerCase();
  return normalize(want) === normalize(got);
}
