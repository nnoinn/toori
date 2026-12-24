// 사업자등록증명에 찍힌 주민등록번호 뒷자리 가리기(A-115, 12/16 nnoinn, #723). 서버에서만 부른다.
// 주민등록번호는 법령 근거 없이 처리하지 않으므로(개인정보 보호법 제24조의2) 받은 즉시 뒷자리를 검게 칠한 사진으로 바꿔 보관한다.
// - 지시문·답 모양: 뒷자리가 보이는지와 그 자리(사진 너비·높이에 대한 비율)만 받고, 번호는 답에 적지 않게 한다
// - maskRects: 비율로 받은 자리를 정책값만큼 넉넉하게 넓혀 픽셀 네모로 바꾼다
// - maskResidentNumber: 칠하고 → 다시 읽어 확인하고 → 아직 보이면 2차 모델이 원본에서 자리를 다시 찾아 칠한다
// 사진을 칠하는 일(paint)은 부르는 쪽이 넘긴다. 파일을 바꿔 저장하고 원본을 지우는 일은 심사 흐름(ai-review.ts)이 한다.

import 'server-only';

import { z } from 'zod';

import type { AiFile, ReadFilesWithAi } from '@/server/ai/read-files';
import { RESIDENT_NUMBER_MASK } from '@/server/policy';

const boxSchema = z.object({
  left: z.number(),
  top: z.number(),
  right: z.number(),
  bottom: z.number(),
});
/** 뒷자리가 있는 자리. 사진 왼쪽 위가 (0, 0), 오른쪽 아래가 (1, 1) */
export type ResidentNumberBox = z.infer<typeof boxSchema>;

/** AI 답에서 주민등록번호에 관한 칸. 번호는 받지 않는다 */
export const residentNumberAnswerSchema = z.object({
  residentNumberVisible: z.boolean(),
  residentNumberBoxes: z.array(boxSchema),
});
export type ResidentNumberAnswer = z.infer<typeof residentNumberAnswerSchema>;

/** 등록증 읽기 지시문과 확인 지시문이 같이 쓰는 칸 설명 */
export const RESIDENT_NUMBER_FIELDS = [
  "- residentNumberVisible: 사람의 주민등록번호(000000-0000000) 뒤 7자리가 가려지지 않고 보이면 true. 문서 종류와 상관없이 봐요. 뒤 7자리가 '*'나 검은 칸으로 가려져 있거나(첫 숫자 하나만 보이는 것 포함) 주민등록번호가 없으면 false",
  '- residentNumberBoxes: 보이는 뒤 7자리마다 그 자리 하나(앞 6자리는 빼고). 사진 왼쪽 끝을 0, 오른쪽 끝을 1로 본 left·right와, 위 끝을 0, 아래 끝을 1로 본 top·bottom이에요. 사진이 돌아가 있어도 받은 사진 그대로의 자리로 적으세요. 보이지 않으면 빈 목록',
];
export const RESIDENT_NUMBER_RULES = [
  "- 법인등록번호는 주민등록번호가 아니에요. 칸 이름이 '주민(법인)등록번호'이면 상호가 법인(주식회사 등)일 때는 법인등록번호로 보세요.",
  '- 주민등록번호의 숫자는 답 어디에도 적지 마세요.',
];

/** 가린 사진을 확인하거나 2차 모델이 자리를 다시 찾을 때. 등록증의 다른 칸은 읽지 않는다 */
export const RESIDENT_NUMBER_INSTRUCTION = [
  '이 사진에 사람의 주민등록번호 뒷자리가 보이는지 확인해 주세요.',
  ...RESIDENT_NUMBER_FIELDS,
  '규칙',
  ...RESIDENT_NUMBER_RULES,
].join('\n');

/** 사진 위에 칠할 네모(픽셀) */
export type MaskRect = { left: number; top: number; width: number; height: number };

/**
 * 쓸 수 있는 자리만 남긴다. 사진 밖이거나(픽셀로 적은 답 포함) 뒤집혔거나 크기가 없는 자리,
 * 사진의 너무 많은 부분을 덮는 자리(RESIDENT_NUMBER_MASK.maxArea)는 잘못 찾은 것으로 보고 뺀다
 */
export function usableBoxes(boxes: readonly ResidentNumberBox[]): ResidentNumberBox[] {
  return boxes.filter((box) => {
    const inside = [box.left, box.top, box.right, box.bottom].every((n) => n >= 0 && n <= 1);
    const width = box.right - box.left;
    const height = box.bottom - box.top;
    return inside && width > 0 && height > 0 && width * height <= RESIDENT_NUMBER_MASK.maxArea;
  });
}

/** 자리를 사방으로 정책값만큼 넓혀 픽셀 네모로. 사진 밖으로는 나가지 않는다 */
export function maskRects(
  boxes: readonly ResidentNumberBox[],
  size: { width: number; height: number },
): MaskRect[] {
  const { marginX, marginY } = RESIDENT_NUMBER_MASK;
  return boxes.map((box) => {
    const left = Math.max(0, Math.floor((box.left - marginX) * size.width));
    const top = Math.max(0, Math.floor((box.top - marginY) * size.height));
    const right = Math.min(size.width, Math.ceil((box.right + marginX) * size.width));
    const bottom = Math.min(size.height, Math.ceil((box.bottom + marginY) * size.height));
    return { left, top, width: right - left, height: bottom - top };
  });
}

export type MaskDeps = {
  /** 가린 사진을 확인하는 읽기(첫 모델) */
  check: ReadFilesWithAi<ResidentNumberAnswer>;
  /** 자리를 다시 찾는 읽기(2차 모델). 운영이 아니면 null이고 다시 찾지 않는다 */
  recheck: ReadFilesWithAi<ResidentNumberAnswer> | null;
  /** 사진에서 자리들을 검게 칠한 새 사진을 만든다 */
  paint: (file: AiFile, boxes: ResidentNumberBox[]) => Promise<AiFile>;
};

/** 가린 결과 */
export type MaskOutcome =
  /** 가렸고, 다시 읽어 안 보이는 것을 확인했다 */
  | { kind: 'masked'; file: AiFile }
  /** 칠했지만 가려졌는지 AI로 확인하지 못했다(AI 오류·한도). 운영자가 등록증을 열어 본다 */
  | { kind: 'unchecked'; file: AiFile }
  /**
   * 가리지 못했다. retryable이면 AI를 부르지 못한 것이라 나중에 다시 하면 될 수 있고,
   * 아니면 자리를 못 찾았거나 칠해도 보이거나 두 모델의 답이 엇갈려서 다시 해도 같다
   * (파일을 지우고 다시 발급해 달라고 한다, 12/19·12/22 nnoinn)
   */
  | { kind: 'failed'; retryable: boolean };

/**
 * 뒷자리가 보이는 사진을 가린다. found는 등록증을 읽은 모델이 찾은 자리다.
 * 1. 그 자리를 칠하고 첫 모델로 다시 읽는다. 안 보이면 끝
 * 2. 아직 보이거나 쓸 수 있는 자리가 없으면 2차 모델이 원본에서 자리를 다시 찾아 칠하고, 2차 모델로 확인한다
 *    (첫 모델은 이 사진을 이미 한 번 틀렸으므로 확인도 2차 모델이 한다)
 * 3. 2차 모델이 원본에 뒷자리가 없다고 하면 두 모델의 답이 엇갈린 것이라 가리지 못한 것으로 본다(12/22 nnoinn, #907)
 */
export async function maskResidentNumber(
  deps: MaskDeps,
  input: { ownerId: string; file: AiFile; found: readonly ResidentNumberBox[] },
): Promise<MaskOutcome> {
  const { ownerId, file } = input;
  const firstBoxes = usableBoxes(input.found);
  if (firstBoxes.length > 0) {
    const first = await deps.paint(file, firstBoxes);
    const seen = await look(deps.check, ownerId, first);
    if (seen === null) return { kind: 'unchecked', file: first };
    if (!seen.residentNumberVisible) return { kind: 'masked', file: first };
  }
  if (!deps.recheck) return { kind: 'failed', retryable: false };

  const again = await look(deps.recheck, ownerId, file);
  if (again === null) return { kind: 'failed', retryable: true };
  // 첫 모델은 보인다는데 2차 모델은 없다고 하면(엇갈림) 정말 보이는 원본일 수 있어 보관하지 않는다
  const boxes = again.residentNumberVisible ? usableBoxes(again.residentNumberBoxes) : [];
  if (boxes.length === 0) return { kind: 'failed', retryable: false };
  const second = await deps.paint(file, boxes);
  const seen = await look(deps.recheck, ownerId, second);
  if (seen === null) return { kind: 'unchecked', file: second };
  return seen.residentNumberVisible
    ? { kind: 'failed', retryable: false }
    : { kind: 'masked', file: second };
}

/** 사진에 뒷자리가 보이는지 읽는다. AI를 부르지 못했거나 답을 읽지 못했으면 null */
async function look(
  readFiles: ReadFilesWithAi<ResidentNumberAnswer>,
  ownerId: string,
  file: AiFile,
): Promise<ResidentNumberAnswer | null> {
  const read = await readFiles({
    purpose: 'business_doc',
    ownerId,
    files: [file],
    instruction: RESIDENT_NUMBER_INSTRUCTION,
    schema: residentNumberAnswerSchema,
  });
  if (!read.ok) return null;
  const answer = residentNumberAnswerSchema.safeParse(read.data.value);
  return answer.success ? answer.data : null;
}
