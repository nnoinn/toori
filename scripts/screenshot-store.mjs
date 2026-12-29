// PR 사진 보관함(GitHub 릴리스)의 이름 규칙과, 올린 사진을 글에 놓는 법. scripts/pr-screenshot.mjs가 쓴다.
// GitHub는 릴리스 하나에 파일을 1,000개까지만 받는다. 꽉 차면 다음 번호의 보관함을 만들어 이어서 올린다(12/25, #1043):
// pr-screenshots → pr-screenshots-2 → pr-screenshots-3. 예전 보관함은 지우지 않는다. 지우면 예전 PR의 사진이 깨진다.

import { basename, extname } from 'node:path';

const BASE_TAG = 'pr-screenshots';
const STORE_TAG = /^pr-screenshots(?:-(\d+))?$/;

/**
 * 보관함 번호. 첫 보관함은 1이고, 보관함이 아닌 릴리스(이용 매뉴얼 사진 manual-screens 등)는 null
 * @param {string} tag
 * @returns {number | null}
 */
function storeNumber(tag) {
  const match = STORE_TAG.exec(tag);
  return match ? Number(match[1] ?? 1) : null;
}

/** @param {number} number */
const storeTag = (number) => (number === 1 ? BASE_TAG : `${BASE_TAG}-${number}`);

/**
 * 지금 올릴 보관함: 번호가 가장 큰 것. 목록 순서는 보지 않는다
 * @param {string[]} tags 레포의 릴리스 이름 모두
 * @returns {string}
 */
export function latestStore(tags) {
  return storeTag(Math.max(1, ...tags.map((tag) => storeNumber(tag) ?? 1)));
}

/**
 * 꽉 찬 보관함의 다음 보관함
 * @param {string} tag
 * @returns {string}
 */
export function nextStore(tag) {
  return storeTag((storeNumber(tag) ?? 1) + 1);
}

/**
 * 사진을 올리다 난 오류가 '보관함이 꽉 찼다'인지. 다른 오류(로그인, 연결)면 새 보관함을 만들지 않는다
 * @param {string} message gh가 남긴 오류
 * @returns {boolean}
 */
export function isStoreFull(message) {
  return /file_count limited/i.test(message);
}

/** 고치기 전 사진의 이름 끝(capture --before가 붙인다) */
export const BEFORE_SUFFIX = '-before';

/**
 * 올린 사진을 글에 넣을 마크다운으로 바꾼다. 이름이 짝인 사진(owner-before.png와 owner.png)은 고치기 전, 고친 후 차례로 제목을 붙여
 * 위아래로 놓는다. 표의 두 칸에 나란히 넣으면 사진이 절반 크기로 줄어 글자가 보이지 않는다(12/29 nnoinn)
 * @param {{ file: string; markdown: string }[]} images 올린 순서
 * @returns {string}
 */
export function imagesMarkdown(images) {
  /** @param {string} file */
  const nameOf = (file) => basename(file, extname(file));
  const byName = new Map(images.map((image) => [nameOf(image.file), image]));
  const blocks = images.flatMap((image) => {
    const name = nameOf(image.file);
    // 고친 후 사진은 고치기 전 사진 바로 아래에 놓는다
    if (byName.has(`${name}${BEFORE_SUFFIX}`)) return [];
    const after = name.endsWith(BEFORE_SUFFIX)
      ? byName.get(name.slice(0, -BEFORE_SUFFIX.length))
      : undefined;
    if (!after) return [image.markdown];
    return [`**고치기 전**\n\n${image.markdown}\n\n**고친 후**\n\n${after.markdown}`];
  });
  return blocks.join('\n\n');
}
