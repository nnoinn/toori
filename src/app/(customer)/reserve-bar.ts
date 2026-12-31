// 폰에서 아래 메뉴 바로 위에 붙는 [예약하기] 막대(매물·시간대 상세). 화면 아래에 따로 띄우는 것이 이 막대를 덮지 않게
// 최근 본 매물 버튼과 가입 직후 동의 안내가 같이 쓴다. PC는 [예약하기]가 오른쪽 상자 안에 있어서 막대가 없다

/** 폰에서 [예약하기] 막대가 붙는 화면(매물·시간대 상세)인지 */
export function hasReserveBar(pathname: string): boolean {
  return pathname.startsWith('/slots/') || pathname.startsWith('/windows/');
}
