// 심사 없이 저장되는 새 등록증도 주민등록번호 뒷자리를 가린다(A-115, 12/17 nnoinn, #723). 서버에서만 부른다.
// 원장님이 [저장]만 하거나 운영자가 사업자 정보를 고칠 때, 샵에 저장하기 전에 새로 올린 파일을 한 번 훑는다.
//   - 새 파일일 때만 AI를 부른다. 같은 파일(같은 경로)로 다시 저장하면 부르지 않는다(부르는 쪽이 경로를 비교한다)
//   - 뒷자리가 보이면 가린 사진을 같은 폴더에 새로 올리고, 샵에는 그 경로를 저장하게 한다. 원본은 지운다
//   - 번호 자리를 못 찾거나 칠해도 보이면 다시 해도 같으므로, 저장을 막고 받은 파일을 바로 지운 뒤
//     홈택스에서 사업자등록증을 다시 발급해 달라고 안내한다(12/20 nnoinn)
//   - 한도에 걸리거나 AI를 부르지 못하면 저장을 막고 파일은 둔다. 어느 샵도 가리키지 않는 파일은 하루 뒤 정리
//     (business-doc-cleanup.ts)가 지운다. '가리기 대기'(AIREVIEW-12)를 만들면 막지 않고 대기로 받는다
//   - AI를 부르는 데 몇 초에서 수십 초가 걸린다. DB 트랜잭션(샵 잠금) 안에서 부르지 않는다
//   - AI 키가 없는 개발·미리보기·테스트 환경은 훑지 않고 그대로 저장한다(운영에서 키가 없으면 막는다)
// 읽기와 한도는 AI 입점 심사와 같은 등록증 한도(AI_LIMITS.business_doc)에 같이 센다.

import 'server-only';

import { fail, ok, type Result } from '@/lib/result';
import {
  type AiFile,
  isAiAvailable,
  readFilesWithAi,
  type ReadFilesWithAi,
  recheckReaderFor,
} from '@/server/ai/read-files';
import {
  type BusinessDocStorage,
  downloadBusinessDoc,
  supabaseStorage,
} from '@/server/storage/business-doc-file';
import { siblingBusinessDocPath } from '@/server/storage/paths';

import { paintBoxes, prepareBusinessDoc } from './business-doc-image';
import type { PreparedDoc } from './business-doc-review';
import {
  type MaskDeps,
  maskResidentNumber,
  RESIDENT_NUMBER_INSTRUCTION,
  type ResidentNumberAnswer,
  residentNumberAnswerSchema,
} from './resident-number';

/** 저장을 막을 때의 문구. 원장님·운영자에게 그대로 보여 준다 */
export const DOC_INTAKE_ERRORS = {
  /** 파일을 받지 못했거나 열 수 없음 */
  DOC_UNREADABLE: '등록증 파일을 열 수 없어요. 다른 파일로 다시 올려 주세요',
  /** AI 한도 */
  DOC_CHECK_LIMIT: '지금은 등록증을 확인할 수 없어요. 내일 다시 시도해 주세요',
  /** AI·저장소 오류, 키 없음(운영) */
  DOC_CHECK_UNAVAILABLE: '등록증을 확인하지 못했어요. 잠시 후 다시 시도해 주세요',
  /**
   * 뒷자리를 가리지 못함(다시 해도 같음). 문구는 12/20 nnoinn, 가리지 못했다는 말은 넣지 않는다.
   * 발급 화면 주소는 HOMETAX_BUSINESS_CERT_URL(src/lib/site.ts)
   */
  DOC_NOT_MASKED: '[홈택스]에서 [사업자등록증]을 다시 발급해서 올려 주세요.',
} as const;
export type DocIntakeErrorCode = keyof typeof DOC_INTAKE_ERRORS;

export type DocIntakeDeps = {
  /** AI 키가 있는지 */
  aiAvailable: () => boolean;
  /** 운영(VERCEL_ENV=production)인지. 운영에서는 키가 없어도 저장을 막는다 */
  production: boolean;
  download: (path: string) => Promise<AiFile | null>;
  prepare: (file: AiFile) => Promise<PreparedDoc | null>;
  /** 뒷자리가 보이는지 처음 읽는 읽기(첫 모델) */
  look: ReadFilesWithAi<ResidentNumberAnswer>;
  mask: MaskDeps;
  storage: BusinessDocStorage;
};

function defaultDeps(): DocIntakeDeps {
  return {
    aiAvailable: isAiAvailable,
    production: process.env.VERCEL_ENV === 'production',
    download: downloadBusinessDoc,
    prepare: prepareBusinessDoc,
    look: readFilesWithAi,
    mask: {
      check: readFilesWithAi,
      recheck: recheckReaderFor('business_doc'),
      paint: paintBoxes,
    },
    storage: supabaseStorage,
  };
}

const unavailable = () => fail('DOC_CHECK_UNAVAILABLE', DOC_INTAKE_ERRORS.DOC_CHECK_UNAVAILABLE);
const unreadable = () => fail('DOC_UNREADABLE', DOC_INTAKE_ERRORS.DOC_UNREADABLE);

/**
 * 새로 올린 등록증(path)을 훑어서 샵에 저장할 경로를 돌려준다. 가릴 것이 없으면 받은 경로 그대로, 가렸으면 새 경로.
 * 부르는 쪽은 path가 지금 샵의 등록증과 다를 때만(새 파일일 때만) 부르고, 돌려받은 경로를 저장한다.
 * 가렸거나(새 경로) DOC_NOT_MASKED면 path의 파일은 지워졌다. 저장을 막을 수 있는 다른 확인은 이 함수보다 먼저 한다
 */
export async function maskNewBusinessDoc(
  input: { ownerId: string; path: string },
  deps: DocIntakeDeps = defaultDeps(),
): Promise<Result<{ path: string }>> {
  if (!deps.aiAvailable()) return deps.production ? unavailable() : ok({ path: input.path });

  const original = await deps.download(input.path);
  if (!original) return unreadable();
  const prepared = await deps.prepare(original);
  if (!prepared) return unreadable();
  const picture = prepared.file;

  const seen = await deps.look({
    purpose: 'business_doc',
    ownerId: input.ownerId,
    files: [picture],
    instruction: RESIDENT_NUMBER_INSTRUCTION,
    schema: residentNumberAnswerSchema,
  });
  if (!seen.ok) {
    return seen.error.code === 'AI_LIMIT'
      ? fail('DOC_CHECK_LIMIT', DOC_INTAKE_ERRORS.DOC_CHECK_LIMIT)
      : unavailable();
  }
  const answer = residentNumberAnswerSchema.safeParse(seen.data.value);
  if (!answer.success) return unavailable();

  let replacement: AiFile | null = null;
  if (answer.data.residentNumberVisible) {
    try {
      const outcome = await maskResidentNumber(deps.mask, {
        ownerId: input.ownerId,
        file: picture,
        found: answer.data.residentNumberBoxes,
      });
      if (outcome.kind === 'failed') {
        if (outcome.retryable) return unavailable();
        // 뒷자리가 보이는 원본이라 하루 뒤 정리를 기다리지 않는다. 지우지 못하면 그 정리가 지운다
        await deps.storage.remove(input.path);
        return fail('DOC_NOT_MASKED', DOC_INTAKE_ERRORS.DOC_NOT_MASKED);
      }
      // unchecked(가렸지만 AI로 다시 확인하지 못함)도 가린 사진이므로 저장한다
      replacement = outcome.file;
    } catch (error) {
      console.error(
        '[doc-intake] 주민등록번호 가리기 실패',
        error instanceof Error ? error.name : 'unknown',
      );
      // 자리를 못 찾은 것이 아니라 뜻밖의 오류다. 다시 발급하라고 하지 않는다
      return unavailable();
    }
  } else if (prepared.morePages) {
    // 뒷장은 읽지 않았으니 무엇이 적혔는지 모른다. 첫 장만 보관한다
    replacement = picture;
  }
  if (!replacement) return ok({ path: input.path });

  const newPath = siblingBusinessDocPath(input.path, replacement.mediaType);
  if (!(await deps.storage.upload(newPath, replacement))) return unavailable();
  // 원본을 지우지 못해도 어느 샵도 가리키지 않는 파일이라 하루 뒤 정리가 지운다
  await deps.storage.remove(input.path);
  return ok({ path: newPath });
}
