// 서비스 이름(10/12 확정, 예전 이름 '줍줍').
// 화면 문구에 이름을 직접 쓰지 말고 이 값을 가져다 쓴다. 바뀌면 여기만 고친다.
export const SITE_NAME = '투리';
export const SITE_DESCRIPTION = '내 주변 미용실·네일샵의 임박 서비스를 할인가로 예약해요';

// 투리 카카오톡 채널(11/10). 고객 문의, 이의제기(C-507)의 이어지는 대화, 노쇼·기한 지난 안내가 이 주소로 연결한다.
// 화면 문구에 주소를 직접 쓰지 말고 이 값을 가져다 쓴다. 바뀌면 여기만 고친다.
export const KAKAO_CHANNEL_URL = 'https://pf.kakao.com/_gxfGmX';

// 홈택스 사업자등록증 재발급 화면(12/20 확인: [증명·등록·신청] > [즉시발급 증명] > [사업자등록증 재발급]).
// 수수료가 없고 신청하면 바로 출력(PDF 저장)할 수 있다. 로그인하지 않았으면 홈택스가 로그인 화면을 먼저 보여 준다.
// 등록증의 주민등록번호 뒷자리를 가리지 못했을 때 [홈택스에서 발급하기] 버튼이 이 주소로 연결한다(A-115).
// 홈택스가 메뉴 주소를 바꾸면 여기만 고친다.
export const HOMETAX_BUSINESS_CERT_URL =
  'https://hometax.go.kr/websquare/websquare.html?w2xPath=/ui/pp/index_pp.xml&tmIdx=43&tm2lIdx=4315010000&tm3lIdx=4315010900';
