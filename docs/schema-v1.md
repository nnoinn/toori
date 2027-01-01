# 스키마 v1 설계

DB 구조 설계안이다. 설계와 변경 승인은 현동훈, 구현(Drizzle 스키마·마이그레이션, `src/db/`)은 강규민이 한다(로드맵 W1).

- 근거: CLAUDE.md "핵심 비즈니스 규칙", [feature-spec.md](feature-spec.md), [tech-guide.md](tech-guide.md) 7, 팀원 요청 #14(강규민)·#18(정찬형)·#22(정민석)
- 이 문서를 바꾸려면 `schema` 라벨 Issue로 요청한다. 구현하다가 설계와 다르게 해야 하면 멈추고 nnoinn에게 묻는다
- **승인: 2026-10-13 nnoinn.** 강규민은 10/23부터 이 문서대로 구현한다(W1)

## 원칙

| 원칙 | 내용 |
| --- | --- |
| 이름 | 코드는 camelCase, DB는 snake_case (Drizzle `casing: 'snake_case'`). 표의 컬럼 이름은 DB 기준 |
| ID | 모든 테이블의 기본 키는 `id uuid` (`gen_random_uuid()`) |
| 시간 | 모두 `timestamptz`(UTC)로 저장. 화면 표시는 `src/lib/time.ts` |
| 금액 | 원 단위 `integer`. 비율은 정수 퍼센트 `integer`(예: 30 = 30%) |
| 상태 값 | 영어 소문자 문자열로 저장하고 화면에서 한국어로 바꿔 보여준다. 값 목록은 DB `check` 제약으로 막는다 |
| 지우지 않기 | 매물·메뉴·예약·결제·환불·정산은 실제로 지우지 않는다. 숨김·마감·취소 같은 상태와 시각으로 남긴다 |
| 보관 기간 | 탈퇴해도 주문·예약·결제·환불 기록은 5년, 이의제기 기록은 3년 보관한다(전자상거래법). 탈퇴 뒤 30일(되살리기 기간)이 지나면 닉네임·연락처 같은 개인 식별 정보는 지우거나 가린다(10/29, 10장 메모) |
| 당시 값 저장 | 정가·할인율·수수료율·위약금 비율처럼 나중에 바뀔 수 있는 값은 계산한 그 시점의 값을 행에 같이 저장한다. 정책이 바뀌어도 지난 기록은 그대로 남는다 |
| 접근 | 브라우저는 DB에 직접 접근하지 않는다. 모든 테이블에 RLS를 켜고 정책은 만들지 않는다(기본 거부). 서버 코드(Drizzle, `DATABASE_URL`)만 읽고 쓴다 |
| 확장 | `postgis`(위치), `btree_gist`(매물 시간 겹침 제약) |

## 0. 전체 그림

```mermaid
erDiagram
  profiles ||--o| customers : "고객 계정"
  profiles ||--o| owners : "원장님 계정"
  owners ||--|| shops : "MVP는 1:1"
  shops ||--|| payout_accounts : "정산 계좌"
  shops ||--o{ payout_account_changes : "계좌 변경 기록"
  shops ||--o{ shop_images : ""
  shops ||--o{ menus : ""
  shops ||--o{ designers : "디자이너 목록"
  designers ||--o{ menus : ""
  shops ||--o{ shop_members : "샵 연결(원장님·서브관리자)"
  owners ||--o{ shop_members : ""
  designers ||--o{ shop_members : "디자이너 계정"
  shops ||--o{ shop_invites : "초대 링크"
  shops ||--o{ shop_actions : "샵 작업 기록"
  shops ||--o{ shop_fee_grades : "수수료 등급을 준 기록"
  shops ||--o{ slots : "매물"
  menus ||--o{ slots : ""
  slots ||--o| slots : "재등록 원본"
  shops ||--o{ slot_windows : "시간대 매물"
  slot_windows ||--o{ slot_window_menus : "올린 서비스"
  slot_windows ||--o{ slot_window_blocks : "부분 마감"
  slot_windows ||--o{ slots : "예약할 때 만든 매물"
  slots ||--o{ slot_hold_logs : "홀딩 기록"
  menus ||--o{ menu_price_changes : "정가 변경 기록"
  shops ||--o{ shop_reviews : "AI 입점 심사"
  shops ||--o| business_doc_waits : "등록증 가리기 대기"
  owners ||--o{ ai_calls : "AI 호출 기록"
  slots ||--o| reservations : ""
  customers ||--o{ orders : ""
  slots ||--o{ orders : ""
  orders ||--o| reservations : ""
  reservations ||--o{ refunds : ""
  reservations ||--o{ option_refund_requests : "옵션 환불 신청"
  option_refund_requests ||--o{ option_refund_request_items : "신청한 옵션"
  customers ||--o{ coupons : ""
  customers ||--o{ inquiries : "고객 문의"
  owners ||--o{ inquiries : "원장님 문의"
  customers ||--o{ alert_conditions : "조건 알림"
  ads ||--o{ ad_daily_stats : "날짜별 숫자"
  shops ||--o{ owner_penalties : ""
  shops ||--o{ settlements : ""
  settlements ||--o{ settlement_items : ""
  reservations ||--o{ settlement_holds : "거래 보류"
  shops ||--o{ settlement_holds : "샵 보류"
```

---

## 1. 계정

로그인 정보(Supabase `auth.users`)는 사람마다 하나다. 그 아래 **고객 계정(`customers`)과 원장님 계정(`owners`)을 따로** 만든다. 같은 이메일로 둘 다 가질 수 있고, 두 계정의 정보·예약·정산은 완전히 따로다.

### profiles — 로그인한 사람 (auth.users와 1:1)

| 컬럼 | 타입 | 설명 |
| --- | --- | --- |
| id | uuid PK | `auth.users.id`와 같은 값. FK는 걸지 않는다(0023에서 끊었다, 아래) |
| email | text, null 가능 | 간편 로그인에서 받은 이메일. 두 계정이 모두 탈퇴하고 30일이 지나면 지운다(#154) |
| is_admin | boolean, 기본 false | 관리자 여부. nnoinn이 DB에서 직접 바꾼다 |
| identity_hash | text, null, 인덱스 | 같은 사람 표시(#154): 로그인 이메일의 HMAC-SHA256(키는 서버 환경변수 `ACCOUNT_IDENTITY_KEY`). 이메일을 지운 뒤에도 5년 남긴다. 신규 고객 판별(#49)이 탈퇴·재가입한 같은 사람의 예전 이력을 찾을 때 쓴다. 다시 가입한 사람은 새 줄에 같은 값이 들어가서 unique가 아니다 |
| created_at | timestamptz | |

- 고객·원장님 계정이 모두 탈퇴하고 30일이 지나면 로그인 정보(`auth.users`)를 지우고 이 줄은 기록 보관용으로 남긴다(#154 (가), 11/23 nnoinn). 그래서 `auth.users`를 FK로 가리키지 않는다. 같은 간편 로그인으로 다시 오면 새 로그인 정보·새 줄로 시작하고, 같은 사람인지는 `identity_hash`로만 잇는다

### customers — 고객 계정

| 컬럼 | 타입 | 설명 |
| --- | --- | --- |
| id | uuid PK | |
| user_id | uuid → profiles | 한 사람당 탈퇴하지 않은 고객 계정 하나(부분 unique `withdrawn_at is null`, #154). 탈퇴하고 30일이 지나면 같은 로그인으로 새 계정을 만들 수 있어서 탈퇴한 줄은 여럿일 수 있다 |
| name | text | 예약자 이름(#375, 11/13 nnoinn, 0015). 가입 화면에서 받고 내 정보에서 고친다. 앞뒤 공백 빼고 1~30자(계정 확인 함수에서 검사). 예약한 샵에는 이름과 휴대폰 번호만 주고 닉네임은 주지 않는다. 0015 전에 있던 계정은 닉네임으로 채웠다 |
| nickname | text | 투리 안에서만 쓰는 이름(내 정보, 운영자 회원 목록 둘째 칸) |
| phone | text, null 가능 | 예약 확인·노쇼 연락용. 인증 없이 형식만 검사. 고객 계정을 만들 때 받는다(11/2, #183). 그 전에 만든 계정은 비어 있을 수 있어 예약 전에 꼭 입력. 휴대폰만, 하이픈 넣은 모양(`010-1234-5678`, `normalizePhone(…, 'mobile')`) |
| last_interest_push_at | timestamptz, null | 관심 지역 알림을 마지막으로 보낸 시각. 하루 1번(13시) 묶음 발송에서 "그 뒤에 새로 올라온 매물"을 고르는 기준 |
| onboarding_seen_at | timestamptz, null | 첫 로그인 안내(C-107, #616, 0024)를 끝까지 넘기거나 닫은 시각. 비어 있으면 로그인한 뒤 안내를 보여 준다. 기기가 아니라 계정에 남겨서 다른 기기로 로그인해도 다시 뜨지 않는다. 내 정보에서 다시 볼 때는 바꾸지 않는다. 0024 전에 있던 계정은 비어 있어 다음 로그인 때 한 번 본다 |
| withdrawn_at | timestamptz, null | 탈퇴 시각(C-106, #154). 되살리기·30일 뒤 지우기 기록은 `account_withdrawals` |
| created_at | timestamptz | |

### owners — 원장님 계정

| 컬럼 | 타입 | 설명 |
| --- | --- | --- |
| id | uuid PK | |
| user_id | uuid → profiles | 한 사람당 탈퇴하지 않은 원장님 계정 하나(부분 unique `withdrawn_at is null`, #154) |
| name | text | 원장님 이름(표시용). 탈퇴하고 30일이 지나면 "탈퇴한 회원" |
| phone | text, null 가능 | 원장님 연락처. 하이픈 넣은 모양(`normalizePhone`). 탈퇴하고 30일이 지나면 지운다. check: 탈퇴하지 않은 계정은 꼭 있다 |
| withdrawn_at | timestamptz, null | 탈퇴 시각(#154). 자세한 기록은 `account_withdrawals` |
| created_at | timestamptz | |

원장님 계정은 가입 흐름(S-101)에서 사업자 정보·정산 계좌와 **한 번에** 만든다. `owners` + `shops` + `payout_accounts`를 한 트랜잭션으로 저장한다. 샵을 만들면 트리거가 같은 트랜잭션에서 원장님 연결(`shop_members`)도 만든다(0037).

3-C(S-415)부터 `owners`는 '원장님 쪽 계정(사람: 이름·번호)'이다. 디자이너 초대 링크로 들어온 사람(서브관리자)도 `owners` 한 줄을 만들고 샵은 만들지 않는다. 누가 어느 샵에 원장님·매니저·디자이너로 있는지는 `shop_members`가 정한다.

### account_withdrawals — 회원 탈퇴 기록 (#154, 11/23 nnoinn 승인, 0023)

탈퇴 한 번이 한 줄이다. 한 계정이 탈퇴·되살리기를 여러 번 해도 줄마다 남는다. 탈퇴 여부 자체는 `customers.withdrawn_at`·`owners.withdrawn_at`으로 보고, 되살리기·30일 뒤 지우기·운영자 확인이 이 표를 본다.

| 컬럼 | 타입 | 설명 |
| --- | --- | --- |
| id | uuid PK | |
| user_id | uuid → profiles, 인덱스 | |
| account_type | text | `customer` / `owner` |
| customer_id | uuid → customers, null | 고객이면 채운다 |
| owner_id | uuid → owners, null | 원장님이면 채운다 |
| withdrawn_at | timestamptz | 탈퇴한 시각. 되살리기 기한은 이때부터 30일(정책값 `WITHDRAWAL_RESTORE_DAYS`) |
| restored_at | timestamptz, null | 되살린 시각. 되살리면 이 줄은 끝난다 |
| erased_at | timestamptz, null | 30일 뒤 개인정보를 지운 시각 |
| shop_status_before | text, null | 샵 주인 원장님만: 되살릴 때 돌려놓을 샵 상태(`pending` / `approved` / `rejected`). 승인 전에 탈퇴한 샵이 되살리면서 승인되지 않게. 서브관리자와 샵 없는 계정은 돌려놓을 샵이 없어서 비운다(#935, 0045) |
| forfeited_coupon_count | integer, 기본 0 | 탈퇴로 없어진 안 쓴 쿠폰 수(고객) |
| closed_slot_count | integer, 기본 0 | 탈퇴할 때 일괄 마감한 판매 전 매물·시간대 수(원장님) |

- check: 고객이면 `customer_id`만, 원장님 쪽이면 `owner_id`만 채우고, `shop_status_before`는 원장님 쪽에만 적을 수 있다. 샵 주인이면 `shop_status_before`를 서버가 꼭 채운다(DB는 막지 않는다. 테스트로 지킨다). 되살린 줄은 지우지 않고 지운 줄은 되살리지 않는다(`restored_at`·`erased_at` 중 하나만). 두 수는 0 이상
- 한 계정에 되살리지도 지우지도 않은 줄은 하나만(부분 unique, 고객·원장님 따로). 30일 뒤 지우기 작업은 끝나지 않은 줄을 탈퇴 시각 순으로 찾는다(부분 인덱스)

### terms_agreements — 약관 동의 기록

| 컬럼 | 타입 | 설명 |
| --- | --- | --- |
| id | uuid PK | |
| user_id | uuid → profiles | |
| account_type | text | `customer` / `owner` |
| terms_type | text | `service`(이용약관) / `privacy`(개인정보) / `location`(위치정보) / `supplier`(공급자 약관) / `marketing`(이벤트·혜택 광고성 정보 수신, 선택) / `age14`(만 14세 이상 확인, 고객 가입 필수) / `interest_alert`(관심 동네·찜한 샵 새 매물 알림 수신, 선택) / `night_alert`(밤 9시~아침 8시 광고성 알림 수신, 조건 알림 '밤에도 받기', 선택, 0032) / `staff`(서브관리자 이용 조건. 초대 링크로 들어올 때 필수, 동의 문구 9-1장, 0037) |
| version | text | 약관 버전. 예: `2026-10-01` |
| agreed_at | timestamptz | |
| withdrawn_at | timestamptz, null | 동의 철회 시각. 선택 동의(`marketing`, `interest_alert`, `night_alert`)만 철회할 수 있다 |

- 관심 동네·팔로우한 샵 새 매물 알림(C-601, C-209)은 광고성 정보라서 `interest_alert`에 동의한 고객에게만 보낸다. 이벤트·혜택 같은 다른 광고성 정보는 `marketing`에 동의한 고객에게만 보낸다. 두 동의는 따로 받고 따로 철회한다(#267, 11/8). 동의마다 동의한 지 2년이 되기 전에 다시 확인하고, 동의·철회 결과를 고객에게 알린다(정보통신망법). 예약 알림(C-602)은 거래 안내라 동의가 필요 없다
- 조건 알림(C-604)은 관심 알림 동의(`interest_alert`)를 그대로 쓴다(명세 🟡). 밤 9시~아침 8시에는 `night_alert`(야간 광고성 수신 동의)를 켠 손님에게만 바로 보내고, 켜지 않았으면 아침 8시에 모아 보낸다(#720 12/4 승인). `night_alert`도 2년마다 다시 확인하고, 고객이 탈퇴하면 철회로 남긴다
- 예약자 이름·연락처를 원장님에게 넘기는 것은 예약 이행에 필요한 제공이다. 별도 동의가 필요한지는 약관 법률 검토 때 확인하고, 필요하면 결제 동의(C-402)와 같이 받는다

### 지금 어느 계정으로 들어왔는지 (계정 모드)

- 로그인 화면의 고객/원장님 토글 값을 서버가 **httpOnly 쿠키**(`account_mode`: `customer` / `owner`)로 저장한다. 계정 전환도 이 쿠키를 바꾼다.
- `src/proxy.ts`는 Supabase 로그인 세션과 이 쿠키만 보고 1차로 막는다. 원장님 모드가 아니면 `/owner`를 막고, 로그인하지 않았으면 `/admin`을 막는다.
- 서버 함수는 한 번 더 확인한다. 권한 함수가 DB를 보고 판단하므로, 쿠키를 바꿔도 없는 계정의 권한은 생기지 않는다.
  - `requireCustomer()`: 고객 모드이고 `customers` 행이 있어야 한다. 예약·결제는 이것만 통과한다
  - 원장님 쪽은 `owners` 행과 끝나지 않은 샵 연결(`shop_members`)이 있어야 하고, 역할에 따라 나뉜다(S-415, 연결 32). 이름에 `Shop`이 붙은 함수는 넘긴 샵이 세션의 샵인지까지 본다
    - `requireOwnerAccount()`: 원장님 쪽 계정이면 샵이 없어도 통과(탈퇴처럼 자기 계정 자체를 다룰 때만)
    - `requireOwner()`·`requireShopOwner(shopId)`: 원장님만
    - `requireManager()`·`requireShopManager(shopId)`: 원장님·매니저
    - `requireMember()`·`requireShopMember(shopId)`: 연결된 모두. 디자이너는 자기 디자이너의 매물·예약만 다루게 `canHandleDesigner`(한 건)·`ownDesignerCondition`(목록)을 같이 쓴다
  - `requireAdmin()`: `profiles.is_admin`이 true여야 한다
- **#13 Q4 변경(10/11 결정):** 계정이 둘로 나뉘면서 로그인 토큰에 역할을 넣는 방식(Custom Access Token Hook)이 복잡해졌다. 토큰은 토글 값을 알 수 없고, 계정을 바꿀 때마다 토큰을 다시 받아야 한다. 그래서 Hook은 쓰지 않고 위 방식으로 한다. Supabase 대시보드에서 Hook을 켤 일(#12 K4)도 없어졌다
- 알아 둘 점
  - 모드는 기기(브라우저)마다 따로 기억된다. 폰에서 원장님으로 바꿔도 PC는 그대로다
  - 쿠키가 지워지면 고객 모드로 돌아가고, 다시 고르면 된다
  - proxy는 쿠키만 보므로, 원장님 화면의 레이아웃과 서버 함수에서도 위 원장님 쪽 함수로 다시 확인해야 한다

---

## 2. 샵

### shops — 샵(원장님 프로필)

| 컬럼 | 타입 | 설명 |
| --- | --- | --- |
| id | uuid PK | |
| owner_id | uuid, unique → owners | MVP는 원장님 하나에 샵 하나. 여러 샵이 필요해지면 unique를 푼다 |
| name | text | 샵 이름 |
| category | text | 업종: `hair`(미용실) / `nail_lash`(네일·속눈썹) |
| phone | text | 샵 전화번호. 하이픈 넣은 모양(`031-123-4567`, `0507-1234-5678`, `normalizePhone`) |
| road_address | text | 도로명 주소(좌표 변환 기준) |
| jibun_address | text, null | |
| address_detail | text, null | 상세 주소(동·호수) |
| sido | text | 시·도 |
| sigungu | text | 시·군·구. 예: 안산시 상록구 |
| sigungu_code | text | 지역 필터·동네 선택·관심 지역 기준(X-502) |
| location | PostGIS 점(WGS84, SRID 4326) | 지도·거리 검색. **GIST 인덱스** |
| business_hours | jsonb, 기본 `[]` | 요일별 여는·닫는 시각과 쉬는 날. 형식은 zod로 검사. 가입 때는 빈 목록으로 시작하고 매장 설정에서 입력한다(#47) |
| description | text, null | 원장님 프로필의 서비스 설명 |
| instagram_url | text, null | |
| naver_place_url | text, null | |
| business_name | text | 상호(사업자등록증 기준) |
| representative_name | text | 대표자명 |
| business_registration_number | text | 사업자등록번호(숫자 10자리) |
| opened_on | date | 개업일자 |
| business_doc_path | text, null 가능 | 사업자등록증 사진 위치(비공개 버킷 `business-docs`). 원장님이 탈퇴하고 30일이 지나면 파일을 지우고 비운다. 주민등록번호 뒷자리가 보여서 파일만 지운 등록증은 경로 앞에 `deleted/`를 붙여 두고, 새 등록증을 저장하면 새 경로로 바뀐다(A-115, #723). 가리기 대기 중인 승인 전 샵은 `business_doc_waits.path`와 같고, 같으면 아직 가리지 않은 파일이라 열지 못한다(0042). check: 탈퇴한 샵(`withdrawn`)만 비울 수 있다(#154) |
| nts_check | text, null | 국세청 사업자등록 진위확인 결과(#208): verified(맞음) / unavailable(국세청이 응답하지 않아 확인 못 함). 비어 있으면 확인 안 함(키가 없는 개발 환경, 이 기능 전 샵). 다름·휴폐업이면 저장하지 않아서 그 값은 없다 |
| nts_checked_at | timestamptz, null | 마지막으로 국세청에 확인한 시각. nts_check와 같이 채우고 같이 비운다 |
| status | text, 기본 `pending` | 입점 상태: `pending`(승인 대기) / `approved`(승인) / `rejected`(반려) / `withdrawn`(원장님이 탈퇴함, #154. 고객 화면·지도·매물 등록이 모두 `approved`만 보므로 저절로 빠진다. 30일 안에 되살리면 `account_withdrawals.shop_status_before`로 돌아간다) |
| rejection_reason | text, null | 반려 사유. 원장님에게 보여준다 |
| applied_at | timestamptz | 입점 신청(다시 신청 포함) 시각 |
| reviewed_at | timestamptz, null | |
| reviewed_by | uuid, null → profiles | 처리한 관리자 |
| publish_paused_at | timestamptz, null | 운영자가 새 매물 게시를 멈춘 시각(#373 ④, #433). 비어 있으면 게시할 수 있다. 새 등록(매물·시간대 매물)만 막고 이미 등록한 매물(게시예정 포함)은 그대로다(11/15 nnoinn). 누가 멈추고 풀었는지는 `admin_actions`(`shop.publish_pause`·`shop.publish_resume`) |
| publish_paused_reason | text, null | 멈춘 사유(운영자만 본다). check: 멈춘 시각과 같이 채우고 같이 비운다 |
| publish_paused_code | text, null | 원장님에게 보여 줄 사유 코드(#489): `user_inquiry` / `shop_info_check` / `owner_request` / `other`. 사유 이름과 다음에 할 일은 정책 `adminNoticeText`. check: 멈춘 시각·사유와 같이 채우고 같이 비운다. 0021 전에 멈춘 샵은 `other` |
| created_at, updated_at | timestamptz | |

판매자 정보(전자상거래법 통신판매중개자 의무): 고객이 결제하기 전에 상호·대표자명·주소·전화번호·사업자등록번호를 보여준다. 통신판매업 신고번호는 받지 않는다(10/13, 중개자가 확인·제공할 항목이 아니고 신고 면제인 원장님이 많다). 전자우편은 원장님 로그인 이메일(`profiles.email`)을 쓴다.

`business_hours` 예시: `[{ "weekday": 1, "open": "10:00", "close": "20:00" }, { "weekday": 0, "closed": true }]` (weekday 0=일 ~ 6=토, 한국 시간)

### payout_accounts — 정산 계좌 (샵과 1:1)

| 컬럼 | 타입 | 설명 |
| --- | --- | --- |
| id | uuid PK | |
| shop_id | uuid, unique → shops | |
| bank_code | text | 은행 코드 |
| account_number_encrypted | text, null 가능 | 계좌번호 암호문. 서버에서 암호화(키는 서버 환경변수). 원장님이 탈퇴하고 30일이 지나면 예금주와 같이 지운다(은행·뒷자리는 정산 기록으로 남긴다, #154). check: 예금주와 같이 비운다 |
| account_last4 | text | 원장님 화면 표시용 뒷자리 |
| account_holder | text, null 가능 | 예금주. 계좌번호와 같이 지운다(#154) |
| pg_seller_id | text, null | 토스페이먼츠 지급대행에 등록한 셀러 번호 |
| pg_seller_status | text, 기본 `not_registered` | `not_registered`(등록 전) / `requested`(원장님 본인인증 대기 등 확인 중) / `approved`(지급 가능) / `rejected`(정보 오류, 수정 필요). `approved`일 때만 지급을 요청한다 |
| pg_seller_checked_at | timestamptz, null | 셀러 상태를 마지막으로 확인한 시각 |
| updated_at | timestamptz | |

셀러 등록은 투리가 API로 한다. 원장님이 따로 할 일은 토스페이먼츠 문자로 오는 휴대폰 본인인증 한 번뿐이다. 최근 7일 지급액이 1천만 원 이상이 되면 토스가 서류 확인(KYC)을 요청할 수 있다.

민감 정보라 샵 정보와 테이블을 나눈다. 전체 계좌번호는 운영자 화면에서만 복호화해 보여준다. 로그에 남기지 않는다.

### payout_account_changes — 정산 계좌 변경 기록

계좌가 바뀌면 원장님에게 알림을 보내고 이 기록을 남긴다(#295, 11/1·11/10 결정). 계좌 바꿔치기 같은 사고가 나면 언제, 누가, 어떤 계좌로 바꿨는지의 근거다.

| 컬럼 | 타입 | 설명 |
| --- | --- | --- |
| id | uuid PK | |
| shop_id | uuid → shops | |
| changed_by | uuid → profiles | 바꾼 사람(지금은 원장님 본인만) |
| previous_bank_code | text, null | 바꾸기 전 은행. 계좌 없이 만든 원장님(#213)이 매장 설정에서 처음 등록하면 비어 있다 |
| previous_account_last4 | text, null | 바꾸기 전 뒷자리 |
| bank_code | text | 바꾼 뒤 은행 |
| account_last4 | text | 바꾼 뒤 뒷자리 |
| created_at | timestamptz | 바꾼 시각 |

- 전체 계좌번호와 예금주는 남기지 않는다(은행·뒷자리만)
- 남기지 않는 경우: 가입 때 처음 등록하는 계좌(변경이 아니다), 은행·계좌번호가 같은 저장(예금주만 고친 경우 포함)
- 같은 계좌인지는 서버가 지금 계좌번호를 복호화해서 비교한다(암호문은 저장할 때마다 달라서 암호문끼리는 비교할 수 없다)
- 고치기·지우기를 막는 트리거는 두지 않는다. 이 기록을 고치는 코드는 없고, 회원 탈퇴 뒤 개인정보를 지울 때 같이 지울 수 있어서다(#295)

### shop_images — 대표·스타일 이미지

| 컬럼 | 타입 | 설명 |
| --- | --- | --- |
| id | uuid PK | |
| shop_id | uuid → shops | |
| kind | text | `main`(대표 1장) / `style`(스타일, 최대 10장) |
| storage_path | text | 공개 버킷 `shop-images` 안의 경로 |
| menu_id | uuid, null → menus | 어떤 메뉴의 스타일인지(선택) |
| sort_order | integer | |
| created_at | timestamptz | |

### designers — 디자이너 목록 (S-414, #793 12/8 nnoinn 승인, 0035)

큰 미용실의 디자이너(3-C). 메뉴·매물·시간대 서비스·부분 마감의 `designer_id`가 가리킨다(비어 있으면 '정하지 않음'). 지우지 않고 숨긴다.

| 컬럼 | 타입 | 설명 |
| --- | --- | --- |
| id | uuid PK | |
| shop_id | uuid → shops | |
| name | text | 이름. 매물·시간대 서비스에는 올릴 때 이름을 복사해 남긴다. 이름을 바꾸면 메뉴와 판매 전 매물·끝나지 않은 시간대 서비스에 복사한 이름도 같이 바꾸고, 예약된 매물·지난 기록은 그때 이름 그대로 둔다(`updateDesigner`, DESIGNER-04) |
| title | text, null | 직급(선택) |
| intro | text, null | 소개(선택) |
| photo_path | text, null | 사진(선택). 공개 버킷 `shop-images`의 그 샵 폴더 경로. 서버가 만든 경로만 저장한다 |
| sort_order | integer | 고르는 목록·손님 화면 순서 |
| hidden_at | timestamptz, null | 숨김(삭제 대신). 숨긴 디자이너는 고르는 목록에서 빠지고 지난 매물·예약은 그대로 이어진다. 숨길 때 그 디자이너의 메뉴도 숨기고 사진을 지우며, 판매 전 매물은 고른 대로 사유 `designer_hidden`으로 마감하거나 그대로 둔다(`hideDesignerInDb`, DESIGNER-03) |
| created_at, updated_at | timestamptz | |

- check `designers_name_check`·`designers_title_check`·`designers_intro_check`: 앞뒤 공백 없이 1자 이상, 이름 20자·직급 10자·소개 200자까지(정책 값 `DESIGNER_NAME_MAX`·`DESIGNER_TITLE_MAX`·`DESIGNER_INTRO_MAX`, 같은지는 DB 테스트가 본다). 글자 수는 한글도 한 글자로 센다.
- 부분 unique `designers_shop_id_name_visible_unique`: 한 샵에서 숨기지 않은 디자이너끼리 이름이 겹치지 않는다. 숨긴 디자이너·다른 샵과는 겹쳐도 된다.
- unique `(shop_id, id)`: 메뉴·매물이 같은 샵 디자이너만 가리키는 복합 외래 키(`menus_shop_designer_fk`·`slots_shop_designer_fk`)의 짝이다. 시간대 서비스·부분 마감은 샵 칸이 없어서 있는 디자이너만 DB가 보고, 같은 샵인지는 저장 함수가 본다.
- **마이그레이션은 세 번이다(#793 고를 것 2 (가)).** ①(0035) 디자이너 표, 비울 수 있는 `designer_id`, 지금 데이터 옮기기. ②(0039, 연결 33) 옮기기를 한 번 더 하고 한 샵에서 이름이 같은 줄을 모두 같은 디자이너로 맞춘 뒤, 같은 시간 매물 묶음(트리거)과 부분 마감의 판단을 `designer_name`에서 `designer_id`로 바꾼다. 마감 사유 '디자이너 숨김'도 더한다. `menus.designer_name`은 메뉴 화면이 목록에서 고르게 바뀐 뒤 따로 지운다. ③(0037) 샵 연결·초대 링크·작업 기록·동의·알림 키(S-415, 아래 `shop_members`·`shop_invites`·`shop_actions`).
- **이름과 디자이너는 둘 다 있거나 둘 다 비어 있다(0040).** 메뉴·매물·시간대 서비스·부분 마감의 check `menus_designer_pair_check`·`slots_designer_pair_check`·`slot_window_menus_designer_pair_check`·`slot_window_blocks_designer_pair_check`. 이름만 저장되면 화면에는 디자이너가 있는데 같은 시간의 모든 매물과 묶이기 때문이다.
- **지금 데이터 옮기기(DB 함수 `designers_backfill_from_names()`, DESIGNER-05. 0039에서 마지막으로 부르고 지웠다):** 샵마다 네 표의 같은 이름을 디자이너 한 명으로 만들고 `designer_id`를 잇는다. 이름 칸은 check로 앞뒤 공백이 없어서 같은 글자면 같은 사람이다. 빈 이름은 '정하지 않음'으로 둔다. 숨기지 않은 메뉴에 있는 이름은 보이는 디자이너, 나머지(숨긴 메뉴·지난 매물·부분 마감에만 남은 이름)는 숨긴 디자이너가 된다. 순서는 보이는 디자이너를 메뉴 순서대로, 숨긴 디자이너는 그 뒤에 이름 순(12/10). 탈퇴·반려된 샵도 옮긴다. 다시 불러도 같은 이름의 디자이너(보이는 쪽 먼저)를 쓰고 빈 칸만 채운다. 데이터를 바꾸는 함수라 Supabase API(`anon`·`authenticated`)에서 부르지 못하게 실행 권한을 뺐다.
- 원장님 탈퇴 30일 뒤 정리(#154)에서 사진 파일을 지우고 `photo_path`·`intro`를 비운다. 이름은 남긴다(#793 고를 것 1 (가)). 사진을 올리는 함수(연결 33)와 같이 만든다.

### shop_members — 샵 연결 (S-415, #793 12/8 nnoinn 승인, 0037)

누가 어느 샵에 무엇으로 있는지. 원장님도 이 표에 있다. 연결 한 번이 한 줄이고, 끝난 연결은 지우거나 고치지 않고 기록으로 남는다(다시 들어오면 새 줄).

| 컬럼 | 타입 | 설명 |
| --- | --- | --- |
| id | uuid PK | |
| shop_id | uuid → shops | |
| owner_id | uuid → owners | 연결된 원장님 쪽 계정 |
| role | text | `owner`(입점을 신청한 원장님) / `staff`(초대 링크로 들어온 서브관리자) |
| is_manager | boolean, 기본 false | 매니저(서브관리자만). 원장님이 켜고 끈다. 다음 요청부터 바로 바뀐다 |
| designer_id | uuid, null → designers | 연결된 디자이너(같은 샵 디자이너만). 매니저만인 계정은 비어 있다 |
| can_view_settlements | boolean, null | 정산·통계 보기 권한(#1197, 0048). 비어 있으면 역할의 기본값(매니저·디자이너 모두 꺼짐) |
| can_cancel_reservations | boolean, null | 예약 취소하기 권한(#1197). 비어 있으면 기본값(매니저 켜짐, 디자이너 꺼짐) |
| can_view_all_reservations | boolean, null | 샵 전체 예약 보기 권한(#1197). 비어 있으면 기본값(디자이너 꺼짐). 매니저는 늘 보므로 비운다 |
| can_edit_menus | boolean, null | 메뉴·가격표 고치기 권한(#1197). 비어 있으면 기본값(매니저 켜짐, 디자이너 꺼짐) |
| invited_by | uuid, null → owners | 초대 링크를 만든 원장님(서브관리자만) |
| joined_at | timestamptz | 들어온 시각. 원장님 줄은 샵을 만든 시각 |
| ended_at | timestamptz, null | 끝난 시각. 비어 있으면 지금 연결 |
| end_reason | text, null | `removed`(원장님이 내보냄) / `left`(서브관리자가 나감) / `withdrawn`(그 계정이 탈퇴) / `shop_closed`(원장님이 탈퇴해서 샵의 다른 연결이 끝남) / `admin`(운영자가 끊음) |
| ended_by | uuid, null → owners | 끝낸 계정. 내보냄은 원장님, 나감·탈퇴는 본인, 샵 탈퇴는 탈퇴한 원장님. 운영자가 끊으면 비우고 `admin_actions`에 남긴다 |

- check: 원장님 줄은 매니저가 아니고 디자이너·초대한 사람이 없다. 서브관리자 줄은 매니저이거나 디자이너가 있고 초대한 사람이 있다. 끝난 시각 ⇔ 끝난 이유, 끝낸 계정은 끝났고 운영자가 끊지 않았을 때만, 끝난 시각 ≥ 들어온 시각. 권한 네 칸은 원장님 줄이면 모두 비어 있고, 매니저면 `can_view_all_reservations`가 비어 있다
- 부분 unique(끝나지 않은 줄): `owner_id`(한 계정에 연결 하나, 지금 계정의 샵·역할을 요청마다 이걸로 찾는다), `shop_id` where `role = 'owner'`(한 샵에 원장님 하나), `designer_id`(한 디자이너에 계정 하나). 인덱스 `(shop_id, joined_at)`: 알림 받는 사람과 운영자 샵 상세의 계정 목록
- **샵을 만들면 트리거(`shops_add_owner_member`)가 원장님 줄을 만든다.** 가입·시드·시나리오·테스트 모두 같은 트랜잭션에서 생겨서, 끝나지 않은 원장님 줄과 `shops.owner_id`는 늘 같다(원장님을 넘기는 기능은 없다). 탈퇴 상태로 만든 샵(테스트)은 끝난 원장님 줄이다
- 트리거 `shop_members_guard`: 끝내기(끝난 시각·이유·끝낸 계정)와 매니저·권한 네 칸만 고칠 수 있고, 끝난 줄은 고칠 수 없다. 앱에서 지울 수 없다
- 원장님이 탈퇴하면 샵의 끝나지 않은 줄을 모두 끝낸다(원장님 `withdrawn`, 서브관리자 `shop_closed`, 끝낸 계정은 원장님). 30일 안에 되살리면 원장님 줄을 새로 만들고, 서브관리자 연결은 돌아오지 않는다(MEMBER-15)
- 지금 데이터 옮기기(DB 함수 `shop_members_backfill_owners()`): 연결이 없는 샵마다 원장님 줄을 만든다. 탈퇴한 샵은 원장님 계정의 탈퇴 시각에 끝난 줄이다. 반려·심사 중인 샵도 연결된 것으로 본다(#793 고를 것 4 (가)). 다시 불러도 이미 연결이 있는 샵은 건너뛴다. Supabase API에서 부르지 못하게 실행 권한을 뺐다

### shop_invites — 초대 링크 (S-415, 0037)

원장님만 만든다. 링크의 토큰은 32바이트 무작위 값이라 저장하지 않고 SHA-256 해시만 남긴다.

| 컬럼 | 타입 | 설명 |
| --- | --- | --- |
| id | uuid PK | |
| shop_id | uuid → shops | |
| token_hash | text, unique | 토큰의 SHA-256(16진수 소문자 64자) |
| designer_id | uuid, null → designers | 디자이너로 초대(같은 샵 디자이너만). 비어 있으면 매니저만 초대 |
| grant_manager | boolean, 기본 false | 받으면 매니저 권한을 준다 |
| created_by | uuid → owners | 링크를 만든 원장님 |
| expires_at | timestamptz | 만든 때 + `INVITE_EXPIRY_DAYS`(7일) |
| used_at, used_by | timestamptz, uuid → owners, null | 받은 때와 받은 계정(같이 채운다) |
| canceled_at | timestamptz, null | 취소([링크 취소]를 눌렀거나 새 링크를 만들었다) |
| created_at | timestamptz | |

- check: 토큰 해시 모양, 디자이너가 있거나 매니저 권한을 준다, 받은 때 ⇔ 받은 계정, 받은 링크와 취소한 링크는 같이 있을 수 없다, 기한 > 만든 때
- 부분 unique(쓰지도 취소하지도 않은 링크, 기한이 지난 것 포함): `designer_id`(한 디자이너에 열린 링크 하나), `shop_id` where 디자이너 없음(한 샵에 매니저만 링크 하나. 승인 때는 서버 확인으로 정했는데 DB에서도 막는다). 새로 만들면 같은 트랜잭션에서 예전 링크를 취소한다
- 인덱스 `(shop_id, created_at)`: 원장님 화면의 링크 목록

### shop_actions — 샵 작업 기록 (S-415, 0037)

누가 어떤 역할로 샵 데이터를 바꿨는지 남긴다(MEMBER-18). 3-C에서는 운영자 샵 상세에서 본다.

| 컬럼 | 타입 | 설명 |
| --- | --- | --- |
| id | uuid PK | |
| shop_id | uuid → shops | |
| actor_owner_id | uuid → owners | 한 계정 |
| actor_role | text | 그때의 역할 `owner` / `manager` / `designer` |
| action | text | 예: `slot.create`, `reservation.visit`, `member.remove`. 이름과 대상 종류는 `src/server/shop-actions/names.ts`의 목록을 쓴다(12/22). 계속 늘어나서 check를 두지 않는다(운영자 작업 기록과 같다) |
| target_type, target_id | text, uuid | 대상 |
| detail | jsonb, 기본 `{}` | 바뀐 값 요약(객체만). 사람 이름·번호 같은 개인정보는 넣지 않아서 탈퇴 정리에서 지우지 않는다 |
| created_at | timestamptz | |

- 인덱스 `(shop_id, created_at)`. 트리거로 고치기·지우기·비우기를 막는다(운영자 작업 기록 0016과 같다)

**세 표의 외래 키는 ON DELETE CASCADE다.** 앱은 샵·원장님 쪽 계정·디자이너를 지우지 않고(탈퇴도 표시만 한다), 지우는 것은 시드·시나리오·테스트 정리뿐이다. 그때 같이 지워지게 두고, 그 밖에 연결·작업 기록을 지우는 것은 트리거가 막는다(같이 지워질 때만 통과).

### shop_fee_grades — 수수료 등급을 준 기록 (X-210, 0049)

샵에 파트너(P)나 우수(E)를 준 기록이다. 살아 있는 기록이 없는 샵이 일반(G)이라 일반은 적지 않는다. 등급은 셋으로 고정이라 등급을 담는 표는 두지 않고, 등급마다의 수수료율은 정책 파일(`src/server/policy/fees.ts`)에 둔다.

| 컬럼 | 타입 | 설명 |
| --- | --- | --- |
| id | uuid PK | |
| shop_id | uuid → shops | |
| grade | text | `partner`(파트너) / `excellent`(우수) |
| starts_at | timestamptz | 이때부터 그 등급이다(이때를 포함한다) |
| ends_at | timestamptz, null | 끝나는 날의 다음 날 0시(한국 시간). 이때부터는 그 등급이 아니다. 파트너는 비어 있고 우수는 꼭 있다 |
| reason | text, null | 운영자가 준 사유. 저절로 준 파트너는 비어 있다 |
| granted_by | uuid → profiles, null | 준 운영자. `reason`과 같이 있거나 같이 빈다. 우수는 꼭 있다 |
| created_at | timestamptz | |
| revoked_at | timestamptz, null | 중간에 거둔 시각 |
| revoked_by | uuid → profiles, null | 거둔 운영자. 저절로 바뀐 것이면 비어 있다 |
| revoke_reason | text, null | 거둔 사유. `revoked_at`과 같이 있거나 같이 빈다 |

- 한 샵에 같은 때 살아 있는(거두지 않은) 등급은 하나다. EXCLUDE 제약 `shop_fee_grades_no_overlap`이 거두지 않은 기록끼리 기간이 겹치지 않게 막는다. 앞 기간의 `ends_at`과 다음 기간의 `starts_at`이 같으면 겹치지 않아서 다음 기간을 미리 이어서 줄 수 있다
- 지금의 등급은 `revoked_at`이 비어 있고 `starts_at <= 지금`, `ends_at`이 비었거나 `지금 < ends_at`인 기록이다. 없으면 일반
- 트리거 `shop_fee_grades_guard`: 지울 수 없고, 비어 있던 거둔 칸(`revoked_*`)을 한 번 채우는 것 말고는 고칠 수 없다. 끝나는 날을 바꾸려면 거두고 새로 준다
- 정산 문의가 왔을 때 보여 줄 기록이라 거래 기록처럼 둔다. 탈퇴하고 30일 뒤 정리에서도 지우지 않는다. 샵의 외래 키는 위 세 표처럼 ON DELETE CASCADE라 시드·테스트 정리로 샵을 지울 때만 같이 지워진다

### menus — 메뉴·가격표

| 컬럼 | 타입 | 설명 |
| --- | --- | --- |
| id | uuid PK | |
| shop_id | uuid → shops | |
| service_type | text | 업종별 고정 목록(아래) 중 하나 |
| name | text | 서비스 이름(원장님 자유) |
| description | text, null | 상세 설명(원장님 자유) |
| designer_name | text, null | 디자이너 이름(S-110, #615, 0026, 선택). 매물·시간대 서비스에 올릴 때 복사한다. 비어 있거나 앞뒤 공백 없는 빈 글자 아닌 이름(check `menus_designer_name_check`). 길이는 메뉴 저장 검사가 본다. 같은 사람인지는 `designer_id`로 본다(0039). 메뉴 화면이 목록에서 고르게 바뀐 뒤 다음 마이그레이션에서 지운다(메뉴는 늘 지금 디자이너를 따른다) |
| designer_id | uuid, null → designers | 디자이너(S-414, 0035). 비어 있으면 '정하지 않음'. 같은 샵 디자이너만(복합 외래 키 `menus_shop_designer_fk`). 앱은 이름과 같이 저장한다(연결 33 ①). 메뉴 화면에서는 그 샵의 보이는 디자이너만 목록에서 고르고, 메뉴를 저장하면서 디자이너를 만들지 않는다(설정 > 디자이너에서 먼저 더한다, #933). 메뉴를 고칠 때 지금 디자이너를 그대로 두면 숨긴 디자이너여도 받는다 |
| extra_options | jsonb | 추가 요금 옵션(S-111, #659, 0026). `ExtraOption[]`(`{ id, name, amount, group? }`, 타입은 `src/db/schema/shops.ts`), 기본 `[]`. check `menus_extra_options_check`: 배열이고 10줄(정책 값 `EXTRA_OPTIONS_PER_MENU`) 이하. 이름 30자·묶음 20자·금액 100원~1,000,000원(10원 단위)·같은 이름 막기는 메뉴 저장 검사가 정책 값(`src/server/policy/extra-options.ts`)으로 본다. id는 줄을 만들 때 정하고 고쳐도 바꾸지 않는다 |
| list_price | integer | 정가(원) |
| duration_minutes | integer | 소요 시간(분). 30분 단위(#108, 저장할 때 서버에서 확인) |
| sort_order | integer | |
| hidden_at | timestamptz, null | 숨김(삭제 대신). 숨겨도 이미 올린 매물·예약은 그대로 |
| created_at, updated_at | timestamptz | |

업종별 서비스 종류(코드에서는 정책 설정값, 화면 표시는 한국어):

| 업종 | 서비스 종류 |
| --- | --- |
| `hair` 미용실 | `cut` 커트 · `perm` 펌 · `color` 염색 · `clinic` 클리닉 · `hair_other` 기타 |
| `nail_lash` 네일·속눈썹 | `gel_nail` 젤네일 · `nail_care` 케어 · `pedicure` 페디 · `lash_extension` 속눈썹 연장 · `lash_perm` 속눈썹 펌 · `nail_lash_other` 기타 |

### menu_price_changes — 정가 변경 기록 (A-113, #720 12/6 nnoinn 승인, 0033)

메뉴 정가를 올린 뒤 바로 그 메뉴로 매물을 올리는 할인 부풀리기를 운영자가 확인하는 데 쓴다(🟡 올린 지 7일 안에 그 메뉴로 매물을 올렸으면 의심, 처음에는 표시만 하고 막지 않는다).

| 컬럼 | 타입 | 설명 |
| --- | --- | --- |
| id | uuid PK | |
| menu_id | uuid → menus | |
| previous_list_price | integer | 바꾸기 전 정가 |
| list_price | integer | 바꾼 뒤 정가 |
| created_at | timestamptz | 바꾼 때 |

- `menus.list_price`가 바뀔 때 DB 트리거(`menus_list_price_change`, 함수 `menus_record_list_price_change`)가 저절로 한 줄 남긴다(#720 고를 것 3 (가)). 메뉴를 고치는 길(원장님 메뉴 저장, 나중에 운영자 수정)이 늘어도 빠지지 않는다. 메뉴를 처음 만들 때, 다른 칸만 고칠 때, 같은 정가로 저장할 때는 남기지 않는다.
- check `menu_price_changes_price_check`: 두 값은 0보다 크고 서로 다르다.
- 인덱스 `(menu_id, created_at)`. 바꾼 원장님은 칸을 두지 않는다(샵과 원장님이 1:1이라 메뉴의 샵으로 안다). 지우지 않는다.

### shop_reviews — AI 입점 심사 결과 (A-115, #660 12/7 nnoinn 승인, 0034)

입점 신청(다시 신청 포함) 한 번에 한 줄 남긴다(#660 고를 것 1 (가)). 다시 신청해도 지난 심사가 남아서 "반려된 적이 있는 샵이 다시 신청함"을 볼 때도 쓴다. 신청을 저장한 뒤 서버가 한 번 심사하고 다시 돌리지 않는다. 줄이 없으면(중간에 서버가 멈춤) 운영자 화면에 "AI 확인 안 됨"으로 보이고 운영자가 처리한다.

| 컬럼 | 타입 | 설명 |
| --- | --- | --- |
| id | uuid PK | |
| shop_id | uuid → shops | 심사한 샵 |
| applied_at | timestamptz | 이 심사가 본 신청 시각(그때의 `shops.applied_at`) |
| result | text | `auto_approved`(자동 승인) / `needs_admin`(운영자 확인 필요) |
| read_values | jsonb, null | AI가 등록증에서 읽은 값: 사업자등록번호·상호·대표자·개업일자·사업장 주소·업태·종목(`businessRegistrationNumber`·`businessName`·`representativeName`·`openedOn`·`address`·`businessType`·`businessItem`). 못 읽은 값은 null. AI가 실패했거나 부르지 않았거나 탈퇴 정리로 지웠으면 비어 있다 |
| issues | jsonb, 기본 `[]` | 걸린 이유 목록 `{ code, applied?, document?, count? }`(코드, 원장님이 적은 값, 등록증 값, 같은 번호 샵 수처럼 셀 수 있는 것) |
| model | text, null | 읽은 모델. AI를 부르지 않았으면(키 없음·한도) 비어 있다 |
| checked_at | timestamptz | 확인을 끝낸 시각 |
| erased_at | timestamptz, null | 탈퇴 정리(#154)로 읽은 값을 지운 시각 |

- AI가 실패하거나 한도에 걸린 것은 결과 값이 아니라 걸린 이유 한 줄(`ai_failed`·`ai_limit`·`doc_unreadable`)이라 운영자 확인으로 넘어간다. AI가 실패해도 나머지(같은 번호 샵, 서비스 지역, 반려 이력 등)는 확인해서 같이 보여 준다.
- 걸린 이유 코드는 서버 코드에 두고(종류가 늘 수 있다) DB는 배열인지만 본다. 예: `number_mismatch`, `business_name_mismatch`, `representative_mismatch`, `opened_on_mismatch`, `address_mismatch`, `category_not_allowed`, `category_mismatch`, `doc_unreadable`, `resident_number_not_masked`, `resident_number_unchecked`, `nts_unavailable`, `ai_failed`, `ai_limit`, `same_business_shops`, `owner_fault_history`, `previously_rejected`, `outside_service_area`.
- check: `shop_reviews_result_check`(결과 두 값), `shop_reviews_issues_check`(걸린 이유는 배열), `shop_reviews_result_issues_check`(자동 승인 ⇔ 걸린 이유가 빈 목록), `shop_reviews_read_values_check`(읽은 값은 객체이고 있으면 모델도 있다), `shop_reviews_erased_check`(지웠으면 읽은 값이 비어 있다).
- unique `(shop_id, applied_at)`: 같은 신청을 두 번 심사하지 않는다. 인덱스 `(result, checked_at)`: 운영자 입점 심사 목록의 'AI 자동 승인만 보기'.
- 국세청 결과는 `shops.nts_check`·`nts_checked_at`(0022)을 그대로 읽는다. 운영자가 AI보다 먼저 승인·반려했거나 그 사이 다시 신청했으면 줄은 남기되 자동 승인은 하지 않는다.
- 자동 승인은 운영자 승인과 같은 트랜잭션에서 `shops.status = 'approved'`, `reviewed_at`을 채우고 `reviewed_by`는 비운다. 운영자 작업 기록에 처리한 운영자 없이 `shop.auto_approve`로 남긴다(`admin_actions`, #660 고를 것 2 (가)).
- 탈퇴 30일 뒤 정리(#154)에서 등록증 파일을 지울 때 `read_values`를 비우고 `issues`는 코드만 남긴 뒤 `erased_at`을 채운다. 코드만 남기는 것은 AI가 무엇에 자주 걸리는지 통계에 쓰려는 것이고 코드에는 개인정보가 없다.

### business_doc_waits — 등록증 가리기 대기 (A-115, #907 12/19 nnoinn 승인, 0042)

주민등록번호 뒷자리를 아직 확인하지 못한 새 등록증이 샵마다 한 줄이다. 새 등록증을 다시 올리면 같은 줄을 새 파일로 바꾸므로 대기 파일은 마지막에 올린 하나뿐이다. 가리기를 마치거나 가릴 것이 없는 새 등록증을 저장하면 줄을 지운다.

| 컬럼 | 타입 | 설명 |
| --- | --- | --- |
| shop_id | uuid PK → shops | 샵을 지우면 같이 지운다(시드·테스트 정리만 지운다) |
| path | text, null | 가리기 전 원본의 경로(비공개 버킷 `business-docs`). 원본을 지우면 비운다 |
| reason | text | 기다리는 이유: `reviewing`(입점 신청 직후, AI 심사 전) / `ai_limit`(등록증 한도) / `ai_unavailable`(AI 오류·과부하·시간 초과) |
| uploaded_at | timestamptz | 대기로 받은 시각. 7일과 다시 하는 간격을 여기서부터 센다 |
| attempts | integer, 기본 0 | 정기 작업이 다시 해 본 횟수 |
| next_try_at | timestamptz, null | 다음에 다시 할 시각. 그만뒀으면 비어 있다 |
| gave_up_at | timestamptz, null | 끝내 가리지 못해 원본을 지운 시각. 비어 있으면 대기 중이다 |
| created_at, updated_at | timestamptz | |

- `shops.business_doc_path`와 같이 쓴다. 승인 전(`pending`·`rejected`) 샵은 두 경로가 같다. 같으면 아직 가리지 않은 파일이라 누구도 열지 못하고 승인도 막는다. 승인된 샵은 `shops`에 예전 등록증을 그대로 두고, 가린 뒤에 새 경로로 바꾼다.
- 다시 하는 간격은 **올린 시각(`uploaded_at`)부터** 1시간·6시간·1일·3일·5일이다(🟡 모두 5번). 앞 시도부터 세면 마지막 시도가 7일을 넘는다.
- 그만둔 줄(`gave_up_at`)은 지우지 않고 남겨서 원장님 화면의 다시 발급 안내에 쓴다.
- check: 이유는 세 값 중 하나(`business_doc_waits_reason_check`), 횟수는 0 이상(`business_doc_waits_attempts_check`), 대기 중 ⇔ 원본 경로 있음 ⇔ 다음에 할 시각 있음(`business_doc_waits_state_check`). 부분 인덱스 `(next_try_at)`: 정기 작업이 때가 된 대기 파일을 찾는다.

---

## 3. 매물

### slots — 매물

| 컬럼 | 타입 | 설명 |
| --- | --- | --- |
| id | uuid PK | |
| shop_id | uuid → shops | |
| menu_id | uuid → menus | 어떤 메뉴로 만들었는지 |
| service_type | text | 등록 당시 값 |
| menu_name | text | 등록 당시 값 |
| menu_description | text, null | 등록 당시 값 |
| designer_name | text, null | 등록 당시 메뉴의 디자이너 이름(S-110, 0026). 시간대 안에서 손님이 만든 칸은 고른 서비스 줄(`slot_window_menus`)의 값. 비어 있거나 앞뒤 공백 없는 빈 글자 아닌 이름(check `slots_designer_name_check`). 올릴 때 이름을 남기는 칸이고, 디자이너 이름을 바꾸면 판매 전 매물만 같이 바뀐다(DESIGNER-04). 같은 시간 예약으로 마감된 매물은 다시 열 때 지금 이름으로 바꾼다. 같은 시간 매물 묶음은 `designer_id`로 본다(0039) |
| designer_id | uuid, null → designers | 디자이너(S-414, 0035). 비어 있으면 '정하지 않음'. 같은 샵 디자이너만(복합 외래 키 `slots_shop_designer_fk`). 올릴 때 메뉴에서, 손님이 만든 칸은 시간대 서비스에서 이름과 같이 복사한다. 같은 시간 매물 묶음은 이 값으로 본다(0039) |
| extra_options | jsonb | 등록 당시 메뉴의 추가 요금 옵션(S-111, 0026, 기본 `[]`, check `slots_extra_options_check`). 시간대 안에서 손님이 만든 칸은 고른 서비스 줄의 값. 메뉴를 고쳐도 그대로다 |
| list_price | integer | 등록 당시 정가 |
| duration_minutes | integer | 등록 당시 소요 시간 |
| discount_rate | integer | 10/20/30/40/50 중 하나(정책 설정값, `check`로 10~50) |
| sale_price | integer | 할인가 = 정가 × (1 − 할인율) 그대로(올림 없음, 원 미만이 생기면 버림). 서버가 계산해서 저장(정렬·필터용) |
| new_customer_only | boolean, 기본 false | 신규 고객 전용 |
| start_at | timestamptz | 서비스 시작. 30분 단위(#108, 저장할 때 서버에서 확인) |
| end_at | timestamptz | 서비스 끝 = 시작 + 소요 시간 |
| publish_at | timestamptz | 게시 시각. 시작 48시간 전보다 이르면 그때까지 '게시예정' |
| status | text | 저장된 상태(아래) |
| hold_customer_id | uuid, null → customers | 10분 홀딩한 고객 |
| hold_expires_at | timestamptz, null | 홀딩 만료 시각 |
| closed_at | timestamptz, null | 원장님이 직접 마감한 시각 |
| close_reason | text, null | `other_channel`(다른 곳 예약) / `mistake`(잘못 올림) / `other`(기타) / `hold_released`(결제 없이 홀딩 끝남: 손님이 시간대 안에 만든 칸을 결제 없이 비움. 원장님이 고르는 사유가 아니고, 원장님 대시보드·예약 현황·운영자 목록·통계에서는 뺀다, #308 ④) / `admin`(운영자 마감: 운영자가 문제 매물을 강제 마감. 원장님이 고르는 사유가 아니다. 운영자가 쓴 사유는 `admin_actions` `slot.force_close`에 남는다, #373 ④ #433) / `account_withdrawal`(계정 탈퇴로 일괄 마감: 원장님이 탈퇴할 때 판매 전 매물·시간대를 한꺼번에 마감. 원장님이 고르는 사유가 아니다, #154) / `same_time_booked`(같은 시간 예약: 같은 묶음의 다른 매물이 예약돼서 저절로 마감. 원장님이 고르는 사유가 아니다. 손님 취소면 저절로, 원장님 사정 취소면 [다시 열기]로 다시 연다. 판매율 분모에서 뺀다, S-110 #615, 0026) / `designer_hidden`(디자이너 숨김: 디자이너를 숨기면서 [모두 마감]을 골라 그 디자이너의 판매 전 매물을 한꺼번에 마감. 원장님이 고르는 사유가 아니다, S-414 #793, 0039) |
| admin_close_code | text, null | 운영자 마감일 때 원장님에게 보여 줄 사유 코드(#489): `listing_mismatch` / `user_inquiry` / `owner_request` / `other`. check: `close_reason`이 `admin`일 때만, 그때는 꼭 채운다. 0021 전 운영자 마감은 `other` |
| reopened_at | timestamptz, null | 같은 시간 예약(`same_time_booked`)으로 마감됐다가 다시 열린 마지막 시각(#750, 12/11, 0036). 다시 열 때(`reopenSameTimeSlots`: 원장님 [다시 열기], 손님 취소·합의 후 취소·운영자 취소·무효) 남기고, 다시 닫혀도 지우지 않는다. 조건 알림(C-604)은 게시 시각과 이 시각 중 늦은 것을 게시 시각처럼 본다. 시간대는 닫혔다 열리지 않아서 이 칸이 없다 |
| relisted_from_slot_id | uuid, null → slots | 재등록(S-408)으로 만든 매물이면 원래 매물 |
| window_id | uuid, null → slot_windows | 시간대 매물 안에서 고객이 [예약하기]로 만든 매물이면 그 시간대(#308). 한 시술 매물은 비어 있다 |
| created_by | uuid → profiles | 등록한 사람 |
| created_at, updated_at | timestamptz | |

**저장 상태와 화면 상태.** DB에는 일이 일어날 때만 상태를 바꿔 저장하고, 시간이 지나서 바뀌는 상태는 조회할 때 계산한다(X-301, X-302). 계산은 정민석의 `src/features/slot-status/` 함수 하나로 한다(연결 #16).

| 저장 값 | 바뀌는 때 | 화면 상태 |
| --- | --- | --- |
| `scheduled` | 등록(게시 시각 전) | 게시예정. `publish_at`이 지났으면 **게시중**으로 계산 |
| `published` | 등록(바로 게시) | 게시중. `start_at`이 지났으면 **마감**으로 계산 |
| `reserved` | 결제 확정 | 예약됨. 시작이 지나도 방문·노쇼 처리 전까지 예약됨 |
| `closed` | 원장님 직접 마감 | 마감 |
| `cancelled` | 예약 취소(고객·원장님 귀책·자동) | 취소 |
| `completed` | 방문·노쇼 처리 | 완료(노쇼 여부는 예약에 기록) |

**홀딩.** "저장 상태가 게시중으로 계산되고, 홀딩이 없거나 `hold_expires_at`이 지난 경우에만" 홀딩을 거는 업데이트 한 번으로 처리한다(동시에 눌러도 한 명만 성공). 한 고객이 동시에 1개만 홀딩하도록 서버에서 확인한다. 만료된 홀딩은 시각 비교로 무시한다.

**같은 시간 매물(S-110, 0028, #615. 판단은 0039부터 디자이너).** 0002의 겹침 제약(`slots_no_overlap`, S-209)은 0028에서 뺐다. 같은 샵에 시간이 겹치는 매물을 여러 개 둘 수 있고, "같은 묶음"(같은 샵·겹치는 시간·`designer_id`가 같거나 한쪽이라도 비어 있음)끼리 예약할 때 연동한다(`src/server/slots/same-time.ts`).

| 막는 것 | 어떻게 | 오류 이름 |
| --- | --- | --- |
| 같은 서비스·같은 시작 시각의 한 시술 매물(`window_id` 없음, `scheduled`·`published`·`reserved`) | unique 인덱스 | `slots_same_menu_start_unique`(원장님 화면 "같은 서비스를 같은 시각에 이미 올렸어요") |
| 같은 묶음의 예약은 하나만: 예약됨이 되는 매물과 판매 전 한 시술 매물이 같은 묶음의 예약된 매물과 겹침 | 트리거(같은 샵 줄을 먼저 잠근다) | `slots_same_time_reserved`(원장님 화면 "이미 예약이 있는 시간") |

마감·취소·완료 매물은 빠지므로, 같은 시간에 다시 올리거나 재등록할 수 있다. 홀딩과 결제 확정도 같은 샵 줄을 잠그고 같은 묶음을 본다.

### slot_hold_logs — 홀딩 기록 (X-305, #720 12/6 nnoinn 승인, 0033)

[예약하기] 전환율(A-106)을 재려고 홀딩마다 한 줄을 남긴다. 누가 했는지는 남기지 않는다.

| 컬럼 | 타입 | 설명 |
| --- | --- | --- |
| id | uuid PK | |
| slot_id | uuid → slots | 홀딩한 매물. 시간대에서 고르면 그때 만든 칸 |
| window_id | uuid, null → slot_windows | 시간대에서 시작했으면 그 시간대 |
| started_at | timestamptz | 홀딩한 때 |
| expires_at | timestamptz | 그때의 홀딩 끝 시각(정책 10분이 바뀌어도 그때 값으로 센다) |
| ended_at | timestamptz, null | 결제·그만둠으로 끝난 때 |
| end_reason | text, null | `paid`(결제) / `released`(그만둠, 탈퇴로 풀린 것 포함) |

- check: `end_reason`은 두 값 중 하나(`slot_hold_logs_end_reason_check`), `ended_at`과 `end_reason`은 같이 차거나 같이 빈다(`slot_hold_logs_ended_check`), `expires_at > started_at`(`slot_hold_logs_expires_check`).
- 시간이 다 돼 끝난 홀딩은 줄을 고치지 않고 계산한다: 끝나지 않았고 `expires_at`이 지난 줄(#720 고를 것 1 (가)).
- 같은 손님이 같은 매물을 다시 누르면 그 홀딩을 그대로 돌려주고 줄을 더하지 않는다. 결제 확정·그만둠은 그 매물의 가장 최근 끝나지 않은 줄을 채운다(한 매물에 살아 있는 홀딩은 하나).
- 인덱스: `(started_at)` 기간별 세기, `(slot_id, started_at)` 끝낼 줄 찾기. 지우지 않는다. 시드 초기화는 매물보다 먼저 지운다.

### slot_windows — 시간대 매물 (#308, 11/10·11/11 결정)

S-201의 두 번째 등록 방식이다. 원장님이 세로 시간표에서 켠 칸이 이어진 묶음 하나가 한 줄이다(10:00~12:00과 13:00~18:00을 켜면 두 줄, 서비스·할인율은 같다). 고객이 [예약하기]를 누르면 고른 서비스·시작 시각으로 `slots` 한 칸을 만들어(`window_id`) 홀딩하고, 그 뒤 결제·예약·취소·환불·정산·노쇼는 지금 매물 흐름 그대로다. 나중에 한 시술 매물을 시간대로 합칠 수 있게, 서비스 하나에 시간대 길이 = 소요 시간인 경우도 담는다(서비스 개수 조건이 없다).

| 컬럼 | 타입 | 설명 |
| --- | --- | --- |
| id | uuid PK | |
| shop_id | uuid → shops | |
| start_at | timestamptz | 시간대 시작. 30분 단위(저장할 때 서버에서 확인) |
| end_at | timestamptz | 시간대 끝. 예약은 이 시각을 넘을 수 없다 |
| publish_at | timestamptz | 게시 시각. 시간대 시작 48시간 전보다 이르면 그때까지 '게시예정'(미리 올리기는 14일 안) |
| status | text | `scheduled`(게시예정) / `published`(게시중) / `closed`(마감). 시간이 지나서 마감되는 것은 조회할 때 계산한다 |
| new_customer_only | boolean, 기본 false | 시간대 전체에 켠다. 안에서 만든 매물도 같은 값 |
| closed_at | timestamptz, null | 원장님이 직접 마감한 시각 |
| close_reason | text, null | 매물과 같은 사유(`other_channel` / `mistake` / `other` / `hold_released` / `admin` / `account_withdrawal` / `same_time_booked` / `designer_hidden`) |
| admin_close_code | text, null | 매물과 같다(운영자 마감일 때 원장님에게 보여 줄 사유 코드, #489) |
| created_by | uuid → profiles | 올린 사람 |
| created_at, updated_at | timestamptz | |

- 한 고객이 예약해도 남은 시간은 계속 판다. 남은 빈 시간에 들어가는 서비스가 없거나, 마감하거나, 시간이 지나면 목록에서 내린다(조회할 때 계산)
- 안의 예약이 취소되면 그 시간은 저절로 다시 열린다(안에서 만든 매물이 '취소'가 되어 겹침 제약에서 빠진다). 홀딩이 결제 없이 끝난 매물이 시간을 막지 않게 비우는 방법은 함수 PR에서 정한다

### slot_window_menus — 시간대에 올린 서비스

| 컬럼 | 타입 | 설명 |
| --- | --- | --- |
| id | uuid PK | |
| window_id | uuid → slot_windows | |
| menu_id | uuid → menus | unique(`window_id`, `menu_id`): 한 시간대에 같은 메뉴는 한 번 |
| service_type, menu_name, menu_description, list_price, duration_minutes | | 올릴 때 값(매물처럼 나중에 메뉴를 고쳐도 그대로) |
| designer_name | text, null | 올릴 때 메뉴의 디자이너 이름(S-110, 0026). 시간대 하나에 여러 디자이너의 서비스를 담고, 고를 수 있는 시작 시각은 서비스마다 그 디자이너(`designer_id`) 기준이다(11/29). 비어 있거나 앞뒤 공백 없는 빈 글자 아닌 이름(check `slot_window_menus_designer_name_check`) |
| designer_id | uuid, null → designers | 디자이너(S-414, 0035). 비어 있으면 '정하지 않음'. 올릴 때 메뉴에서 이름과 같이 복사한다. 같은 샵 디자이너인지는 저장 함수가 본다(그 샵 메뉴의 값만 복사한다) |
| extra_options | jsonb | 올릴 때 메뉴의 추가 요금 옵션(S-111, 0026, 기본 `[]`, check `slot_window_menus_extra_options_check`) |
| discount_rate | integer | 서비스마다 10/20/30/40/50 중 하나(`check`로 10~50) |
| sale_price | integer | 할인가 = 정가 × (1 − 할인율), 원 미만 버림. 서버가 계산해서 저장 |
| created_at | timestamptz | |

"마지막에 올린 설정"은 따로 표를 두지 않고, 그 샵이 마지막으로 올린 시간대의 서비스·할인율을 읽는다.

**시간 겹침 막기(0011 → 0028, S-110).** 0011의 시간대끼리 EXCLUDE와 매물·시간대 사이 트리거 두 개는 0028에서 바꿨다.

| 무엇끼리 | 어떻게 | 오류 이름 |
| --- | --- | --- |
| 같은 디자이너(`designer_id`, '정하지 않음' 서비스 포함)가 든 게시예정·게시중 시간대끼리 | 트리거(서비스 줄을 넣을 때·시간대의 시간·상태를 바꿀 때, 같은 샵 줄을 잠근다) | `slot_windows_no_overlap`(원장님 화면 연결 그대로) |
| 한 시술 매물과 시간대 | 막지 않는다(예약할 때 연동) | |
| 시간대 안에서 만든 매물끼리 | 시간대 계산과 시간대 홀딩의 샵 줄 잠금이 막고, 예약됨이 될 때 `slots_same_time_reserved`가 마지막으로 막는다 | `slots_same_time_reserved` |

### slot_window_blocks — 시간대 부분 마감 (S-210, #616·#707, 12/2 nnoinn 승인, 0029)

원장님이 시간대 안의 일부 시간을 '다른 곳 예약'으로 막은 기록이다. 한 줄 = 시간대 하나 × 디자이너 하나 × 이어진 시간 하나.

| 컬럼 | 타입 | 설명 |
| --- | --- | --- |
| id | uuid PK | |
| window_id | uuid → slot_windows | 막은 시간대(인덱스 `slot_window_blocks_window_id_idx`) |
| designer_name | text, null | 막을 때 그 디자이너의 이름을 남긴다. 비우면 [전체]다. 디자이너를 숨기며 [모두 마감]하면(S-414) 다른 디자이너의 서비스가 같이 든 시간대에 숨긴 디자이너의 시간을 처음부터 끝까지 막는 줄이 남는다. check `slot_window_blocks_designer_name_check`(메뉴·매물과 같은 규칙) |
| designer_id | uuid, null → designers | 디자이너(S-414, 0035). 비우면 그 시간대의 모든 서비스를 막고([전체]), 있으면 그 디자이너의 서비스와 '정하지 않음' 서비스를 막는다(S-110 묶음 규칙, 0039). 같은 샵 디자이너인지는 저장 함수가 본다 |
| start_at, end_at | timestamptz | 막은 시간. check `slot_window_blocks_time_order_check`(끝 > 시작) |
| created_by | uuid → profiles | 마감한 원장님 |
| created_at | timestamptz | 마감 기록 시각 |

- 같은 시간을 두 번 막아도 받는다. 고를 수 있는 시각을 계산할 때 합쳐서 본다.
- 부분 마감할 때 있던 시간대에만 남긴다. 나중에 올린 시간대에는 영향이 없다(#707 🟡).
- 되돌리기가 없어서 고치거나 지우지 않는다(`updated_at` 없음, #707 🟡). 사유는 늘 '다른 곳 예약'이라 칸을 두지 않는다.
- 시간대 시작~끝 안인지, 30분 단위인지, 판매 전 시간대인지는 두 표를 같이 봐야 해서 저장 함수(정민석 `partialClose`)가 본다.
- 부분 마감은 시간대 홀딩(`acquireWindowHold`)과 같이 샵 줄을 먼저 잠그고 넣는다. 홀딩이 먼저면 그 칸은 남고, 막기가 먼저면 홀딩할 때 `TIME_TAKEN`이다.
- 반영: 서비스마다 고를 수 있는 시각(손님 목록·상세, [예약하기] 서버 확인, 운영자·원장님 화면의 다 참)에서 그 시간대에 막은 시간을 같은 묶음 규칙으로 뺀다(`readWindowBlocks`). 계정 이력(#374)에 막은 줄마다 "시간대 일부 마감" 줄이 남는다. 판매율(A-106)은 지표 함수를 만들 때 그 디자이너 몫만 뺀다.

---

## 4. 결제·예약

### orders — 주문(결제 한 건)

| 컬럼 | 타입 | 설명 |
| --- | --- | --- |
| id | uuid PK | |
| payment_id | text, unique | 포트원에 넘기는 우리 결제 번호 |
| slot_id | uuid → slots | |
| customer_id | uuid → customers | |
| sale_price | integer | 매물 할인가(당시 값) |
| extra_options | jsonb, 기본 `[]` | 손님이 고른 추가 요금 옵션(S-111 ②, #659, 0033). 결제를 시작할 때 매물(`slots.extra_options`)의 줄을 그대로 복사해서(id·이름·금액·묶음), 나중에 원장님이 메뉴·매물을 고쳐도 그대로다. check `orders_extra_options_check`: 메뉴·매물과 같이 배열이고 10줄 이하. 고른 id가 매물 옵션인지, 겹치지 않는지, 같은 묶음에서 하나만인지는 결제 시작 함수가 본다 |
| options_amount | integer, 기본 0 | 고른 옵션 금액 합(할인 없는 정가, S-111 ②, 0033). check `orders_options_amount_check`: 0 이상. 예약 금액 = `sale_price + options_amount` |
| coupon_id | uuid, null → coupons | |
| coupon_amount | integer, 기본 0 | 쿠폰으로 뺀 금액(예약 금액까지만) |
| amount | integer | 실제 결제액 = 예약 금액(할인가 + 옵션 금액) − 쿠폰. 포트원 검증 기준 |
| refund_policy_version | text | 고객이 동의한 환불 규정 버전(C-402) |
| refund_policy_agreed_at | timestamptz | 결제 버튼 위 환불 규정 필수 동의를 누른 시각. 환불 분쟁 때 증거로 쓴다 |
| booker_info_version | text | 고객이 동의한 예약자 정보 제공 동의 문구 버전(C-402, 동의 문구 3-1장). 10/28 추가, 결제 함수 때 마이그레이션 |
| booker_info_agreed_at | timestamptz | 결제 버튼 위 예약자 정보 제공 필수 동의(샵에 닉네임·휴대폰 번호 제공)를 누른 시각. 동의를 받았다는 증거 |
| booker_name | text, null | 손님이 결제를 시작할 때 적은 예약자 이름(#1248, 0050). 안 바꿨으면 그때의 계정 이름이다. 나중에 계정의 값을 바꿔도 그대로다. 비어 있으면 이 칸을 채우기 전에 만든 주문이라 화면은 계정의 값을 보여 준다(`orderBookerName`, `src/server/payments/booker.ts`). 빈 글자는 막는다(check) |
| booker_phone | text, null | 그때의 예약자 연락처(#1248, 0050). 안 바꿨으면 계정의 연락처다. 읽을 때는 `orderBookerPhone`. 이름 없이 연락처만 있을 수 없다(check) |
| status | text | `pending`(결제 대기) / `paid`(결제 확인) / `confirmed`(예약 확정) / `failed`(실패) / `auto_cancelled`(자동 취소) |
| pg_status | text, null | 포트원에서 받은 결제 상태 |
| pay_method | text, null | 결제 수단 |
| paid_at | timestamptz, null | |
| failure_code | text, null | |
| failure_message | text, null | |
| created_at, updated_at | timestamptz | |

주문 상태를 단계별로 남겨서, 결제는 됐는데 저장이 실패한 경우를 찾아 복구할 수 있게 한다(C-406).

고른 옵션을 예약이 아니라 주문에 두는 이유(#659 ②): 결제 대기 주문부터 금액을 확인해야 하고, 결제창을 닫고 다시 결제하면 새 주문이 생겨 고른 옵션도 주문마다 다를 수 있다. 예약은 `order_id`로 읽는다. 0033 전에 만든 주문은 빈 목록·0이라 예약 금액이 판매가와 같다.

**예약자는 예약이 아니라 주문에 둔다(#1248).** 손님은 예약자를 결제하기 전에 적는데 예약 줄은 결제가 확정된 뒤에 생기고, 결제창을 닫은 뒤에는 웹훅이나 정리 작업이 확정하기 때문이다(고른 옵션과 같다). 예약한 샵에는 이 값을 준다. 예약 화면의 조회는 `customers.name`·`phone` 대신 `orderBookerName`·`orderBookerPhone`을 쓴다. 탈퇴하고 30일 뒤 정리에서 이름은 '탈퇴한 회원'으로 바꾸고 연락처는 비운다.

### reservations — 예약

| 컬럼 | 타입 | 설명 |
| --- | --- | --- |
| id | uuid PK | |
| code | text, unique | 예약번호: 숫자 12자리, 하이픈 없이 저장. 같은 샵의 예정 예약끼리 끝 4자리가 겹치지 않게 만든다(#262, 11/8). 11/8 전에 만든 번호는 영문 대문자+숫자 8자리(0/O·1/I 제외) |
| slot_id | uuid, unique → slots | 매물 하나에 예약 하나(취소되면 재등록은 새 매물) |
| order_id | uuid, unique → orders | |
| customer_id | uuid → customers | |
| status | text | `confirmed`(예정) / `cancelled`(취소) / `completed`(이용 완료) |
| visit_result | text, null | `visited` / `no_show` |
| visit_recorded_at | timestamptz, null | 서비스 시작 이후에만 기록 가능 |
| visit_recorded_by | uuid, null → profiles | |
| cancelled_at | timestamptz, null | |
| cancel_actor | text, null | `customer`(고객 취소) / `owner_fault`(원장님 귀책) / `system`(자동) / `admin`(운영자) / `agreed`(합의 후 취소, X-208) |
| cancel_reason | text, null | |
| hours_before_start_at_cancel | numeric, null | 취소할 때 시작까지 남은 시간. 원장님 귀책 취소 제재 기준을 정할 데이터 |
| voided_at | timestamptz, null | 운영자가 예약을 무효로 한 시각(A-108, #423). 비어 있으면 무효 아님. 화면은 "무효"로 보여 주고 정산은 기준 금액 0으로 뺀다. 돌려줄 돈이 없어도(이미 다 돌려줬거나 쿠폰으로 0원 결제) 무효 기록은 이 칸으로 남는다. 예정 예약을 무효로 하면 `status`는 `cancelled`, `cancel_actor`는 `admin`이고, 이용 완료 예약은 상태와 방문 기록을 그대로 둔다 |
| same_time_reopened_at | timestamptz, null | 같은 시간 예약으로 같이 마감된 매물을 다시 연 시각(S-110, #615, 11/29, 0026). 손님 취소면 취소할 때 저절로 채운다. 원장님 사정 취소(운영자가 대신 처리한 것 포함)면 원장님이 [다시 열기]를 누를 때 채우고, 빈 동안(시작 전까지)은 같이 마감된 매물을 열지 않고 시간대의 그 시간도 그 디자이너에게 막힌 시간으로 본다. 다시 열 것이 없었어도 채운다 |
| rating_prompt_shown_at | timestamptz, null | 끝날 즈음 별점 모달을 띄운 시각(C-508, #720, 0031). 예약마다 한 번만 띄운다(기기가 바뀌어도). 비면 아직 띄우지 않음 |
| new_customer | boolean, null | 결제 확정 때 그 샵 첫 예약인지(X-209, #720, 0033). 아래 X-104와 같은 기준이고 같은 사람(같은 로그인 또는 같은 `identity_hash`)으로 본다. 일반 등급 샵(X-210)의 플랫폼 수수료 5%p 가산에 쓴다(처음에는 꺼 두고 정책 값과 계산·테스트에만 있다, 12/29). 비어 있으면 0033 전에 만든 예약이고 가산하지 않는다(#720 고를 것 2 (가)) |
| fee_grade | text, null | 결제가 확정될 때 그 샵의 수수료 등급(X-210, #1202, 0049). `partner` / `standard` / `excellent` |
| platform_fee_rate | integer, null | 그때의 플랫폼 수수료율(%, 0~100). 정산은 이 비율을 쓰고, 그 뒤 등급이 바뀌거나 끝나도 그대로다. 일반은 비율이 할인율마다 다르고 표가 바뀔 수도 있어서 등급과 비율을 모두 남긴다. 둘은 같이 있거나 같이 비고, 비어 있으면 이 칸을 채우기 전에 만든 예약이라 0%로 본다 |
| skipped_option_ids | text[], 기본 `{}` | 손님에게 돌려준 옵션 id 전부(고른 옵션 중). 원장님이 방문 처리할 때 하지 않았다고 뺀 옵션(S-111 ②, #659, 0033)과, 옵션 환불 신청으로 돌려준 옵션(S-111 ③, #844, 0038. 돌려줄 때 더한다). 고른 옵션 id인지, 겹치지 않는지는 방문 처리·신청 답 함수가 본다 |
| skipped_options_amount | integer, 기본 0 | 돌려준 옵션 금액 합(0038부터 신청으로 돌려준 것 포함). 돌려줄 금액(`refunds` `option_skipped`)과 정산 기준 금액이 이 값을 쓴다 |
| created_at | timestamptz | |

뺀 옵션 check(0033): 금액은 0 이상(`reservations_skipped_options_amount_check`), id와 금액은 같이 비거나 같이 찬다(`reservations_skipped_options_check`, 옵션은 100원 이상이라 뺐으면 금액이 0보다 크다), 뺀 옵션이 있으면 `visit_result = 'visited'`(`reservations_skipped_options_visited_check`, 🟡 노쇼·방문 처리 전에는 뺄 수 없다).

신규 고객 판별(X-104): 고객이 그 샵 매물에 `confirmed` 또는 `completed` 예약이 있으면 "이력 있음"이다. 취소된 예약(위약금만 낸 건 포함)은 이력이 아니다.

### location_use_logs — 위치정보 이용 기록

| 컬럼 | 타입 | 설명 |
| --- | --- | --- |
| id | uuid PK | |
| user_id | uuid, null → profiles | 로그인하지 않았으면 비움 |
| purpose | text | `nearby_search`(내 주변 매물) / `map`(지도) |
| created_at | timestamptz | |

위치 좌표는 저장하지 않고 "언제, 누가, 무엇에 위치를 썼는지"만 남긴다. 위치정보법은 위치정보 이용 사실 확인자료를 자동으로 기록하고 6개월 이상 보관하라고 한다. 위치기반서비스사업 신고 때 기준을 다시 확인한다.

### cron_runs — 예약 작업 실행 기록 (#373 ⑥, #433)

예약 작업(`src/db/cron/*.sql`이 부르는 `src/app/api/cron/*`)이 시작할 때 한 줄을 넣고 끝날 때 결과를 채운다. 운영자 화면이 작업마다 마지막 실행·성공 여부·실패 이유를 보여 주고, 마지막 성공이 오래됐거나 3번 이어서 실패하면 경고한다. pg_cron의 `cron.job_run_details`는 "주소를 불렀다"까지만 알고 테스트 DB에 pg_cron이 없어서 이 표를 따로 둔다. 30일이 지난 기록은 각 작업이 끝날 때 자기 기록을 지운다(11/15 nnoinn).

| 컬럼 | 타입 | 설명 |
| --- | --- | --- |
| id | uuid PK | |
| job | text | `payments-sweep`(결제 정리) / `reminders`(리마인드) / `settlement-batch`(정산 묶기) / `slot-digest`(새 매물 알림) / `weekly-suggest`(주간 매물 권유, S-411, 0027) / `condition-alerts`(조건 알림, 5분마다, C-604 #750, 0032) / `business-doc-waits`(등록증 다시 가리기, 10분마다, A-115 #907, 0042) |
| started_at | timestamptz | 시작 시각 |
| finished_at | timestamptz, null | 끝난 시각. 비어 있으면 도는 중이거나 중간에 멈춘 것 |
| ok | boolean, null | 성공 여부. check: 끝난 시각과 같이 채운다 |
| summary | jsonb, null | 처리 개수(예: `{"checked":3,"confirmed":1}`). 여러 일을 묶은 작업이 일부만 실패하면 실패(ok=false)여도 채우고, 하지 못한 일 자리에는 `{"stepError":"오류 이름과 메시지"}`를 남긴다(#1023) |
| error | text, null | 실패 이유: 오류 이름과 메시지만(값이 들어가는 detail은 남기지 않는다) |

### ai_calls — AI 호출 기록 (연결 30, #660 12/7 nnoinn 승인, 0034)

AI API(Claude)를 실제로 부를 때마다 한 줄 남긴다. 다시 부르기(최대 1번)도 따로 한 줄이다. 키가 없거나 한도에 걸려 부르지 않은 것은 남기지 않는다.

| 컬럼 | 타입 | 설명 |
| --- | --- | --- |
| id | uuid PK | |
| purpose | text | `menu_photo`(메뉴판 사진 읽기, S-109) / `business_doc`(사업자등록증 읽기, A-115) |
| owner_id | uuid → owners | 부르게 한 원장님(메뉴판 읽기, 입점 신청) |
| model | text | 부른 모델 |
| ok | boolean | 성공 여부 |
| error | text, null | 실패 코드(예: `AI_UNREADABLE`, `AI_UNAVAILABLE`). 성공이면 비어 있다 |
| input_tokens·output_tokens | integer, 기본 0 | 쓴 토큰. API 오류로 받지 못하면 0 |
| created_at | timestamptz | 부른 시각 |

- check: `ai_calls_purpose_check`(목적 두 값), `ai_calls_error_check`(실패 ⇔ 실패 코드 있음), `ai_calls_tokens_check`(토큰 0 이상).
- 한도(정책값 `src/server/policy/ai.ts`, 12/7 nnoinn): 모든 원장님 합계 한 달 메뉴판 5,000번·등록증 10,000번(12/17)은 인덱스 `(purpose, created_at)`으로, 원장님 한 명의 메뉴판 하루 20번·한 달 100번과 등록증 한 달 50번은 인덱스 `(owner_id, created_at)`으로 이번 달·오늘(한국 시간) 줄 수를 센다. 동시에 부르면 몇 번 넘을 수 있지만 콘솔의 월 사용 한도(#618)가 한 번 더 막는다.
- 개인정보가 없어서 탈퇴 정리에서 지우지 않는다.

### webhook_events — 포트원 웹훅 수신 기록

| 컬럼 | 타입 | 설명 |
| --- | --- | --- |
| id | uuid PK | |
| webhook_id | text, unique | 같은 웹훅이 여러 번 와도 한 번만 처리 |
| type | text | |
| payload | jsonb | |
| received_at | timestamptz | |
| processed_at | timestamptz, null | |
| result | text, null | |

---

## 5. 환불·쿠폰·패널티

### refunds — 환불 기록

| 컬럼 | 타입 | 설명 |
| --- | --- | --- |
| id | uuid PK | |
| order_id | uuid → orders | |
| reservation_id | uuid, null → reservations | 예약을 만들기 전에 결제를 취소하는 자동 취소(`auto_cancel`, C-406)에서는 비어 있다. 어떤 결제의 환불인지는 `order_id`로 안다(#64) |
| reason | text | `customer_cancel` / `owner_fault` / `auto_cancel` / `admin_exception` / `agreed_cancel`(합의 후 취소: 실제 결제액 × 50%, `band`는 비우고 `penalty_rate` 50) / `void`(예약 무효 A-108: 실제 결제액 중 아직 돌려주지 않은 금액, `band`는 비우고 `penalty_rate` 0, `processed_by`는 처리한 운영자) / `option_skipped`(하지 않은 옵션 돌려주기 S-111 ②, #659, 0033: 뺀 옵션 금액, 🟡 아직 돌려주지 않은 결제액까지만. `band`는 비우고 `penalty_rate`·`penalty_amount` 0) |
| status | text, 기본값 `done` | `requested`(포트원을 부르기 전에 저장한 취소 진행 중) / `done`(끝남) |
| band | text, null | 적용 구간: `over_24h`(30%) / `6h_to_24h`(50%) / `under_6h`(100%) |
| penalty_rate | integer | 적용한 위약금 비율(당시 값) |
| refund_amount | integer | 고객에게 돌려준 금액(실제 결제액 기준) |
| penalty_amount | integer | 남은 금액(위약금) |
| pg_cancellation_id | text, null | 포트원 취소 번호 |
| review_reason | text, null | 운영자 확인이 필요한 이유(포트원이 돌려준 금액이 계산과 다를 때). 비어 있으면 확인할 것 없음 |
| processed_at | timestamptz, null | 진행 중(`requested`)에는 비어 있고, `done`이면 반드시 있다(check) |
| processed_by | uuid, null → profiles | 운영자 처리일 때 |
| option_request_id | uuid, null → option_refund_requests | 옵션 환불 신청으로 돌려준 것이면 그 신청(S-111 ③, 0038). 방문 처리 때 뺀 옵션만 돌려준 것은 비어 있다. check: 채웠으면 사유는 `option_skipped` |
| created_at | timestamptz | 정리 작업이 오래된 진행 중 기록을 찾을 때 쓴다 |

한 예약에 취소 환불 기록(고객 취소·합의 후 취소·원장님 귀책 취소)은 하나만 둔다(unique `refunds_cancel_unique`, #320, #419). 손님이 직접 취소하는 순간 합의 후 취소 동의나 원장님 귀책 취소가 같이 들어와도 환불은 한 번만 나간다.

무효 환불(`void`)은 예약 하나에 하나다(unique `refunds_void_unique`). 고객 취소로 일부 돌려준 예약에도 남은 금액을 한 번 더 돌려줄 수 있어서 취소 환불과 따로 둔다. 진행 중(`requested`) 환불은 이유와 상관없이 예약 하나에 하나만 둔다(unique `refunds_requested_unique`, A-108): 무효와 취소가 동시에 포트원을 부르지 않는다. 진행 중 기록을 넣는 쪽은 어느 unique에 걸려도 넣지 않고 "다른 처리가 진행 중"으로 답한다.

하지 않은 옵션 돌려주기(`option_skipped`) 중 신청 없이 방문 처리 때 돌려준 것은 예약 하나에 하나다(unique `refunds_option_skipped_unique`, 0033, 0038부터 `option_request_id`가 빈 것만). 방문 처리는 한 번이라 뺀 옵션도 한 번에 정한다. 옵션 환불 신청으로 돌려준 것은 신청 하나에 하나다(unique `refunds_option_request_unique`, 0038). 방문 완료 창에서 신청한 옵션과 신청하지 않은 옵션을 같이 빼면 환불은 한 번으로 묶고 그 신청을 남긴다(함수 PR에서 정하고 테스트한다). 진행 중 환불은 예약 하나에 하나라는 규칙(`refunds_requested_unique`)은 그대로라서, 무효와 겹치면 한쪽만 진행한다.

### agreed_cancel_requests — 합의 후 취소 요청 (S-410·C-506·X-208, #320)

원장님이 요청하고 손님이 24시간 안에 앱에서 동의하면 취소된다(11/8 결정). 답을 기다리는 요청은 한 예약에 하나이고, 거절·만료 뒤에는 다시 요청할 수 있다(횟수 제한 없음, 11/10).

| 컬럼 | 타입 | 설명 |
| --- | --- | --- |
| id | uuid PK | |
| reservation_id | uuid → reservations | |
| requested_by | uuid → profiles | 요청한 원장님 |
| reason | text | `style_mismatch`(원하는 시술이 예약한 서비스와 다름) / `customer_declined`(손님이 시술을 원하지 않음) / `other`(기타). 동의 문구 8-1장 |
| reason_text | text, null | 기타일 때 내용(100자까지, 서버에서 확인) |
| status | text | `requested`(답 기다림) / `agreed`(동의) / `declined`(거절) / `expired`(24시간 지남) / `closed`(손님이 답하기 전에 직접 취소했거나 방문·노쇼 처리돼서 끝남) |
| requested_at | timestamptz | 요청한 시각 |
| expires_at | timestamptz | 요청 + 24시간(정책값). 상태를 바꾸기 전이라도 이 시각이 지났으면 만료로 본다 |
| responded_at | timestamptz, null | 동의·거절·만료·끝남을 기록한 시각 |

- 답을 기다리는 요청은 한 예약에 하나: `status = 'requested'`인 줄에만 거는 unique(`reservation_id`)
- 원장님이 다시 요청할 때 만료 시각이 지난 `requested` 요청은 같은 트랜잭션에서 `expired`로 바꾸고 새 요청을 넣는다. 손님이 만료 시각 뒤에 동의해도 막는다(#320 리뷰)
- 손님 환불 = 실제 결제액 × 50%(쓴 쿠폰은 돌려주지 않는다), 원장님 기준 금액 = 판매가 × 50%(정산 줄 `agreed_cancel`). 50%는 정책값 `AGREED_CANCEL_REFUND_RATE`
- 샵별 합의 후 취소 횟수·사유는 이 표를 예약 → 매물 → 샵으로 이어서 센다

### option_refund_requests — 받지 않은 옵션 환불 신청 (S-111 ③, #825, #844 12/13 nnoinn 승인, 0038)

손님이 서비스 시작 뒤 이의제기 접수 기한 안에 받지 않은 옵션을 골라 신청한다. 신청 하나가 한 줄이고, 신청한 옵션과 옵션마다의 결과는 `option_refund_request_items`에 둔다. 손님은 예약에서 알 수 있어서 따로 두지 않는다.

| 컬럼 | 타입 | 설명 |
| --- | --- | --- |
| id | uuid PK | |
| reservation_id | uuid → reservations | 앱은 예약을 지우지 않는다. 시드·테스트 정리가 지울 때 같이 지워진다(ON DELETE CASCADE) |
| status | text, 기본 `pending` | `pending`(원장님 답 기다림) / `admin_review`(24시간 안에 답이 없어 운영자 확인) / `answered`(답함) / `closed`(닫힘: 예약이 무효·합의 후 취소처럼 다른 길로 끝나 같은 트랜잭션에서 닫음) |
| requested_at | timestamptz | 신청 시각 |
| answer_due_at | timestamptz | 원장님 답 기한(신청 + 24시간, 정책값). 넘기는 작업이 이 칸으로 찾는다 |
| escalated_at | timestamptz, null | 운영자 확인으로 넘긴 시각 |
| answered_at, answered_by | timestamptz, uuid → profiles, null | 답한 시각과 계정(원장님, 또는 대신 답한 운영자) |
| reject_reason | text, null | 거절 사유. 거절한 옵션이 하나라도 있을 때만(길이는 저장 함수가 정책값으로 본다). 원장님이 쓴 글이라 탈퇴 정리에서 지우지 않는다 |

- check: 상태 네 값, 기한 > 신청 시각, `answered` ⇔ 답한 시각, 답한 시각 ⇔ 답한 계정(닫힘은 비어 있다), `admin_review`면 넘긴 시각이 있다, 거절 사유는 `answered`에만 빈 글자 없이
- 부분 unique `option_refund_requests_open_unique`: 답을 기다리는(`pending`·`admin_review`) 신청은 예약 하나에 하나
- 인덱스: `(reservation_id, requested_at)` 예약의 가장 최근 신청 읽기, `(answer_due_at)` where `pending` 넘기는 작업, `(escalated_at)` where `admin_review` 운영자 확인 목록
- 신청할 수 있는 예약·옵션인지(고른 옵션 중 아직 돌려주지 않은 것, 거절된 옵션은 다시 신청하지 않음)는 저장 함수가 본다

### option_refund_request_items — 신청한 옵션 (S-111 ③, 0038)

| 컬럼 | 타입 | 설명 |
| --- | --- | --- |
| request_id | uuid → option_refund_requests | 신청이 지워지면 같이 지워진다 |
| option_id | text | `orders.extra_options`의 id. 이름·금액은 주문에 이미 복사돼 있어서 다시 복사하지 않는다 |
| result | text, null | `refunded`(돌려줌) / `rejected`(거절). 비어 있으면 아직 답이 없다(닫힌 신청도 비어 있다) |

- 기본 키 `(request_id, option_id)`: 한 신청에 같은 옵션은 한 번. 결과는 옵션마다 나뉜다(12/11)
- 돌려준 옵션은 `reservations.skipped_option_ids`·`skipped_options_amount`에 더하고, 돈은 `refunds`(`option_skipped`, `option_request_id`)로 돌려준다. 정산 기준 금액은 이미 이 칸을 써서 바꾸지 않는다

### coupons — 쿠폰

| 컬럼 | 타입 | 설명 |
| --- | --- | --- |
| id | uuid PK | |
| customer_id | uuid → customers | |
| amount | integer | 예: 3,000원(정책 설정값) |
| reason | text | 지금은 `owner_fault_compensation`(원장님 귀책 보상)만 쓴다. 초대 쿠폰(C-701, P2)을 만들 때 값을 더한다 |
| source_reservation_id | uuid, null → reservations | 원장님 귀책 보상일 때 원인 예약 |
| issued_at | timestamptz | |
| expires_at | timestamptz | 받은 날(한국 날짜)부터 90일째 되는 날(정책 설정값)의 한국 시간 23:59:59(#931). 예전 쿠폰도 마이그레이션으로 그날 끝까지 늘렸다 |
| used_order_id | uuid, null → orders | 쓴 주문 |
| used_at | timestamptz, null | |
| forfeited_at | timestamptz, null | 고객이 탈퇴해서 없어진 시각(#154). 있으면 되살려도 쓸 수 없다. 운영자 쿠폰 칸에는 "탈퇴로 없어짐". check: 안 쓴 쿠폰(`used_order_id`가 빈 것)만 |

- 고객이 직접 취소하면 쓴 쿠폰은 그대로 "사용됨"으로 둔다(돌려주지 않음)
- 원장님 귀책 취소면 `used_order_id`, `used_at`을 비워서 다시 쓸 수 있게 돌려주고(기한은 원래 그대로, 11/15), 보상 쿠폰을 새로 발급한다
- 원장님 귀책 보상 쿠폰은 원인 예약 하나에 한 장이다(unique `coupons_compensation_unique`: `reason = 'owner_fault_compensation'`인 쿠폰의 `source_reservation_id`, #419). 처리를 다시 해도 두 장이 나가지 않는다

### owner_penalties — 원장님 귀책 취소 패널티

| 컬럼 | 타입 | 설명 |
| --- | --- | --- |
| id | uuid PK | |
| shop_id | uuid → shops | |
| reservation_id | uuid, unique → reservations | 원인 예약 |
| amount | integer | 예: 5,000원(정책 설정값) |
| collected_amount | integer, 기본 0 | 지금까지 걷은 금액 |
| created_at | timestamptz | |
| fully_collected_at | timestamptz, null | 다 걷힌 시각. 비어 있으면 "남은 패널티" |

### penalty_collections — 패널티를 정산에서 뗀 기록

| 컬럼 | 타입 | 설명 |
| --- | --- | --- |
| id | uuid PK | |
| penalty_id | uuid → owner_penalties | |
| settlement_id | uuid → settlements | |
| amount | integer | 이번 정산에서 뗀 금액 |
| created_at | timestamptz | |

---

## 6. 정산

### settlement_items — 거래별 정산 내역 (거래 하나에 한 줄)

정산 줄은 매주 목요일(공휴일이면 다음 영업일) 새벽 묶기 작업이 만든다. 지급일 0시(한국 시간)까지 이의제기 접수 기한이 지났고 확인 중(`open`) 이의제기가 없는 끝난 거래(이용 완료·노쇼·고객 취소·합의 후 취소)를 고르고, 비율은 그날의 정책값을 쓴다. 기준 금액이 0인 거래(원장님 귀책 취소, 운영자 취소 `admin_exception`)는 줄을 만들지 않는다(#353, 11/12). 그 전까지 원장님 정산 내역(S-501)은 같은 계산으로 지급 예정일과 보류를 그때그때 보여준다.

| 컬럼 | 타입 | 설명 |
| --- | --- | --- |
| id | uuid PK | |
| shop_id | uuid → shops | |
| order_id | uuid → orders | unique: 거래 하나에 한 줄. 묶기 작업이 두 번 돌거나 겹쳐 돌아도 같은 거래를 두 번 정산하지 않는다 |
| kind | text | `sale`(이용 완료) / `penalty`(고객 취소 위약금) / `no_show`(노쇼) / `agreed_cancel`(합의 후 취소, 예약 금액 × 50%를 기준 금액으로 고객 취소 위약금과 같은 방식) |
| base_amount | integer | 예약 금액 기준 남은 금액: 이용 완료·노쇼 = 예약 금액, 고객 취소 = 예약 금액 × 위약금 비율(쿠폰과 무관). 예약 금액 = 판매가 + 고른 옵션 − 뺀 옵션(S-111 ②, #659, 0033. 옵션을 고르지 않은 예약은 판매가 그대로). 칸은 바꾸지 않고 기준만 바뀐다. 기댓값은 `docs/settlement-examples.md` 3장 '수수료 면제, 옵션을 고른 예약' |
| fee_rate | integer | 적용한 플랫폼 수수료율(당시 값, %). 런칭 전과 파트너(X-210)는 0 |
| fee_amount | integer | 플랫폼 수수료(원 미만 버림) |
| fee_vat | integer | 수수료 VAT |
| payment_fee_rate | numeric | 원장님에게 받는 결제 수수료율(당시 값, 판매가의 N%) |
| payment_fee | integer | 원장님에게 받는 결제 수수료 = base_amount × payment_fee_rate(원 미만 버림) |
| payment_fee_vat | integer | 결제 수수료 VAT |
| payout_amount | integer | 이 거래로 원장님이 받을 금액 = base_amount − fee_amount − fee_vat − payment_fee − payment_fee_vat |
| pg_fee_actual | integer, null | 실제 PG 수수료(실제 결제액 기준). 투리 손익 계산용, 원장님 정산에는 쓰지 않는다. PG 정산 자료가 와야 아는 값이라 묶을 때는 비워 두고 자료가 오면 채운다 |
| coupon_amount | integer, 기본 0 | 투리가 부담한 쿠폰 금액. 투리 손익 계산용 |
| settlement_id | uuid, null → settlements | 어느 정산에 들어갔는지. 비어 있으면 정산 전 |
| created_at | timestamptz | |

### settlements — 정산(기간별 묶음)

| 컬럼 | 타입 | 설명 |
| --- | --- | --- |
| id | uuid PK | |
| shop_id | uuid → shops | |
| period_start, period_end | date | 샵 하나 × 지급일 하나로 묶는다. `period_end` = 지급일, `period_start` = 그 샵의 직전 지급일 다음 날(첫 정산은 처음 묶이는 거래가 끝난 날). 이의제기로 늦게 들어온 거래는 서비스 날짜가 기간보다 앞설 수 있다(기간은 "이번에 확정된 묶음"이라는 뜻, #353). unique(`shop_id`, `period_start`, `period_end`): 같은 기간을 두 번 묶어 두 번 지급 요청하는 실수를 막는다(#64) |
| item_count | integer | |
| total_base_amount | integer | |
| total_fee_amount | integer | 플랫폼 수수료 + VAT + 결제 수수료 + VAT 합 |
| penalty_deducted | integer | 이번에 뗀 패널티 |
| payout_amount | integer | 최종 지급액. 패널티를 떼고 0원이면 지급 요청 없이 `paid`(지급 완료, `payout_ref` 없음)로 끝내고, 못 뗀 패널티는 다음 정산으로 넘어간다. 원장님 정산 내역(S-501)에는 "패널티로 상계해서 0원"처럼 이유가 보이게 한다(`penalty_deducted`로 안다, #353) |
| status | text | `pending`(지급 전) / `requested`(PG에 지급 요청) / `paid`(지급 완료) / `failed`(지급 실패, 재요청 필요) |
| paid_at | timestamptz, null | |
| payout_ref | text, null | PG 지급대행 요청 번호(결과 확인·재요청용). 투리는 직접 송금하지 않는다(10/12) |
| memo | text, null | |
| created_at | timestamptz | |

### settlement_holds — 정산 보류 (#373 ②, #433)

이의제기가 아닌 이유(예: 원장님 계좌 확인 필요)로 거래 하나나 샵 전체의 정산을 운영자가 멈추고 푼다. 아직 정산에 묶이지 않은 거래·샵만 멈추고(이미 묶인 정산은 지급 요청 A-105에서 막는다), 정산 묶기는 풀리지 않은 보류가 있는 거래·샵을 뺀다. 원장님 화면에는 "운영자 확인 중"과 운영자가 목록에서 고른 사유(`reason_code`, #489)만 보이고, 운영자가 쓴 사유는 숨긴다(11/15 nnoinn, 11/17 #489). 지난 보류도 지우지 않고 남기고, 운영자 처리 기록(`settlement.hold`·`settlement.release`)에도 같이 남긴다.

| 컬럼 | 타입 | 설명 |
| --- | --- | --- |
| id | uuid PK | |
| reservation_id | uuid, null → reservations | 거래 하나를 멈출 때 |
| shop_id | uuid, null → shops | 샵 전체를 멈출 때. check: 거래와 샵 중 하나만 채운다 |
| reason | text | 보류 사유(운영자만 본다) |
| reason_code | text | 원장님에게 보여 줄 사유 코드(#489): `user_inquiry` / `payment_check` / `payout_info_check` / `owner_request` / `other`. 거래 보류와 샵 전체 보류가 같이 있으면 원장님에게는 거래 보류의 코드를 보여 준다. 0021 전에 건 보류는 `other` |
| held_by | uuid → profiles | 건 운영자 |
| held_at | timestamptz | 건 시각 |
| released_by | uuid, null → profiles | 푼 운영자 |
| released_at | timestamptz, null | 푼 시각. 비어 있으면 보류 중 |
| release_memo | text, null | 푼 메모. check: 푼 운영자·시각·메모는 셋 다 비거나 셋 다 채운다 |
| created_at | timestamptz | |

---

## 7. 알림·관심

### push_subscriptions — 웹 푸시 구독

| 컬럼 | 타입 | 설명 |
| --- | --- | --- |
| id | uuid PK | |
| user_id | uuid → profiles | |
| account_type | text | `customer` / `owner`. 어느 계정의 알림을 받는지 |
| endpoint | text | 브라우저가 기기마다 주는 구독 주소. unique(`endpoint`, `account_type`): 한 기기에 고객·원장님 구독이 하나씩 있을 수 있다(11/1 결정, #131) |
| p256dh | text | |
| auth | text | |
| user_agent | text, null | 기기 정보 |
| created_at | timestamptz | |

### notifications — 알림 기록·알림함

받는 계정마다 알림을 늘 한 줄 남기고(푸시 알림을 켠 기기가 없어도), 알림함(오른쪽 위 종)에 최근 90일(정책 값 `NOTIFICATION_INBOX_DAYS`)을 보여 준다. 90일이 지난 알림은 매일 오후 1시 새 매물 알림 작업이 끝날 때 지운다(`deleteExpiredNotifications`, 개인정보를 오래 두지 않게). 화면 안내(투리를 보고 있을 때 위 가운데 5초)는 1분마다 새 알림을 확인해서 띄운다(#371, 11/13 nnoinn).

| 컬럼 | 타입 | 설명 |
| --- | --- | --- |
| id | uuid PK | |
| user_id | uuid → profiles | 받는 사람 |
| account_type | text | |
| event | text | 예: `reservation.confirmed`, `reservation.reminder`, `shop.approved` |
| channel | text | `web_push`(앱 단계에서 `app_push` 추가) |
| dedupe_key | text | 같은 알림을 두 번 보내지 않게. 예: `reminder:15m:예약ID`. 받는 계정마다 막는다(unique `(dedupe_key, user_id, account_type)`, 0037): 디자이너·원장님·매니저가 같은 키로 한 줄씩 받는다(S-415, #793 고를 것 3 (가)) |
| payload | jsonb | 알림함에 보이는 `{ title, body, url }`(url은 누르면 열 투리 안 주소). 조건 알림 아침 모음(`condition_alert.morning`)은 담긴 매물·시간대 id를 `itemIds`로 같이 남긴다(모음으로 받은 매물이 다시 열려도 또 보내지 않게, #750 12/11). 예약 리마인드는 푸시가 소용없어지는 시각을 `expiresAt`으로 같이 남긴다(때가 지난 리마인드를 보내지 않게, #1023 서-10) |
| status | text | 푸시 알림 보낸 결과. `sent` / `failed` / `no_device`(푸시 알림을 켠 기기가 없어서 보내지 않음. 알림함에는 남는다) / `inbox_only`(처음부터 푸시를 보내지 않는 알림. 공지 A-107, 0025. 알림 확인 화면과 [다시 보내기]에 올라가지 않는다) |
| error | text, null | |
| read_at | timestamptz, null | 알림함에서 읽은 시각. 비어 있으면 안 읽음(종의 숫자) |
| created_at | timestamptz | |

인덱스 `notifications_inbox_idx`(user_id, account_type, created_at, id): 알림함 목록(최근 순)과 안 읽은 수를 찾는다.

부분 인덱스 `notifications_push_queue_idx`(created_at, id) where status = `failed` and error like `queued:%`(0047, #1113): 차례를 기다리는 푸시를 먼저 저장한 것부터 꺼낸다(NOTI-25). 기다리는 줄만 담아서 다 보내면 빈다. `queued:`가 코드의 `QUEUED_PREFIX`와 달라지면 DB가 이 인덱스를 쓰지 않으므로, 바꿀 때는 마이그레이션도 같이 올린다(테스트가 지킨다).

### interest_areas — 관심 동네

| 컬럼 | 타입 | 설명 |
| --- | --- | --- |
| id | uuid PK | |
| customer_id | uuid → customers | |
| sigungu_code | text | |
| created_at | timestamptz | |

`(customer_id, sigungu_code)` unique. 고객의 현재 위치와 고른 동네는 DB에 저장하지 않는다(브라우저 쿠키, #19 D9).

### favorites — 팔로우한 샵 (C-209, C-211)

화면 이름은 3단계에서 '찜'이 '관심'으로 바뀌었고(C-211), 표 이름은 그대로 둔다(#616).

| 컬럼 | 타입 | 설명 |
| --- | --- | --- |
| id | uuid PK | |
| customer_id | uuid → customers | |
| shop_id | uuid → shops | |
| created_at | timestamptz | |

`(customer_id, shop_id)` unique. 고객이 탈퇴하면 지운다(#154).

### slot_interests — 관심 매물 (C-211, #616, 0024)

| 컬럼 | 타입 | 설명 |
| --- | --- | --- |
| id | uuid PK | |
| customer_id | uuid → customers | 관심 표시한 고객 계정 |
| slot_id | uuid → slots, null | 한 시술 매물 |
| window_id | uuid → slot_windows, null | 시간대 매물 |
| created_at | timestamptz | 관심 표시한 때(관심 화면 목록 순서) |

- `slot_id`와 `window_id` 중 하나만 채운다(check `slot_interests_target_check`). 매물 목록에 한 시술 매물 카드와 시간대 카드가 따로 있어서다.
- `(customer_id, slot_id)`, `(customer_id, window_id)` 각각 unique. 빈 값끼리는 같지 않아서 서로를 막지 않는다.
- 관심을 끄면 줄을 지운다. 매물이 예약·마감돼도 줄은 그대로 두고, 화면이 '마감된 매물' 칸으로 옮긴다. 따로 지우는 예약 작업은 없다.
- 시간대 안에서 손님이 홀딩해 만든 매물(`slots.window_id` 있음)은 카드가 없어서 저장 함수가 막는다(그 시간대에 관심 표시한다).
- 고객이 탈퇴하면 지운다(#154, 관심 동네·팔로우한 샵과 같다).
- 인덱스 `slot_interests_customer_created_at_idx`(customer_id, created_at): 관심 화면 목록.

### alert_conditions — 조건 알림 (C-604, #720 12/4 nnoinn 승인, 0032 · 최소 판매가 #932, 0043)

손님이 정한 조건에 맞는 매물이 게시되면 바로 알림을 보낸다. 비운 조건은 "상관없음"이다.

| 컬럼 | 타입 | 설명 |
| --- | --- | --- |
| id | uuid PK | |
| customer_id | uuid → customers | 조건을 만든 고객 |
| weekdays | smallint[] | 요일 0(일)~6(토), 한국 시간. 기본 빈 목록 = 모든 요일 |
| time_ranges | text[] | 서비스 시작 시각 구간. 목록 필터와 같은 키(`morning`·`afternoon`·`evening`, `TIME_FILTER_RANGES`). 기본 빈 목록 = 모든 시간 |
| min_sale_price | integer, null | 최소 판매가(원). 비면 상관없음(#932) |
| max_sale_price | integer, null | 최대 판매가(원). 비면 상관없음 |
| sigungu_code | text, null | 동네(관심 동네와 같은 시군구 코드). 비면 상관없음 |
| category | text, null | 🟡 업종 `hair`·`nail_lash`. 비면 둘 다 |
| min_discount_rate | smallint, null | 🟡 최소 할인율(10~50). 비면 상관없음 |
| created_at, updated_at | timestamptz | |

- check: 요일은 0~6만(`alert_conditions_weekdays_check`), 시간 구간은 세 키만(`alert_conditions_time_ranges_check`), 최소·최대 판매가 > 0, 둘 다 있으면 최소 판매가 ≤ 최대 판매가(`alert_conditions_sale_price_range_check`), 업종은 두 값 중 하나, 최소 할인율 10~50. check마다 한 가지만 본다.
- 🟡 한 사람 5개와 조건이 하나도 없는지는 저장 함수가 정책 값으로 본다(관심 동네 개수처럼).
- 같은 매물 한 번·하루 최대 횟수는 새 표 없이 `notifications`로 센다(12/4 (가)): 같은 매물은 중복 방지 키 `condition_alert:{고객}:{매물}`로 한 번만, 하루 횟수는 그 고객의 오늘 조건 알림 줄 수.
- 밤 9시~아침 8시에 게시된 매물은 `night_alert`를 켠 손님만 바로 받는다. 나머지 손님은 아침 8시 예약 작업이 그 사이 게시된 매물을 다시 맞춰 손님마다 알림 하나로 모아 보낸다(12/4 (가), 관심 동네 새 매물 알림과 같은 방식, 대기 표 없음).
- 인덱스 `alert_conditions_customer_id_idx`: 고객마다 조건 목록. 게시될 때 맞추기는 조건 수가 적어서(손님 × 5개) 조건 전체를 읽고 계산으로 거른다.
- 고객이 탈퇴하면 지운다(#154, 관심 동네와 같다).

### notices — 공지 (A-107, #616, 0025)

운영자가 쓰면 그때 있는 대상 계정(탈퇴하지 않은 고객·원장님)마다 `notifications`에 "[공지] 제목"을 한 줄씩 넣고(`inbox_only`, 푸시는 보내지 않는다), 고객·원장님 화면 위쪽 띠로 쓴 때부터 `banner_ends_at`까지 보여 준다. 공지를 쓴 뒤 가입한 계정은 띠로만 본다.

| 컬럼 | 타입 | 설명 |
| --- | --- | --- |
| id | uuid PK | |
| title | text | 알림함 "[공지] 제목"과 띠에 보인다 |
| body | text | 공지 본문 |
| audience | text | `all`(전체) / `customer`(고객만) / `owner`(원장님만) |
| banner_ends_at | timestamptz | 띠를 내리는 때. 일찍 내리면 그때로 바꾼다 |
| created_by | uuid → profiles | 쓴 운영자 |
| created_at, updated_at | timestamptz | |

- check: 제목·본문은 빈 글자가 아니다(`notices_text_check`). 길이는 저장 함수가 정책 값으로 본다.
- 띠 기간이 겹치면 가장 최근 공지 하나만 띠로 보여 준다(쓰는 것은 막지 않는다).
- 제목·본문은 쓴 뒤 고치지 않는다(알림함에 들어간 제목과 달라지지 않게). 틀렸으면 내리고 새로 쓴다. 쓰기·내리기는 `admin_actions`에 남긴다.
- 사용자가 닫은 공지는 계정이 아니라 기기 쿠키에 기억한다(11/29 nnoinn (가), 로그인하지 않은 손님도 닫을 수 있다).
- 알림함 줄(A-107 구현, 11/30): event `notice.posted`, dedupe_key `notice.posted:공지:계정 종류:로그인`, 내용은 본문 앞 100자, 누르면 공지 본문(고객 `/notices/[id]`, 원장님 `/owner/notices/[id]`, 연결 24). 닫은 공지 쿠키는 `toori_closed_notices`(최근 10개).
- 인덱스 `notices_banner_ends_at_idx`: 지금 보일 띠(끝나지 않은 공지 중 가장 최근)를 찾는다.

---

## 8. 운영자

### disputes — 이의제기 (A-104)

고객이 앱에서 접수한 건(C-507)과 운영자가 등록하는 카카오톡 채널 건을 같은 기록으로 저장한다(11/9 결정, #350).

| 컬럼 | 타입 | 설명 |
| --- | --- | --- |
| id | uuid PK | |
| reservation_id | uuid → reservations | unique: 한 예약에 이의제기 하나. 앱으로 접수한 예약에 카카오톡 채널로 이어서 연락이 오면 새로 등록하지 않고 그 기록에서 처리한다 |
| type | text | `no_show`(노쇼 이의) / `refund_exception`(환불 예외) / `after_start`(시작 후 문제) |
| content | text | |
| status | text | `open`(확인 중) / `resolved`(결론) |
| channel | text | `app`(고객이 앱에서 접수) / `kakao`(카카오톡 채널로 받아 운영자가 등록) |
| received_at | timestamptz | 접수 시각. 앱은 접수한 순간, 카카오톡 채널은 채널에서 받은 시각(운영자가 입력). 접수 기한은 이 시각으로 판단하고, 기한이 지난 카카오톡 문의는 등록하지 않고 일반 문의로 응대한다 |
| registered_by | uuid, null → profiles | 카카오톡 채널 건을 등록한 운영자. check: `kakao`면 꼭 있고 `app`이면 비어 있다 |
| outcome | text, null | 결론 종류. check: `resolved`면 꼭 있고 `open`이면 비어 있다. `no_show_confirmed`(노쇼 확정) / `no_show_reversed`(노쇼 취소, 방문으로 바꿈) / `refund_exception`(환불 예외) / `voided`(무효, A-108) / `owner_fault_cancel`(원장님 귀책 취소로 바꿈, X-207) / `no_change`(바꿀 것 없음). 돈이 오가는 셋(`refund_exception`·`voided`·`owner_fault_cancel`)은 처리 기능이 생길 때까지 서버가 고르지 못하게 막고(화면은 "준비 중"), 그동안 이의제기는 `open`으로 남는다. DB 목록에는 6개를 다 넣어 두고 마이그레이션 없이 하나씩 연다. `refund_exception`은 무효와 결과가 같아서 쓰지 않기로 했고(12/29 nnoinn), DB 값은 그대로 둔다 |
| result | text, null | 결론 메모 |
| handled_by | uuid, null → profiles | 결론을 기록한 운영자 |
| handled_at | timestamptz, null | 결론을 기록한 시각 |
| created_at | timestamptz | |

- **정산 보류는 칸을 따로 두지 않는다.** 그 예약에 `open` 이의제기가 있으면 정산하지 않고, 결론을 기록하면(`resolved`) 보류가 저절로 풀린다. 이 조건은 서버 함수 하나로 두고 목요일 정산 묶기와 원장님 정산 내역(S-501)이 같이 쓴다
- 접수·결론 알림은 보내지 않는다(11/12). 고객에게는 카카오톡 채널 대화로, 원장님에게는 필요하면 운영자가 따로 연락한다
- 운영자 작업 기록(`admin_actions`): 카카오톡 채널 건 등록 `dispute.register`, 결론 기록 `dispute.resolve`(메모에 결론 종류). 노쇼 취소로 결론이 나면 `visit.override`도 같이 남긴다

### admin_actions — 운영자 작업 기록

| 컬럼 | 타입 | 설명 |
| --- | --- | --- |
| id | uuid PK | |
| admin_id | uuid, null → profiles | 처리한 운영자. AI 입점 심사의 자동 승인(`shop.auto_approve`, A-115)만 비어 있고 운영자 기록 화면에 "AI 자동"으로 보인다(check `admin_actions_admin_id_check`, #660 12/7, 0034) |
| action | text | 예: `shop.approve`, `shop.auto_approve`, `shop.reject`, `visit.override`, `refund.exception`, `dispute.register`, `dispute.resolve`, `settlement.payout_request`, `settlement.payout_retry` |
| target_type | text | 예: `shop`, `reservation`, `settlement` |
| target_id | uuid | |
| memo | text, null | 사유 |
| created_at | timestamptz | |

운영자가 데이터를 바꾸면 같은 트랜잭션에서 남기고 사유는 `memo`에 적는다. 열람 기록처럼 DB 트리거로 고치기·지우기·비우기를 막는다(#372 5장, 0016, AUTH-10).

### admin_profiles — 운영자 프로필

운영자 화면 위 이름과 운영자 기록 화면(`/admin/logs`)에 보일 이름이다(#372 4장, 11/13 nnoinn). 권한을 켜고 끄는 것은 `profiles.is_admin`이고, 맡은 일로 권한 차이를 두지 않는다. 그만둔 운영자도 기록 화면에 이름이 보여야 해서 지우지 않는다(DB 트리거가 지우기·비우기를 막는다, 이름은 고칠 수 있다). 새 운영자는 `is_admin`만 켜면 되고, 이름은 운영자가 운영자 화면 위 오른쪽 프로필 메뉴의 [이름 바꾸기]로 자기 것만 정한다(앞뒤 공백 빼고 1~20자, '운영자'와 다른 운영자가 쓰는 이름은 안 된다. 이름이 없으면 '운영자'로 보인다, 11/16 nnoinn, AUTH-14). 겹치는지는 저장할 때 앱이 본다(DB 제약은 두지 않는다).

| 컬럼 | 타입 | 설명 |
| --- | --- | --- |
| user_id | uuid PK → profiles | |
| name | text | 화면과 기록에 보일 이름(필수) |
| role | text, null | 맡은 일(예: 정산, 고객 응대) |
| created_at | timestamptz | |
| updated_at | timestamptz | |

### admin_access_logs — 운영자 열람 기록

운영자가 개인정보가 보이는 화면(회원 목록·상세, 매물·예약 목록·예약 상세, 입점 심사 목록·상세, 앞으로 생길 이의제기·정산)을 볼 때마다 한 줄 남긴다(#269, 11/8 결정). 개인정보 안전성 확보조치 기준의 접속 기록이고, 개인정보 처리방침의 "접속 기록을 보관하고 이상 접근을 점검한다"도 이 기록으로 지킨다. `admin_actions`(작업 기록)와 달리 대상이 없는 목록·검색과 접속 IP·검색어도 남긴다.

| 컬럼 | 타입 | 설명 |
| --- | --- | --- |
| id | uuid PK | |
| admin_id | uuid → profiles | 본 운영자 |
| action | text | `view`(상세 보기) / `search`(목록·검색). 종류가 늘 수 있어서 check를 두지 않는다 |
| target_type | text | `customer` / `owner` / `shop` / `reservation`, 목록·검색이면 `list` |
| target_id | uuid, null | 상세면 대상 id, 목록·검색이면 비어 있다 |
| path | text | 본 화면 주소(검색어는 `query`에 따로) |
| query | text, null | 목록·검색에서 쓴 검색어. 번호로 찾을 수도 있어서 개인정보로 다룬다 |
| ip | text, null | 접속 IP(`x-forwarded-for` 첫 값). 모양이 이상해도 기록이 실패하지 않게 글자로 둔다 |
| created_at | timestamptz | 본 시각 |

- 화면은 관리자 확인(`ensureAdminPage`) 바로 뒤에 기록하고, **기록을 남기지 못하면 화면을 보여주지 않는다**(기록 없이 개인정보가 보이지 않게, 11/9)
- 1년 이상 보관한다(정보주체 5만 명 이상이 되면 2년 이상). 앱은 넣기만 한다. **DB 트리거가 UPDATE·DELETE·TRUNCATE를 예외 없이 막는다**(위·변조 방지, 11/9 nnoinn). 보관 기간이 지난 기록을 정리하는 작업은 출시 때 보관 기간과 같이 정한다. 월 1회 이상 이상한 접근이 있는지 점검한다(나중에 운영자 화면이나 SQL로)

---

### reports — 신고 (C-311·A-111, #616, 0025)

| 컬럼 | 타입 | 설명 |
| --- | --- | --- |
| id | uuid PK | |
| customer_id | uuid → customers | 신고한 고객 |
| shop_id | uuid → shops | 대상 샵. 매물 신고도 그 샵을 채워 샵별로 모아 본다 |
| slot_id | uuid → slots, null | 한 시술 매물 신고 |
| window_id | uuid → slot_windows, null | 시간대 매물 신고 |
| reason | text | `fake_info`(가짜·과장 정보) / `price_inflation`(정가 부풀리기 의심) / `offensive`(불쾌한 내용) / `undisclosed_extra_charge`(안내 없는 추가 요금, S-111) / `other`(기타) |
| memo | text, null | 기타는 꼭 적는다(`reports_memo_check`). 길이는 저장 함수가 본다 |
| status | text | `open`(확인 중, 기본) / `actioned`(조치함) / `dismissed`(문제 없음) |
| handled_by | uuid → profiles, null | 처리한 운영자 |
| handled_at | timestamptz, null | 처리한 때 |
| created_at | timestamptz | |

- 매물 신고는 `slot_id`나 `window_id` 중 하나만 채우고, 샵 신고는 둘 다 비운다(`reports_target_check`).
- 같은 고객은 같은 대상을 한 번만 신고한다(처리된 뒤에도): 부분 unique `reports_customer_slot_unique`·`reports_customer_window_unique`·`reports_customer_shop_unique`(매물·시간대가 빈 줄).
- 확인 중이면 처리 칸이 비고, 처리했으면 둘 다 찬다(`reports_handled_check`).
- 운영자 목록은 대상별로 묶어 신고한 사람 수를 보여 준다. 처리하면 그 대상의 확인 중 신고를 모두 같은 상태로 바꾸고 `admin_actions`에 남긴다. 그 뒤 새 신고는 다시 확인 중이다. 확인 중 신고는 운영자 확인할 일에 올린다.
- 고객이 탈퇴해도 남긴다(그 샵의 운영 기록).
- 인덱스: (status, created_at) 운영자 목록, (shop_id) 샵별 모아 보기.

### reservation_ratings — 이용 만족도 별점 (C-508, #616, 0025)

| 컬럼 | 타입 | 설명 |
| --- | --- | --- |
| reservation_id | uuid PK → reservations | 예약 하나에 별점 하나 |
| score | integer | 1~5(`reservation_ratings_score_check`) |
| created_at | timestamptz | 남긴 때 |
| updated_at | timestamptz | 마지막으로 고친 때(7일 안 고치기, 0031). 처음 남길 때는 `created_at`과 같다 |

- 끝나는 시각부터 7일(정책 값) 안에만 남기고, 취소된 예약에는 남기지 않는다(저장 함수가 본다). 7일 안에는 다른 별을 눌러 고칠 수 있다(같은 줄의 `score`만 바꾸고 `created_at`은 그대로, 12/2 nnoinn #691).
- 별점을 묻는 알림은 리마인드 작업이 끝난 예약에 한 번 보낸다(`notifications.dedupe_key`로 두 번 막기).
- 나중에 노쇼로 처리된 예약의 별점은 지우지 않고 지표에서 뺀다. 운영자만 본다(A-106, 운영자 샵 상세). 고객이 탈퇴해도 남긴다.

### inquiries — 문의하기 (C-109·S-413·A-116, #702, 12/2 nnoinn 승인, 0030)

고객(C-109)·원장님(S-413)이 보내고 운영자가 답한다(A-116).

| 컬럼 | 타입 | 설명 |
| --- | --- | --- |
| id | uuid PK | |
| customer_id | uuid, null → customers | 고객이 보낸 문의. 원장님 문의면 비어 있다 |
| owner_id | uuid, null → owners | 원장님이 보낸 문의. 고객 문의면 비어 있다 |
| category | text | 유형. 고객: `how_to`(이용 방법)·`booking_payment`(예약·결제·환불)·`bug`(오류 신고)·`feedback`(의견·제안)·`other`(기타). 원장님: `onboarding`(입점·가입)·`listing`(매물 등록)·`booking_settlement`(예약·정산)·`bug`·`feedback`·`other` |
| body | text | 내용. 공백만 있는 내용은 막는다(`inquiries_body_check`, btrim으로 신고 메모와 같다). 줄바꿈·탭만 있는 내용과 길이(2,000자)는 저장 함수가 본다 |
| photo_paths | text[] | 비공개 버킷 `inquiry-photos` 안의 사진 경로(기본 빈 목록). 장수(3장)는 저장 함수가 본다 |
| reservation_id | uuid, null → reservations | 관련 예약(선택). 고객은 본인 예약, 원장님은 본인 샵 예약만(저장 함수가 본다) |
| status | text | `open`(접수됨)·`answered`(답변 완료) |
| answer | text, null | 운영자 답변. 공백만 있는 답변은 막는다(`inquiries_answer_check`) |
| answered_by | uuid, null → profiles | 답변한 운영자 |
| answered_at | timestamptz, null | 답변 시각 |
| created_at | timestamptz | 받은 시각 |

- 보낸 계정은 `customer_id`·`owner_id` 중 하나만 채운다(`inquiries_sender_check`, `num_nonnulls(...) = 1`). 둘 다 진짜 외래 키라 없는 계정을 가리킬 수 없다(12/2 (가)).
- 유형은 채워진 계정 종류의 목록 안에서만(`inquiries_category_check`). check마다 한 가지만 봐서, 보낸 계정이 없거나 둘이면 `inquiries_sender_check`가 막는다.
- 🟡 답변은 한 번이다. 고치거나 더하지 않고, 더 물을 것은 새 문의로 보낸다. 접수됨이면 답변·답변한 운영자·답변 시각이 모두 비고, 답변 완료면 모두 찬다(`inquiries_answered_check`).
- 사진 경로는 `customers/{고객 id}/{무작위}.{jpg|png|webp}`, `owners/{원장님 id}/…`. 보낼 때 저장 함수가 그 계정 폴더 안의 실제로 있는 파일인지 본다. 파일당 5MB, JPG·PNG·WEBP. 문의한 본인과 운영자만 서버가 주는 짧은 주소로 본다.
- 보내지 않은 사진: 매일 오후 1시 예약 작업이 버킷 파일 목록을 읽어 어느 문의도 가리키지 않고 올린 지 하루가 지난 파일을 지운다(사업자등록증 정리 #478과 같은 방식, 12/2 (가)).
- 보관 3년: 답변 시각(없으면 받은 시각)부터 센다(12/2 (가)). 매일 예약 작업이 사진을 먼저 지우고 줄을 지운다. 탈퇴 30일 뒤 정리(#154)는 문의를 지우지 않는다.
- 운영자 답변은 `admin_actions`, 목록·상세 열람은 `admin_access_logs`에 남긴다(두 표의 대상 종류에는 check가 없어 DB 변경은 없다).
- 버킷 `inquiry-photos`는 0030을 적용할 때 nnoinn이 Supabase 콘솔에서 만든다(#702).

### ads — 광고 (A-110, #720 12/4 nnoinn 승인, 0032 · 원래 그림과 고른 영역 #1078, 0046)

운영자가 넣고 켜고 끈다. `starts_at`부터 `ends_at` 전까지 켜 둔 광고만 그 자리에 `sort_order` 순으로 보인다.

| 컬럼 | 타입 | 설명 |
| --- | --- | --- |
| id | uuid PK | |
| audience | text | `customer`(고객) / `owner`(원장님) |
| placement | text | 자리. 고객 `home_banner`(홈 배너)·`list_card`(목록 사이 카드), 원장님 `dashboard_banner`(대시보드 배너)·`owner_benefit`(사장님 혜택). '추천 샵'은 S-602가 생기면 더한다 |
| image_path | text | 손님에게 보이는 그림(배너 3:1, 목록 사이 카드 정사각형) 경로. 공개 버킷 `ad-images` 안 |
| image_source_path | text, null | 원래 그림의 경로(#1078). 브라우저에서 다시 그려 줄인 것이고 `ad-images` 버킷 안이다. 고칠 때 이 그림에서 영역을 다시 고른다. 예전 광고는 비어 있고, 고칠 때 지금 그림에서 시작한다 |
| image_crop | jsonb, null | 원래 그림에서 고른 영역 `{ x, y, width, height }`(#1078). 원래 그림에 대한 퍼센트(0~100)다. 숫자 범위와 경로는 저장 함수가 본다 |
| title | text | 제목. 그림 대체 글로도 쓴다 |
| description | text, null | 설명 한 줄(선택). 목록 사이 카드가 제목 아래에 쓴다(#751, 12/5 정찬형 요청). 배너 자리는 그림만이라 쓰지 않는다. 길이(🟡 40자)는 저장 함수가 본다 |
| link_url | text | 누르면 열 주소. https만(저장 함수가 본다) |
| starts_at, ends_at | timestamptz | 보이는 기간 |
| sort_order | integer | 같은 자리 안의 순서(작은 것부터, 기본 0) |
| enabled | boolean | 켜기·끄기(기본 켜짐). 광고는 지우지 않고 끈다 |
| created_by | uuid → profiles | 등록한 운영자 |
| created_at, updated_at | timestamptz | |

- check: 대상은 두 값 중 하나(`ads_audience_check`), 자리는 대상에 맞는 값만(`ads_placement_check`, 고객 자리는 `audience = customer`일 때만), 빈 제목 막기(`ads_title_check`, btrim), 설명은 비우면 null이고 빈칸만이면 막기(`ads_description_check`), 끝 > 시작(`ads_period_check`), 원래 그림과 고른 영역은 같이 비거나 같이 찬다(`ads_image_source_check`).
- 인덱스 `ads_live_idx`(audience, placement, enabled, starts_at): 지금 보일 광고.
- 운영자 등록·고치기·켜고 끄기는 `admin_actions`에 남긴다.
- 버킷 `ad-images`(공개, 누구나 보는 그림, 12/4 (가))는 0032를 적용할 때 nnoinn이 Supabase 콘솔에서 만든다.
- 시드: 투리 표지 그림으로 만든 더미 광고를 자리마다 하나씩 넣는다(11/30). 버킷이 생긴 뒤 광고 함수 PR에서 넣는다.

### ad_daily_stats — 광고 날짜별 보인 수·누른 수 (A-110, 0032)

| 컬럼 | 타입 | 설명 |
| --- | --- | --- |
| ad_id | uuid → ads | |
| stat_date | date | 한국 날짜 |
| impressions | integer | 보인 수(기본 0) |
| clicks | integer | 누른 수(기본 0) |

- PK(ad_id, stat_date): 광고 하나 × 날짜 하나에 한 줄. 보이거나 누를 때 그 줄에 1씩 더한다(없으면 만든다).
- check: 두 숫자는 0 이상(`ad_daily_stats_counts_check`).
- 기간별 성과와 노출·클릭 과금의 근거다(12/4 (가)). 누가 봤는지는 남기지 않는다.

### maintenance_windows — 서비스 점검 (A-117, #881 12/17 nnoinn 승인, 0041)

점검 하나가 한 줄이다. 지금 점검 중인지는 저장하지 않고 `starts_at`·`ends_at`으로 계산한다. 그래서 끝 시각이 되면 따로 도는 작업 없이 저절로 열린다.

| 컬럼 | 타입 | 설명 |
| --- | --- | --- |
| id | uuid PK | |
| mode | text | `payments_only`(결제만 멈춤) / `full`(전체 점검) |
| starts_at, ends_at | timestamptz | 시작·끝 시각. [지금 시작]이면 `starts_at`이 누른 시각 |
| message | text, null | 안내 문구(선택). 비우면 기본 문구를 보여 준다 |
| created_by | uuid → profiles | 예약하거나 켠 운영자 |
| ended_at | timestamptz, null | 끝난 시각. 비면 아직 끝나지 않은 점검(예약·진행 중) |
| ended_by | uuid, null → profiles | [지금 끝내기]나 예약 취소를 누른 운영자. 끝 시각이 되어 저절로 끝난 점검은 비어 있다 |
| created_at, updated_at | timestamptz | |

- check: 모드는 두 값 중 하나(`maintenance_windows_mode_check`), 끝 > 시작(`maintenance_windows_period_check`), 안내 문구는 비우면 null이고 빈칸만이면 막기(`maintenance_windows_message_check`), 끝낸 운영자가 있으면 끝난 시각도 있다(`maintenance_windows_ended_by_check`).
- 예약은 한 번에 하나만: 끝나지 않은(`ended_at`이 빈) 줄은 하나뿐이다(`maintenance_windows_open_unique`). 운영자 둘이 동시에 예약해도 DB가 하나만 받는다. 끝 시각이 지난 줄은 다음 점검을 만들 때 `ended_at`을 채운다.
- 켜고 끈 기록은 `admin_actions`에 남긴다. DB를 읽지 못할 때의 동작과 비상 스위치 환경변수는 docs/stage3-spec.md A-117.

## 9. 인덱스·제약 요약

| 테이블 | 인덱스·제약 | 왜 |
| --- | --- | --- |
| shops | GIST(location), (status), (sigungu_code) | 지도·거리 검색, 승인된 샵만, 지역 필터 |
| slots | (status, start_at), (shop_id, start_at), (publish_at), (window_id), 시간 겹침 EXCLUDE, 시간대와 겹침 트리거 | 목록 조회, 원장님 대시보드, 관심 지역 묶음 알림, 시간대 안 예약 매물, S-209 |
| slot_windows | (shop_id, start_at), (status, start_at), (publish_at), 시간대끼리 겹침 EXCLUDE, 매물과 겹침 트리거 | 원장님 대시보드, 고객 목록, 새 매물 알림, S-209 |
| slot_window_menus | unique(window_id, menu_id), check: discount_rate 10~50, duration_minutes > 0 | 한 시간대에 같은 메뉴 한 번 |
| slot_window_blocks | (window_id), check: 디자이너 이름 규칙, end_at > start_at | 시간대마다 막은 시간 읽기(S-210) |
| location_use_logs | (created_at) | 6개월 지난 기록 정리 |
| cron_runs | (job, started_at desc), check: 끝난 시각 ⇔ 성공 여부 | 작업마다 최근 실행 보기, 30일 지난 기록 지우기(#433) |
| settlement_holds | unique(reservation_id) where released_at is null, unique(shop_id) where released_at is null, check: 거래·샵 중 하나, 푼 운영자·시각·메모 같이, reason_code는 정산 보류 코드만 | 풀리지 않은 보류는 대상마다 하나, 정산 묶기가 보류 중인 거래·샵 찾기(#433), 원장님에게 보여 줄 사유(#489) |
| shops (게시 멈춤) | check: publish_paused_at ⇔ publish_paused_reason ⇔ publish_paused_code, publish_paused_code는 게시 멈춤 코드만 | 멈춘 시각·사유·사유 코드를 같이(#433, #489) |
| slots·slot_windows (운영자 마감) | check: close_reason = admin ⇔ admin_close_code 있음, admin_close_code는 운영자 마감 코드만 | 운영자 마감에만 원장님에게 보여 줄 사유(#489) |
| admin_access_logs | (created_at), (admin_id, created_at), UPDATE·DELETE·TRUNCATE 막는 트리거 | 보관 기간 확인, 운영자별 월 1회 점검, 기록 위·변조 방지 |
| admin_actions | UPDATE·DELETE·TRUNCATE 막는 트리거, check: 처리한 운영자는 `shop.auto_approve`일 때만 비울 수 있다 | 작업 기록 위·변조 방지(#372), AI 자동 승인 기록(A-115) |
| admin_profiles | DELETE·TRUNCATE 막는 트리거 | 그만둔 운영자도 기록에 이름 남기기(#372) |
| payout_account_changes | (shop_id, created_at) | 샵별 계좌 변경 이력 |
| slots | check: discount_rate 10~50, end_at > start_at | |
| reservations | unique(code), unique(slot_id), (customer_id), (status), check: 뺀 옵션 금액 0 이상, 뺀 옵션 id ⇔ 금액, 뺀 옵션은 방문일 때만, 수수료 등급 값, 플랫폼 수수료율 0~100, 등급 ⇔ 수수료율 | 예약번호, 매물당 하나, 내 예약, 하지 않은 옵션(S-111 ②), 확정 때의 수수료(X-210) |
| orders | unique(payment_id), (customer_id), (status), check: 고른 옵션 배열·10줄 이하, 옵션 금액 0 이상, 예약자 이름은 빈 글자 아님, 예약자 연락처가 있으면 이름도 있음 | 결제 검증, 복구, 고른 옵션(S-111 ②), 예약자(#1248) |
| refunds | unique(reservation_id) where reason in (`customer_cancel`, `agreed_cancel`, `owner_fault`), unique(reservation_id) where reason = `void`, unique(reservation_id) where reason = `option_skipped` and option_request_id is null, unique(option_request_id), unique(reservation_id) where status = `requested`, (created_at) where status = `requested`, check: 신청 환불은 `option_skipped`만 | 한 예약에 취소 환불·무효 환불·방문 처리 때 옵션 돌려주기 하나씩, 옵션 환불 신청마다 하나(0038), 진행 중 환불 하나, 오래된 진행 중 기록 찾기 |
| option_refund_requests | 부분 unique(reservation_id) where 답 기다림, (reservation_id, requested_at), (answer_due_at) where `pending`, (escalated_at) where `admin_review`, check: 상태, 답한 칸, 넘긴 시각, 거절 사유 | 예약 하나에 답을 기다리는 신청 하나, 최근 신청 읽기, 넘기는 작업, 운영자 목록(S-111 ③) |
| option_refund_request_items | PK(request_id, option_id), check: 결과 두 값 | 신청마다 옵션 한 번(S-111 ③) |
| slot_hold_logs | (started_at), (slot_id, started_at), check: 끝난 이유 두 값, 끝난 때 ⇔ 이유, 끝 > 시작 | 기간별 홀딩 세기, 끝낼 줄 찾기(X-305) |
| menu_price_changes | (menu_id, created_at), check: 두 정가 > 0이고 다름, `menus` 정가가 바뀌면 남기는 트리거 | 정가를 올린 뒤 매물 올리기 확인(A-113) |
| agreed_cancel_requests | unique(reservation_id) where status = `requested`, (reservation_id, requested_at), (expires_at) where status = `requested` | 답을 기다리는 요청 하나, 가장 최근 요청, 만료 처리 작업 |
| disputes | unique(reservation_id), check: `kakao` ⇔ registered_by 있음, `resolved` ⇔ outcome 있음 | 한 예약에 이의제기 하나, 등록한 운영자·결론 종류 빠뜨리지 않기 |
| coupons | (customer_id, expires_at), unique(source_reservation_id) where reason = `owner_fault_compensation` | 보유 쿠폰, 원장님 귀책 보상 쿠폰은 예약 하나에 한 장(#419) |
| settlement_items | (shop_id, settlement_id), unique(order_id) | 정산 묶기, 거래 하나에 한 줄 |
| notifications | unique(dedupe_key, user_id, account_type), (created_at, id) where status = `failed` and error like `queued:%` | 받는 계정마다 중복 발송 방지(0037). 키만으로 찾는 곳도 첫 칸이 키라서 이 인덱스를 쓴다. 차례를 기다리는 푸시 꺼내기(NOTI-25, 0047) |
| shop_members | 부분 unique(owner_id)·(shop_id) where 원장님·(designer_id), 끝나지 않은 줄만, (shop_id, joined_at), check: 역할별 칸, 권한 네 칸(원장님은 비움, 매니저는 샵 전체 예약 칸 비움), 끝난 칸 같이, 끝난 시각 ≥ 들어온 시각 | 한 계정에 연결 하나, 한 샵에 원장님 하나, 한 디자이너에 계정 하나(S-415) |
| shop_invites | unique(token_hash), 부분 unique(designer_id)·(shop_id) where 매니저만, 열린 링크만, (shop_id, created_at), check: 해시 모양, 대상, 받은 칸 같이, 받은 것과 취소 함께 안 됨, 기한 > 만든 때 | 링크 찾기, 열린 링크 하나(S-415) |
| shop_actions | (shop_id, created_at), check: 역할, detail은 객체, 고치기·지우기·비우기 막는 트리거 | 샵 작업 기록(S-415) |
| shop_fee_grades | EXCLUDE(shop_id, 기간) where 거두지 않은 줄, check: 등급 값, 끝 > 시작, 파트너는 끝 비움, 우수는 끝·준 사람, 준 사유 ⇔ 준 사람, 거둔 시각 ⇔ 거둔 사유, 한 번 거두기만 되는 트리거 | 수수료 등급을 준 기록(X-210) |
| slot_interests | unique(customer_id, slot_id), unique(customer_id, window_id), (customer_id, created_at), check: 매물·시간대 중 하나 | 같은 대상에 관심 한 번, 관심 화면 목록(C-211) |
| notices | (banner_ends_at), check: 대상 값, 제목·본문 빈 글자 아님 | 지금 보일 띠(A-107) |
| reports | 부분 unique(customer_id, slot_id·window_id·shop_id), (status, created_at), (shop_id), check: 대상 하나 이하, 기타는 메모, 처리 칸 같이 | 같은 대상 한 번만 신고, 운영자 목록(C-311·A-111) |
| reservation_ratings | PK(reservation_id), check: score 1~5 | 예약 하나에 별점 하나(C-508) |
| inquiries | (status, created_at), 부분 (customer_id, created_at)·(owner_id, created_at), check: 보낸 계정 하나, 계정 종류별 유형, 빈 내용·답변 막기, 접수됨 ⇔ 답변 칸 모두 빔 | 운영자 목록, 내 문의(C-109·S-413·A-116) |
| alert_conditions | (customer_id), check: 요일 0~6, 시간 구간 키, 최대 판매가 > 0, 업종, 최소 할인율 10~50 | 고객마다 조건 목록, 게시될 때 맞추기(C-604) |
| ads | (audience, placement, enabled, starts_at), check: 대상, 대상에 맞는 자리, 빈 제목 막기, 끝 > 시작, 원래 그림과 고른 영역은 같이 | 지금 보일 광고(A-110) |
| ad_daily_stats | PK(ad_id, stat_date), check: 숫자 0 이상 | 광고 × 날짜마다 한 줄(A-110) |
| maintenance_windows | 부분 unique(끝나지 않은 줄), check: 모드 두 값, 끝 > 시작, 빈 안내 문구 막기, 끝낸 운영자 → 끝난 시각 | 끝나지 않은 점검은 하나만(A-117) |
| shop_reviews | unique(shop_id, applied_at), (result, checked_at), check: 결과 두 값, 걸린 이유 배열, 자동 승인 ⇔ 걸린 이유 없음, 읽은 값은 객체이고 모델 있음, 지웠으면 읽은 값 없음 | 같은 신청 한 번 심사, AI 자동 승인만 보기(A-115) |
| business_doc_waits | PK(shop_id), 부분 인덱스(next_try_at, 대기 중인 줄), check: 이유 세 값, 횟수 0 이상, 대기 중 ⇔ 원본 경로 있음 ⇔ 다음에 할 시각 있음 | 샵마다 대기 파일 하나, 때가 된 파일 찾기, 그만둔 줄에 원본 경로를 남기지 않기(A-115) |
| ai_calls | (purpose, created_at), (owner_id, created_at), check: 목적 두 값, 실패 ⇔ 실패 코드, 토큰 0 이상 | 모든 원장님 합계 월 한도, 원장님 한 명의 하루·한 달 한도(연결 30) |
| 상태 값 컬럼 전부 | check(값 목록) | 잘못된 값 저장 방지 |

## 10. 구현 메모 (강규민)

- PostGIS 위치는 거리 계산(m 단위)을 위해 `geography(Point, 4326)`을 추천한다. Drizzle 기본 `geometry`를 쓸 때는 거리 함수를 맞춰야 한다. 어느 쪽인지 PR에 적는다
- `btree_gist`, `postgis` 확장은 첫 마이그레이션에서 `CREATE EXTENSION IF NOT EXISTS`로 켠다
- Data API용 GRANT(`anon`·`authenticated`)는 넣지 않는다. 데이터는 서버에서 Drizzle로만 다루고, Supabase가 10/30부터 새 테이블에 권한을 자동으로 주지 않는 변경에도 영향이 없다(기술 가이드 2장)
- 시간 겹침 EXCLUDE 제약과 RLS 켜기(`ALTER TABLE ... ENABLE ROW LEVEL SECURITY`)는 Drizzle로 표현이 안 되면 마이그레이션 SQL에 직접 쓴다
- `profiles`는 로그인 콜백에서 처음 로그인할 때 만든다(트리거 대신 서버 코드)
- 계좌번호 암호화 키는 서버 환경변수 `PAYOUT_ACCOUNT_ENCRYPTION_KEY`다(AES-256-GCM, 32바이트 base64). `.env.example`에 이름을 넣었고 개발용 값은 nnoinn이 만들었다(10/13). 다른 암호화 방식을 쓰려면 먼저 nnoinn에게 알린다
- 정책 숫자(할인율 선택지, 위약금 구간, 수수료율, 쿠폰·패널티 금액, 홀딩 10분)는 DB가 아니라 `src/server/policy/`에 둔다. DB에는 계산한 당시 값만 저장한다
- 마이그레이션은 이 문서가 승인된 뒤 PR로 올리고, nnoinn이 머지하면 강규민만 개발 DB에 적용한다
- **회원 탈퇴(#154)는 0023으로 바꿨다(11/23 승인, 규칙은 기술 가이드 7장 "회원 탈퇴").** 샵 상태 `withdrawn`, 마감 사유 `account_withdrawal`, 계정 unique를 탈퇴하지 않은 계정 기준으로, 탈퇴 기록 `account_withdrawals`, `coupons.forfeited_at`, 같은 사람 표시 `profiles.identity_hash`, 30일 뒤 지우는 칸의 빈 값 허용, `profiles`의 `auth.users` FK 끊기. 위 표에 적었다
- 예약자 정보 제공 동의 칸(`orders.booker_info_version`·`booker_info_agreed_at`)은 빈 값을 허용한다. W11 전에 만든 주문(시드·테스트)만 비어 있고, 새 주문은 결제 시작이 늘 채운다(#153). 주문을 만드는 다른 길이 생기면 빈 값을 막을지 다시 본다

## 11. 결정 기록

| 날짜 | 결정 |
| --- | --- |
| 2026-10-11 | 계정 모드는 로그인 토큰(Hook) 대신 httpOnly 쿠키 + 서버 DB 확인으로 한다(#13 Q4 변경) |
| 2026-10-12 | 원장님 정산·수수료는 판매가(쿠폰 전) 기준. `settlement_items`의 PG 수수료 칸을 `payment_fee`(원장님에게 받는 결제 수수료, 판매가 기준)와 `pg_fee_actual`(실제 PG 비용)로 나누고, 쿠폰 보전액 칸 대신 `coupon_amount`(투리 부담 쿠폰)를 둔다 |
| 2026-10-12 | 투리는 돈을 직접 보내지 않는다(PG 지급대행). `settlements`의 `paid_by`(수기 지급한 관리자)를 `payout_ref`(지급대행 요청 번호)로 바꾸고 상태에 `requested`·`failed`를 더한다 |
| 2026-10-12 | 결제 수수료는 VAT 별도로 확정. `settlement_items`에 `payment_fee_vat`를 더한다. 계산 예시는 [settlement-examples.md](settlement-examples.md) |
| 2026-10-13 | 최종 검토 후 승인. 더한 것: 광고성 정보 수신 동의와 철회(`terms_agreements`), 환불 규정 동의 기록(`orders`), PG 지급대행 셀러 정보(`payout_accounts`), 통신판매업 신고번호(`shops`), 위치정보 이용 기록(`location_use_logs`), 보관 기간 원칙. 관심 지역 알림 기준 시각 설명을 하루 1번 방식으로 고침 |
| 2026-10-13 | 통신판매업 신고번호(`shops.mail_order_report_number`)를 뺐다. 받지 않는다 |
| 2026-10-18 | 오픈 기간 플랫폼 수수료 0%(10/14 결정). 컬럼은 그대로 두고 `fee_rate`·`fee_amount`에 0을 저장한다. 할인율별 수수료는 법인 전환 때 적용 |
| 2026-10-22 | W1a 구현(#63)에 맞춰 기본값 4개를 적었다(`shops.business_hours` `[]`, `shops.status` `pending`, `payout_accounts.pg_seller_status` `not_registered`, `slots.new_customer_only` false). W1b 전 확인(#64): `refunds.reservation_id` null 가능, `settlements` unique(`shop_id`, `period_start`, `period_end`) |
| 2026-10-25 | `terms_agreements.terms_type`에 `age14`(만 14세 이상 확인)를 더한다. 만 14세 미만은 가입을 받지 않으므로 고객 가입 때 확인을 받았다는 기록을 남긴다(#88 질문, #47 결정). 마이그레이션 0004 |
| 2026-10-28 | `orders`에 예약자 정보 제공 동의 기록(`booker_info_version`·`booker_info_agreed_at`)을 더한다(#121). 강규민이 결제 함수(W9~)와 같이 마이그레이션한다. 전화번호(`customers`·`owners`·`shops`의 `phone`)는 모두 하이픈 넣은 모양으로 저장한다(`src/lib/phone.ts`) |
| 2026-10-29 | 회원 탈퇴(P1) 방향: 샵 상태 `withdrawn`, 마감 사유 `account_withdrawal`, 고객·원장님 계정 unique를 탈퇴하지 않은 계정 기준으로, 같은 사람 표시(해시) 5년. 탈퇴 뒤 30일 되살리기 기간에는 정보를 그대로 두고 30일 뒤 지운다(10장 메모, #148). 예약자 정보 제공 동의 칸은 빈 값 허용(#153) |
| 2026-11-02 | `push_subscriptions`의 unique를 `endpoint`에서 (`endpoint`, `account_type`)으로 바꾼다(#193). 한 기기에서 켜 둔 계정의 알림을 모두 받는다(11/1 결정, #131). 마이그레이션 0006 |
| 2026-11-03 | `refunds`에 `status`, `review_reason`, `created_at`을 더하고 `processed_at`을 비어 있을 수 있게 바꿨다. 고객 취소는 포트원을 부르기 전에 `requested`로 저장하고, 정리 작업이 마무리한다. 한 예약에 고객 취소 기록은 하나만(unique) (#222) |
| 2026-11-09 | `terms_agreements.terms_type`에 `interest_alert`(관심 동네·찜한 샵 새 매물 알림 수신 동의, 선택)를 더한다. 관심 동네·찜한 샵 알림은 이벤트·혜택 광고성 동의(`marketing`)와 따로 받는다(#267·#270, 11/8 결정). 이미 있는 `marketing` 기록은 출시 전이라 옮기지 않는다. 마이그레이션 0008 |
| 2026-11-09 | `admin_access_logs`(운영자 열람 기록)를 더한다. 운영자가 개인정보가 보이는 화면을 볼 때마다 누가·언제·어디서(IP)·누구의 정보를·무엇을(상세 보기·목록 검색) 남기고 1년 이상 보관한다. 기록하지 못하면 화면을 보여주지 않는다(#269, 11/8 결정). DB 트리거로 고치기·지우기·비우기를 막는다(#286 리뷰, 11/9). 마이그레이션 0009 |
| 2026-11-10 | `payout_account_changes`(정산 계좌 변경 기록)를 더한다. 바꾼 사람, 바꾸기 전·뒤 은행·뒷자리, 시각만 남기고 전체 계좌번호·예금주는 남기지 않는다. 가입 때 첫 등록과 같은 계좌 저장은 남기지 않는다. 트리거는 두지 않는다(#295, 11/10 승인). 마이그레이션 0010 |
| 2026-11-11 | 시간대 매물 `slot_windows`·`slot_window_menus`와 `slots.window_id`를 더한다(#308, 11/10·11/11 nnoinn). 고객이 예약할 때 지금 매물 한 칸으로 바꾼다. 같은 샵의 시간대끼리는 EXCLUDE로, 시간대와 한 시술 매물 사이는 트리거로 겹침을 막는다. 마이그레이션 0011 |
| 2026-11-11 | 합의 후 취소 요청 `agreed_cancel_requests`를 더하고, `reservations.cancel_actor`에 `agreed`, `refunds.reason`에 `agreed_cancel`, `settlement_items.kind`에 `agreed_cancel`을 더한다. 취소 환불 unique를 고객 취소와 합의 후 취소에 같이 건다(`refunds_cancel_unique`, #320 승인). `slots.close_reason`에 `hold_released`(결제 없이 홀딩 끝남, #308 ④)를 더한다. 마이그레이션 0012 |
| 2026-11-12 | `disputes`에 `channel`(접수 경로)·`received_at`(접수 시각)·`registered_by`(카카오톡 채널 건을 등록한 운영자)·`outcome`(결론 종류 6개)을 더하고 unique(`reservation_id`)를 건다. 지금 있는 기록은 `app`, `created_at`으로 채운다. check는 양쪽으로: `kakao` ⇔ 등록한 운영자 있음, `resolved` ⇔ 결론 종류 있음. 돈이 오가는 결론 셋은 처리 기능이 생길 때까지 서버가 막는다. 정산 보류는 칸 없이 "`open` 이의제기가 있으면"으로 본다(#350, 11/12 nnoinn). 마이그레이션 0013 |
| 2026-11-12 | 정산 묶는 방식: 정산 줄은 목요일 새벽 묶기 작업이 지급일 0시(한국 시간) 기준으로 만들고 그날의 결제 수수료율을 쓴다(플랫폼 수수료 방식도 같다. 법인 전환 때는 공급자 약관 시행일 뒤 첫 정산일 묶음부터). 묶음은 샵 하나 × 지급일 하나, 기간은 직전 지급일 다음 날 ~ 지급일. 패널티를 떼고 0원이면 지급 요청 없이 지급 완료(0원)로 끝내고 S-501에 이유를 보인다. `settlement_items`에 unique(`order_id`), `pg_fee_actual` null 허용(#353, 11/12 nnoinn). 마이그레이션 0014 |
| 2026-11-15 | `admin_profiles`(운영자 프로필: 이름·맡은 일)를 더하고, `admin_actions`(운영자 작업 기록)도 열람 기록처럼 DB 트리거로 고치기·지우기·비우기를 막는다. 프로필은 지우지 않는다(#372 4·5장, 11/13 nnoinn). 마이그레이션 0016 |
| 2026-11-16 | `notifications`에 `read_at`(알림함 읽은 시각)과 알림함 인덱스를 더하고, `status`에 `no_device`(푸시 알림을 켠 기기 없음)를 더한다. 받는 계정마다 알림을 늘 남겨 알림함에 보여 준다(#371, 11/13 nnoinn). 마이그레이션 0017 |
| 2026-11-16 | 원장님 귀책 취소(X-207, #419, 11/15 nnoinn 승인): 취소 환불 하나 조건(`refunds_cancel_unique`)에 `owner_fault`를 넣고, 보상 쿠폰은 원인 예약 하나에 한 장(`coupons_compensation_unique`)으로 막는다. 칸은 더하지 않는다. 마이그레이션 0018 |
| 2026-11-17 | 예약 무효(A-108, #423, 11/15 nnoinn 승인): `refunds.reason`에 `void`, 무효 환불은 예약 하나에 하나(`refunds_void_unique`), `reservations.voided_at`(무효 시각)을 더한다. 진행 중 환불은 이유와 상관없이 예약 하나에 하나(`refunds_requested_unique`)로 막는다. 마이그레이션 0019 |
| 2026-11-16 | 운영자 문제 대처 DB(#373 ②④⑥, #433, 11/15 nnoinn 승인): 예약 작업 실행 기록 `cron_runs`(30일 보관), 정산 보류 `settlement_holds`(묶이기 전 거래·샵만, 원장님에게는 사유를 숨김), `shops.publish_paused_at`·`publish_paused_reason`(새 등록만 막는다), `slots`·`slot_windows`의 `close_reason`에 `admin`(운영자 마감). 마이그레이션 0020 |
| 2026-11-18 | 원장님에게 보여 줄 운영자 사유 코드(#489, 11/17 nnoinn 결정·11/18 승인): `settlement_holds.reason_code`(필수), `shops.publish_paused_code`(멈춘 시각·사유와 같이), `slots`·`slot_windows.admin_close_code`(운영자 마감일 때만). 쓰는 곳마다 고를 수 있는 코드만 받고(정책 `src/server/policy/admin-notice.ts`), 운영자가 쓴 사유·메모 칸은 그대로 원장님에게 숨긴다. 지금 있는 보류·멈춤·운영자 마감은 `other`로 채운다. 마이그레이션 0021 |
| 2026-11-23 | 회원 탈퇴(#154, 11/23 nnoinn 승인): 탈퇴 기록 `account_withdrawals`, `shops.status`에 `withdrawn`, `slots`·`slot_windows.close_reason`에 `account_withdrawal`, `customers`·`owners.user_id` unique를 탈퇴하지 않은 계정 하나로(부분 unique), `coupons.forfeited_at`, `profiles.identity_hash`(같은 사람 표시, 5년). 30일 뒤 지우는 칸(`owners.phone`, `shops.business_doc_path`, `payout_accounts.account_number_encrypted`·`account_holder`, `profiles.email`)은 빈 값 허용. 두 계정이 모두 탈퇴하고 30일이 지나면 로그인 정보를 지우므로 `profiles`의 `auth.users` FK를 끊는다((가)). 마이그레이션 0023 |
| 2026-11-29 | 관심 매물·첫 로그인 안내(#616, 11/29 nnoinn 승인, 0024): `slot_interests`(한 시술 매물·시간대 중 하나, 고객+대상마다 한 번, 탈퇴 때 지움), `customers.onboarding_seen_at`. 관심 샵은 `favorites` 그대로 |
| 2026-11-30 | 공지·신고·별점(#616, 11/29 nnoinn 승인, 0025): `notices`, `notifications.status`에 `inbox_only`(푸시 없이 알림함에만), `reports`(사유에 S-111 `undisclosed_extra_charge` 포함, 같은 대상 한 번), `reservation_ratings`. 닫은 공지는 기기 쿠키에 기억한다((가)) |
| 2026-11-30 | S-110 1번 PR(칸만, #615, 11/29 nnoinn 승인, 0026): `menus`·`slots`·`slot_window_menus`의 `designer_name`(선택, 앞뒤 공백 없는 이름만), `slots`·`slot_windows.close_reason`에 `same_time_booked`(같은 시간 예약), `reservations.same_time_reopened_at`. 디자이너 이름은 11/29 결정대로 `slot_windows`가 아니라 서비스 줄에 둔다. 겹침 규칙(0002 EXCLUDE, 0011 트리거)은 2번 PR에서 바꾼다 S-111 ① 추가 요금 옵션(#659, 11/30 nnoinn 승인)도 같은 0026에 넣었다: `menus`·`slots`·`slot_window_menus`의 `extra_options`(jsonb 배열, 기본 `[]`, 10줄 이하). 줄 모양 타입 `ExtraOption`은 스키마가 서버 코드를 가져오지 않게 스키마 파일에 두고, 한도 숫자는 정책 파일에 둔다 |
| 2026-11-30 | 예약 작업 이름에 `weekly-suggest`(주간 매물 권유, 매주 월요일 오전 10시, S-411 연결 25 #626)를 더한다(`cron_runs_job_check`). 마이그레이션 0027 |
| 2026-12-01 | 같은 시간 매물 연동(S-110 2번 PR 2-1, #615 11/29·11/30 승인): 매물 겹침 제약 `slots_no_overlap`과 0011 트리거 두 개를 빼고, 같은 서비스·같은 시작 시각 unique(`slots_same_menu_start_unique`), 같은 묶음의 예약은 하나만(트리거 `slots_same_time_reserved`), 같은 디자이너가 든 시간대끼리 겹침 막기(트리거, 이름 `slot_windows_no_overlap` 그대로)를 더한다. 마이그레이션 0028 |
| 2026-12-03 | 시간대 부분 마감(S-210, #616·#707, 12/2 nnoinn 승인): `slot_window_blocks`(시간대 하나 × 디자이너 하나(비우면 전체) × 이어진 시간 하나, 고치거나 지우지 않음, 같은 시간을 두 번 막아도 받음). 시간대 안인지·30분 단위·판매 전인지는 저장 함수가 본다. 마이그레이션 0029 |
| 2026-12-03 | 문의하기(C-109·S-413·A-116, #702, 12/2 nnoinn 승인): `inquiries`(보낸 계정은 고객·원장님 중 하나, 계정 종류별 유형, 답변은 한 번, 사진은 비공개 버킷 `inquiry-photos` 경로). 보관 3년은 답변 시각(없으면 받은 시각)부터, 보내지 않은 사진은 하루 뒤 매일 작업이 지운다. 마이그레이션 0030 |
| 2026-12-04 | 별점 고치기·끝날 즈음 모달(C-508, #691, #720 12/4 nnoinn 승인): `reservation_ratings.updated_at`(마지막으로 고친 때, 이미 있는 별점은 남긴 때로 맞춤), `reservations.rating_prompt_shown_at`(모달을 예약마다 한 번만, 서버에 남김). 마이그레이션 0031 |
| 2026-12-05 | 조건 알림·밤에도 받기(C-604)와 광고(A-110)(#720 12/4 nnoinn 승인, 고를 것 넷 모두 (가)): `alert_conditions`(요일·시간대·최대 판매가·동네·업종·최소 할인율, 비운 조건은 상관없음), `terms_agreements.terms_type`에 `night_alert`, `ads`(대상·자리·그림·제목·설명(목록 사이 카드, 선택, #751)·주소·기간·순서·켜기), `ad_daily_stats`(광고 × 한국 날짜마다 보인 수·누른 수). 같은 매물 한 번·하루 횟수는 `notifications`로, 밤에 게시된 매물은 아침 8시 작업이 다시 맞춰 센다(새 표 없음). 공개 버킷 `ad-images`는 적용할 때 만든다. 예약 작업 이름에 `condition-alerts`(5분마다, #750 12/6 Q4 (가))를 더한다(`cron_runs_job_check`). 마이그레이션 0032 |
| 2026-12-08 | 3-B 남은 표(#720 12/6 nnoinn 승인, 고를 것 셋 모두 (가))와 S-111 ② 고른 옵션(#659 12/6 승인, 고를 것 셋 모두 (가)): `slot_hold_logs`(홀딩마다 한 줄, 시간 끝은 계산), `reservations.new_customer`(결제 확정 때 그 샵 첫 예약인지, 이미 있는 예약은 비움), `menu_price_changes`(메뉴 정가가 바뀔 때 DB 트리거가 남김), `orders.extra_options`·`options_amount`(고른 옵션을 결제 시작 때 복사), `reservations.skipped_option_ids`·`skipped_options_amount`(방문 처리 때 뺀 옵션, 방문일 때만), `refunds.reason`에 `option_skipped`(예약 하나에 하나). A-109 대상 지정 알림·A-112 [연락함]은 `admin_actions`로(DB 변경 없음). 마이그레이션 0033 |
| 2026-12-08 | A-115 AI 입점 심사(#660 12/7 nnoinn 승인, 고를 것 둘 다 (가)): `shop_reviews`(신청마다 한 줄: 결과 두 값, AI가 읽은 값, 걸린 이유, 모델, 탈퇴 정리 시각), `admin_actions.admin_id`를 `shop.auto_approve`일 때만 비울 수 있게(운영자 기록 화면에 "AI 자동"), `ai_calls`(AI를 실제로 부를 때마다 한 줄, 모든 원장님 합계 월 한도와 원장님 한 명의 하루·한 달 한도를 센다). 한도 숫자·모델·서비스 지역은 정책값(`src/server/policy/ai.ts`). 마이그레이션 0034 |
| 2026-12-11 | 다시 열린 매물 조건 알림(C-604, #750 12/11 nnoinn 승인, 0036): `slots.reopened_at`(같은 시간 예약으로 마감됐다가 다시 열린 마지막 시각). 조건 알림은 게시 시각과 이 시각 중 늦은 것을 게시 시각처럼 본다 |
| 2026-12-12 | 디자이너 계정 마이그레이션 ③(S-415, #793 12/8 nnoinn 승인, 고를 것 넷 모두 (가), 0037): `shop_members`(원장님도 들어 있는 샵 연결, 끝난 연결은 기록으로 남김, 샵을 만들면 트리거가 원장님 줄을 만듦), `shop_invites`(토큰 해시만), `shop_actions`(고치거나 지울 수 없음), `terms_agreements.terms_type`에 `staff`, `notifications` 중복 막기를 `(dedupe_key, user_id, account_type)`로. 승인과 다르게 한 것: 원장님 줄은 가입 코드 대신 샵 트리거로 만든다(시드·테스트도 같게), 매니저만 링크 하나는 DB에서도 막는다, 끝나지 않은 줄 부분 인덱스 대신 `(shop_id, joined_at)` 인덱스 하나, 외래 키는 ON DELETE CASCADE(시드·테스트 정리만 지운다) |
| 2026-12-14 | 받지 않은 옵션 환불 신청(S-111 ③, #825, #844 12/13 nnoinn 승인, 0038): `option_refund_requests`(기다림·운영자 확인·답함·닫힘, 답을 기다리는 신청은 예약 하나에 하나), `option_refund_request_items`(옵션마다 결과), `refunds.option_request_id`와 옵션 돌려주기 유일 조건 나누기(방문 처리 때 것은 예약마다, 신청으로 돌려준 것은 신청마다), `reservations.skipped_option_ids`·`skipped_options_amount`는 뜻만 '돌려준 옵션 전부'로. 승인과 다르게 한 것: 신청의 예약 외래 키는 ON DELETE CASCADE(시드·테스트 정리만 지운다), 넘기는 작업·운영자 목록 인덱스는 상태별 부분 인덱스로 |
| 2026-12-16 | 디자이너 목록 마이그레이션 ②(S-414, 연결 33, #793 12/8 nnoinn 승인, 0039): 지금 데이터를 한 번 더 옮기고 한 샵에서 이름이 같은 줄을 모두 같은 디자이너로 맞춘 뒤, 같은 시간 매물 묶음(트리거 `slots_same_time_reserved`·`slot_windows_no_overlap`)과 부분 마감을 `designer_name` 대신 `designer_id`로 판단한다. `slots`·`slot_windows.close_reason`에 `designer_hidden`(디자이너 숨김). 옮기기 함수 `designers_backfill_from_names()`는 할 일이 끝나 지운다. 네 표에 이름과 디자이너가 둘 다 있거나 둘 다 비어 있는지 보는 check를 더한다(0040) |
| 2026-12-19 | 서비스 점검(A-117, #881 12/17 nnoinn 승인, 0041): `maintenance_windows`(모드, 시작·끝 시각, 안내 문구, 켠·끈 운영자, 끝난 시각). 점검 중인지는 시작·끝 시각으로 계산하고, 끝나지 않은 줄은 하나만 둔다. 새 표만 더해서 점검 없이 적용한다 |
| 2026-12-19 | 등록증 가리기 대기(A-115, #907 12/19 nnoinn 승인, 0042): `business_doc_waits`(샵마다 한 줄. 가리기 전 원본 경로, 기다리는 이유, 올린 시각, 다시 해 본 횟수, 다음에 할 시각, 그만둔 시각). 승인과 다르게 한 것: 샵 외래 키는 ON DELETE CASCADE(시드·테스트 정리만 지운다). 제안에 더한 것: `cron_runs.job`에 `business-doc-waits`(12/21). 새 표와 작업 이름만 더해서 점검 없이 적용한다 |
| 2026-12-22 | 조건 알림 최저가(C-604, #932 12/22 nnoinn 승인, 0043): `alert_conditions.min_sale_price`(정수, 비울 수 있음, 0보다 크고 `max_sale_price`보다 크지 않게). 이미 있는 조건은 비워 둔다(상관없음). 비울 수 있는 칸만 더해서 점검 없이 적용한다 |
| 2026-12-22 | 이미 준 쿠폰의 기한을 그날 끝(한국 시간 23:59:59)까지 늘리기(12/19 회의, #931, 0044): `coupons.expires_at` 값만 바꾸고 표 구조는 그대로다. 기한이 줄어드는 쿠폰은 없고 쓴 쿠폰도 늘린다(원장님 사정 취소면 원래 기한으로 돌려주므로). 점검 없이 적용한다 |
| 2026-12-23 | 서브관리자·샵 없는 계정의 탈퇴 기록(S-415, #935 12/22 nnoinn 승인, 0045): `account_withdrawals_account_check`에서 원장님 쪽의 `shop_status_before is not null`만 뺐다. 샵 주인은 서버가 지금처럼 채우고 테스트로 지킨다. 규칙이 느슨해지기만 해서 이미 있는 줄은 모두 맞고, 점검 없이 적용한다 |
| 2026-12-25 | 광고 그림의 보이는 영역 고르기(A-110, #1078 12/25 nnoinn 승인, 0046): `ads.image_source_path`(text)와 `ads.image_crop`(jsonb), 둘 다 비울 수 있고 같이 비거나 같이 찬다(`ads_image_source_check`). 이미 있는 광고는 비워 둔다. 비울 수 있는 칸만 더해서 점검 없이 적용한다 |
| 2026-12-27 | 차례를 기다리는 푸시 인덱스(NOTI-25, #1113 12/27 nnoinn 승인, 0047): `notifications_push_queue_idx`. 다른 알림이 30만 개일 때 1만 명에게 보내는 시간이 17초에서 12초로 줄었다(#1110에서 잼). 표와 칸은 그대로라 점검 없이 적용한다 |
| 2026-12-31 | 계정마다 권한 고르기(S-415, #1197 12/29 nnoinn 승인, 0048): `shop_members`에 비울 수 있는 칸 넷(`can_view_settlements`, `can_cancel_reservations`, `can_view_all_reservations`, `can_edit_menus`)과 check 둘(`shop_members_owner_permissions_check`, `shop_members_manager_permissions_check`). 비어 있으면 역할의 기본값이라 지금 계정은 바뀌지 않는다. 비울 수 있는 칸만 더해서 점검 없이 적용한다 |
| 2027-01-01 | 수수료 등급(X-210, #1202 12/31 nnoinn 승인, 0049): `shop_fee_grades`(샵에 파트너·우수를 준 기록)와 `reservations.fee_grade`·`platform_fee_rate`(확정 때의 등급과 비율). 탈퇴하고 30일 뒤 정리에서도 등급 기록은 지우지 않는다. 두 칸을 채우고 정산에 쓰는 것은 #1203이라 이 마이그레이션만으로는 수수료가 바뀌지 않는다. 새 표와 비울 수 있는 칸만 더해서 점검 없이 적용한다 |
| 2027-01-01 | 예약마다 예약자 남기기(#1248 12/31 nnoinn 승인, 0050): `orders.booker_name`·`booker_phone`과 check 둘. 비어 있으면 계정의 값을 보여 준다. 채우고 보여 주는 것은 다음 PR이다. 비울 수 있는 칸만 더해서 점검 없이 적용한다 |
