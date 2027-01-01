// 디자이너 창과 내 디자이너 프로필 옆 "손님에게 이렇게 보여요"(#839 ③). 손님 프로필 창과 같은 부품에 저장하기 전 값을 넣는다

import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { DESIGNER_PREVIEW_TEXTS, DesignerPreviewPanel } from './designer-preview-panel';

const VALUES = { name: ' 지수 ', title: ' 실장 ', intro: ' 펌 10년\n손상모 케어 ', photoUrl: null };
const render = (values: typeof VALUES | (Omit<typeof VALUES, 'photoUrl'> & { photoUrl: string })) =>
  renderToStaticMarkup(createElement(DesignerPreviewPanel, values));
const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, ' ')
    .replace(/[ ]+/g, ' ')
    .trim();

describe('디자이너 미리보기 칸', () => {
  it('적는 이름·직급·소개를 앞뒤 빈칸 없이 손님 프로필 모양으로 보여 준다', () => {
    expect(text(render(VALUES))).toBe(
      `${DESIGNER_PREVIEW_TEXTS.title} 지수 실장 펌 10년\n손상모 케어`,
    );
    for (const shown of ['지수', '실장', '펌 10년\n손상모 케어']) {
      expect(render(VALUES)).toContain(`>${shown}<`);
    }
  });

  it('직급과 소개가 비면 그 줄이 빠진다', () => {
    const html = render({ ...VALUES, title: ' ', intro: ' ' });
    expect(text(html)).toBe(`${DESIGNER_PREVIEW_TEXTS.title} 지수`);
    // 빈칸만 적은 줄이 빈 줄로 남지 않는다
    expect(html).not.toMatch(/>\s+</);
  });

  it('아직 올리지 않은 새 사진도 보이고, 사진을 빼면 기본 그림이다', () => {
    const url = 'blob:http://localhost:3000/new-photo';
    expect(render({ ...VALUES, photoUrl: url })).toContain(`src="${url}"`);
    expect(render(VALUES)).not.toContain('<img');
  });

  it('이름을 적기 전에는 안내만 보인다', () => {
    expect(text(render({ ...VALUES, name: ' ' }))).toBe(
      `${DESIGNER_PREVIEW_TEXTS.title} ${DESIGNER_PREVIEW_TEXTS.waiting}`,
    );
  });

  it('미리보기 안은 눌러지지 않는다(inert)', () => {
    expect(render(VALUES)).toMatch(/<div inert=""[^>]*>[^]*지수/);
  });
});
