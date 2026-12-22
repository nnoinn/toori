// 매장 설정 > 디자이너 입력 검사 (S-414, DESIGNER-01·02). 화면과 서버 함수가 같이 쓰는 검사라 여기서 한 번에 본다.

import { describe, expect, it } from 'vitest';

import { DESIGNER_INTRO_MAX, DESIGNER_NAME_MAX, DESIGNER_TITLE_MAX } from '@/server/policy';

import {
  designerLabel,
  parsePhotoChange,
  validateDesigner,
  validateDesignerProfile,
} from './designers';

describe('validateDesigner', () => {
  it('앞뒤 공백을 빼고 저장하고, 비운 직급·소개는 없음(null)이다', () => {
    expect(validateDesigner({ name: '  민지 ', title: ' 실장 ', intro: '  ' })).toEqual({
      ok: true,
      data: { name: '민지', title: '실장', intro: null },
    });
    expect(validateDesigner({ name: '수진', title: '', intro: '' })).toEqual({
      ok: true,
      data: { name: '수진', title: null, intro: null },
    });
  });

  it('이름은 꼭 적어야 하고, 공백만 적어도 빈 이름이다', () => {
    expect(validateDesigner({ name: '   ', title: '', intro: '' })).toEqual({
      ok: false,
      fieldErrors: { name: '이름을 적어 주세요' },
    });
    // 화면이 아닌 곳에서 이상한 값을 보내도 빈 이름으로 본다
    expect(validateDesigner(null)).toEqual({
      ok: false,
      fieldErrors: { name: '이름을 적어 주세요' },
    });
  });

  it('이름 20자·직급 10자·소개 200자까지 받고, 넘으면 칸마다 알려 준다(DB check와 같은 숫자)', () => {
    const exact = validateDesigner({
      name: '가'.repeat(DESIGNER_NAME_MAX),
      title: '나'.repeat(DESIGNER_TITLE_MAX),
      intro: '다'.repeat(DESIGNER_INTRO_MAX),
    });
    expect(exact.ok).toBe(true);
    expect(
      validateDesigner({
        name: '가'.repeat(DESIGNER_NAME_MAX + 1),
        title: '나'.repeat(DESIGNER_TITLE_MAX + 1),
        intro: '다'.repeat(DESIGNER_INTRO_MAX + 1),
      }),
    ).toEqual({
      ok: false,
      fieldErrors: {
        name: `이름은 ${DESIGNER_NAME_MAX}자까지 쓸 수 있어요`,
        title: `직급은 ${DESIGNER_TITLE_MAX}자까지 쓸 수 있어요`,
        intro: `소개는 ${DESIGNER_INTRO_MAX}자까지 쓸 수 있어요`,
      },
    });
  });

  it('글자 수는 DB처럼 이모지 하나를 한 글자로 센다', () => {
    const name = `${'가'.repeat(DESIGNER_NAME_MAX - 1)}💅`;
    expect(validateDesigner({ name, title: '', intro: '' })).toEqual({
      ok: true,
      data: { name, title: null, intro: null },
    });
  });
});

describe('validateDesignerProfile', () => {
  it('디자이너 본인 저장은 직급·소개만 받고 이름은 보지 않는다(S-415, DESIGNER-08)', () => {
    expect(validateDesignerProfile({ name: '바꾼 이름', title: ' 실장 ', intro: '  ' })).toEqual({
      ok: true,
      data: { title: '실장', intro: null },
    });
    expect(validateDesignerProfile(null)).toEqual({ ok: true, data: { title: null, intro: null } });
  });

  it('직급·소개 한도는 원장님 저장과 같고, 넘으면 칸마다 알려 준다', () => {
    expect(
      validateDesignerProfile({
        title: 'ㄱ'.repeat(DESIGNER_TITLE_MAX + 1),
        intro: 'ㄴ'.repeat(DESIGNER_INTRO_MAX + 1),
      }),
    ).toEqual({
      ok: false,
      fieldErrors: {
        title: `직급은 ${DESIGNER_TITLE_MAX}자까지 쓸 수 있어요`,
        intro: `소개는 ${DESIGNER_INTRO_MAX}자까지 쓸 수 있어요`,
      },
    });
  });
});

describe('parsePhotoChange', () => {
  it('그대로·빼기·새 사진(경로와 동의 확인) 모양만 받는다', () => {
    expect(parsePhotoChange({ kind: 'keep' })).toEqual({ kind: 'keep' });
    expect(parsePhotoChange({ kind: 'remove' })).toEqual({ kind: 'remove' });
    expect(parsePhotoChange({ kind: 'set', path: 'shop/a.jpg', consent: true })).toEqual({
      kind: 'set',
      path: 'shop/a.jpg',
      consent: true,
    });
    expect(parsePhotoChange({ kind: 'set', path: 'shop/a.jpg', consent: false })).toEqual({
      kind: 'set',
      path: 'shop/a.jpg',
      consent: false,
    });
  });

  it('동의 확인이 빠졌거나 경로가 비었거나 이상한 값이면 null', () => {
    expect(parsePhotoChange({ kind: 'set', path: 'shop/a.jpg' })).toBeNull();
    expect(parsePhotoChange({ kind: 'set', path: '', consent: true })).toBeNull();
    expect(parsePhotoChange({ kind: 'set', path: 'a'.repeat(201), consent: true })).toBeNull();
    expect(parsePhotoChange({ kind: 'delete' })).toBeNull();
    expect(parsePhotoChange('keep')).toBeNull();
    expect(parsePhotoChange(null)).toBeNull();
  });
});

describe('designerLabel', () => {
  it('직급이 있으면 이름 옆에 붙인다', () => {
    expect(designerLabel({ name: '민지', title: '실장' })).toBe('민지 · 실장');
    expect(designerLabel({ name: '민지', title: null })).toBe('민지');
  });
});
