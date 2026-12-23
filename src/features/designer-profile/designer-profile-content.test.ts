// 창 없이 그리는 디자이너 프로필(#839, 원장님 디자이너 수정 화면 옆 미리보기): 손님 프로필 창과 같은 사진·이름·직급·소개만
// 그리고, 창과 '지금 매물' 칸은 없다. 서버에서 그린 HTML로 본다.

import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { DesignerProfileContent } from './designer-profile-content';
import type { DesignerProfile } from './types';

const JISU: DesignerProfile = {
  designerId: 'designer-jisu',
  name: '지수',
  title: '실장',
  intro: '단발 커트를 주로 해요.\n주말 오후가 여유 있어요.',
  photoUrl: null,
};

const html = (designer: DesignerProfile) =>
  renderToStaticMarkup(createElement(DesignerProfileContent, { designer }));

describe('DesignerProfileContent', () => {
  it('창 없이 이름·직급·소개(줄바꿈 그대로)를 그리고, 창과 지금 매물 칸은 없다', () => {
    const shown = html(JISU);
    expect(shown).toContain('>지수<');
    expect(shown).toContain('>실장<');
    expect(shown).toContain('>단발 커트를 주로 해요.\n주말 오후가 여유 있어요.<');
    expect(shown).not.toContain('role="dialog"');
    expect(shown).not.toContain('지금 매물');
  });

  it('직급·소개가 없으면 그 줄을 두지 않고, 사진이 없으면 사진 대신 기본 그림이다', () => {
    const shown = html({ ...JISU, title: null, intro: null });
    expect(shown).toContain('>지수<');
    // 이름 한 줄만 남는다
    expect(shown.match(/<p[ >]/g)).toHaveLength(1);
    expect(shown).not.toContain('<img');
    expect(shown).toContain('<svg');
  });
  it('사진이 있으면 "이름 사진"이라는 대체 글로 사진을 그린다', () => {
    const shown = html({
      ...JISU,
      photoUrl: 'https://example.supabase.co/storage/v1/object/public/shop-images/jisu.png',
    });
    expect(shown).toContain('alt="지수 사진"');
    expect(shown).not.toContain('<svg');
  });
});
