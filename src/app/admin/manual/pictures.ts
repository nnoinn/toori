// 이용 매뉴얼의 사진(A-114). 사진은 레포에 넣지 않는다. main에 머지될 때마다 GitHub 검사(E2E)가 시드 데이터로 새로 찍어
// 릴리스 manual-screens에 올리고(.github/workflows/e2e.yml), 매뉴얼은 늘 그 최신 사진을 보여 준다.

/** 사진 너비(화면 px). 화면 너비 1280에서 왼쪽 메뉴를 뺀 만큼 */
export const PICTURE_WIDTH = 1056;
/** 왼쪽 메뉴까지 넣은 사진의 너비 */
export const WHOLE_PICTURE_WIDTH = 1280;

const PICTURE_BASE_URL = 'https://github.com/nnoinn/toori/releases/download/manual-screens';

export function pictureUrl(shot: string): string {
  return `${PICTURE_BASE_URL}/${shot}.png`;
}
