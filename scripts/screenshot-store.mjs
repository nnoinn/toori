// PR 사진 보관함(GitHub 릴리스)의 이름 규칙. scripts/pr-screenshot.mjs가 쓴다.
// GitHub는 릴리스 하나에 파일을 1,000개까지만 받는다. 꽉 차면 다음 번호의 보관함을 만들어 이어서 올린다(12/25, #1043):
// pr-screenshots → pr-screenshots-2 → pr-screenshots-3. 예전 보관함은 지우지 않는다. 지우면 예전 PR의 사진이 깨진다.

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
