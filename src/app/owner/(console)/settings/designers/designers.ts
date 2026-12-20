// 매장 설정 > 디자이너 입력값 검사와 문구 (S-414). 화면('use client')과 서버 함수가 같이 쓴다.
// 서버 함수(actions.ts)도 저장 전에 이 검사를 다시 한다. 화면 검사는 바로 알려 주려는 것이라 믿지 않는다.
// 글자 수 한도는 정책 값이고, DB check(designers_*_check)도 같은 숫자로 막는다(앞뒤 공백 없이 1자 이상).

import { DESIGNER_INTRO_MAX, DESIGNER_NAME_MAX, DESIGNER_TITLE_MAX } from '@/server/policy';

export type DesignerField = 'name' | 'title' | 'intro';

/** 창에서 적는 값. 직급·소개는 비우면 없음 */
export type DesignerInput = Record<DesignerField, string>;

/** 검사를 마친 저장 값 */
export type DesignerValues = { name: string; title: string | null; intro: string | null };

/** 디자이너 본인이 고치는 값(S-415 권한 표). 이름은 원장님·매니저가 정한 그대로다 */
export type DesignerProfileValues = Pick<DesignerValues, 'title' | 'intro'>;

export type DesignerFieldErrors = Partial<Record<DesignerField, string>>;

/** 사진 바꾸기: 그대로 둠(keep), 새로 올린 사진(path), 빼기(remove) */
export type DesignerPhotoChange =
  { kind: 'keep' } | { kind: 'set'; path: string; consent: boolean } | { kind: 'remove' };

export const DESIGNER_ERRORS = {
  NOT_FOUND: '디자이너를 찾을 수 없어요. 새로고침해 주세요',
  NAME_TAKEN: '이미 있는 디자이너 이름이에요. 다른 이름을 적어 주세요',
  PHOTO_CONSENT: '디자이너 본인에게 동의를 받았는지 확인해 주세요',
  ORDER_CHANGED:
    '그사이 디자이너 목록이 바뀌어서 순서를 저장하지 못했어요. 지금 목록에서 다시 옮겨 주세요',
} as const;

/** 동의 문구 9-3(docs/legal/consent-texts.md). 원장님이 디자이너 사진을 올릴 때 확인한다 */
export const DESIGNER_PHOTO_CONSENT = '디자이너 본인에게 사진을 올려도 된다는 동의를 받았어요';

/** 사진을 올리기 전에 브라우저에서 줄이는 긴 변(px). 프로필 사진이라 샵 사진보다 작게 줄인다 */
export const DESIGNER_PHOTO_LONG_SIDE = 800;

/** 글자 수. DB char_length처럼 글자 하나(이모지 포함)를 한 글자로 센다 */
function charLength(text: string): number {
  return Array.from(text).length;
}

/** 칸 하나를 검사한다. 비운 선택 칸(required 문구 없음)은 null */
function checkText(
  raw: unknown,
  max: number,
  messages: { required?: string; tooLong: string },
): { value: string | null } | { error: string } {
  const text = typeof raw === 'string' ? raw.trim() : '';
  if (text === '') return messages.required ? { error: messages.required } : { value: null };
  if (charLength(text) > max) return { error: messages.tooLong };
  return { value: text };
}

/** 디자이너 입력값을 검사한다. 앞뒤 공백은 빼고 저장한다 */
export function validateDesigner(
  input: unknown,
): { ok: true; data: DesignerValues } | { ok: false; fieldErrors: DesignerFieldErrors } {
  const raw = (typeof input === 'object' && input !== null ? input : {}) as Record<string, unknown>;
  const name = checkText(raw.name, DESIGNER_NAME_MAX, {
    required: '이름을 적어 주세요',
    tooLong: `이름은 ${DESIGNER_NAME_MAX}자까지 쓸 수 있어요`,
  });
  const profile = validateDesignerProfile(raw);
  if ('error' in name || !profile.ok) {
    const fieldErrors: DesignerFieldErrors = profile.ok ? {} : { ...profile.fieldErrors };
    if ('error' in name) fieldErrors.name = name.error;
    return { ok: false, fieldErrors };
  }
  return { ok: true, data: { name: name.value as string, ...profile.data } };
}

/** 디자이너 본인이 고치는 직급·소개를 검사한다(이름은 받지 않는다). 한도와 문구는 validateDesigner와 같다 */
export function validateDesignerProfile(
  input: unknown,
): { ok: true; data: DesignerProfileValues } | { ok: false; fieldErrors: DesignerFieldErrors } {
  const raw = (typeof input === 'object' && input !== null ? input : {}) as Record<string, unknown>;
  const title = checkText(raw.title, DESIGNER_TITLE_MAX, {
    tooLong: `직급은 ${DESIGNER_TITLE_MAX}자까지 쓸 수 있어요`,
  });
  const intro = checkText(raw.intro, DESIGNER_INTRO_MAX, {
    tooLong: `소개는 ${DESIGNER_INTRO_MAX}자까지 쓸 수 있어요`,
  });
  if ('error' in title || 'error' in intro) {
    const fieldErrors: DesignerFieldErrors = {};
    if ('error' in title) fieldErrors.title = title.error;
    if ('error' in intro) fieldErrors.intro = intro.error;
    return { ok: false, fieldErrors };
  }
  return { ok: true, data: { title: title.value, intro: intro.value } };
}

/** 사진 바꾸기 값이 약속한 모양인지(화면이 아닌 곳에서 이상한 값을 보낼 수 있다). 경로가 내 샵 폴더인지는 서버가 따로 본다 */
export function parsePhotoChange(value: unknown): DesignerPhotoChange | null {
  if (typeof value !== 'object' || value === null) return null;
  const change = value as Record<string, unknown>;
  if (change.kind === 'keep' || change.kind === 'remove') return { kind: change.kind };
  if (
    change.kind === 'set' &&
    typeof change.path === 'string' &&
    change.path.length > 0 &&
    change.path.length <= 200 &&
    typeof change.consent === 'boolean'
  ) {
    return { kind: 'set', path: change.path, consent: change.consent };
  }
  return null;
}

/** 목록 한 줄의 이름 옆 직급. 예: '민지 · 실장' */
export function designerLabel(designer: { name: string; title: string | null }): string {
  return designer.title ? `${designer.name} · ${designer.title}` : designer.name;
}
