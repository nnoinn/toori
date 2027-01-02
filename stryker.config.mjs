// 돌연변이 테스트(Stryker). 핵심 규칙 코드를 일부러 조금씩 틀리게 바꿔서(돌연변이) 테스트가 잡는지 본다.
// 테스트가 못 잡고 "살아남은" 돌연변이가 테스트의 빈틈이다(docs/test-scenarios.md "테스트가 틀리지 않게" ②를 자동으로).
// 느려서 PR마다 돌리지 않고, 일요일 주간 점검 때 GitHub Actions가 돌린다(.github/workflows/mutation.yml).
// 직접 돌리려면 npm run mutation. 결과는 reports/mutation/mutation.html

// 돈·시간·상태 규칙이 든 순수 함수 파일. DB 없이 도는 테스트가 지키는 파일만 고른다.
// 규칙 파일을 새로 만들면 여기에 더한다. 이름이 rules.ts로 끝나는 파일은 빠뜨리면 npm test가 알려 준다(tests/config/mutation-list.test.ts).
// 단어·문구 목록이 대부분인 파일(policy의 service-words.ts, catalog.ts, admin-notice.ts)은 넣지 않는다: 글자를 하나 바꿀 때마다
// 그 파일을 읽는 테스트를 모두 다시 돌아서 40분이 더 걸리는데, 찾아 주는 것은 거의 없다(12/27에 재 봄)
// DB가 있어야 도는 테스트만 지키는 파일(refunds/answer-deadlines.ts)도 넣지 않는다: 이 실행에는 DB가 없어서 모두 놓친 것으로 나온다
export const FILES = [
  'src/server/policy/fees.ts',
  'src/server/policy/holidays.ts',
  'src/server/policy/pricing.ts',
  'src/server/policy/refund.ts',
  'src/server/policy/slot-time.ts',
  'src/server/refunds/calc-refund.ts',
  'src/server/refunds/agreed-cancel-rules.ts',
  'src/server/refunds/void-rules.ts',
  'src/server/settlements/calc-settlement.ts',
  'src/server/settlements/payout-date.ts',
  'src/server/settlements/settle-rules.ts',
  'src/server/settlements/batch-rules.ts',
  'src/server/settlements/settlement-view.ts',
  'src/server/settlements/statement-view.ts',
  'src/server/coupons/rules.ts',
  'src/server/auth/customer-name.ts',
  'src/server/disputes/rules.ts',
  'src/server/visits/rules.ts',
  'src/server/slot-windows/rules.ts',
  'src/server/slot-windows/starts.ts',
  'src/server/slot-windows/view.ts',
  'src/server/payments/amount.ts',
  'src/server/payments/checkout-rules.ts',
  'src/server/payments/options.ts',
  'src/server/payments/webhook-signature.ts',
  'src/server/maintenance/rules.ts',
  'src/server/maintenance/extend.ts',
  'src/server/maintenance/full-rules.ts',
  'src/server/maintenance/admin-rules.ts',
  'src/server/cron/pause-rules.ts',
  'src/server/settlements/preview.ts',
  'src/server/storage/business-doc-rules.ts',
  'src/server/shops/seen-values-rules.ts',
  'src/server/auth/proxy-rules.ts',
  'src/features/slot-status/slot-status.ts',
  'src/app/owner/(console)/slots/slot-time.ts',
  'src/app/owner/(console)/slots/window/window-draft.ts',
  'src/app/owner/(console)/slots/window/window-rates.ts',
  'src/app/owner/(console)/settings/shop/hours-table.ts',
  'src/app/owner/(console)/settings/shop/hours-change.ts',
  // 원장님 화면 규칙(정민석, 11/21): 입력 검사·정산 문구·대시보드·예약 현황·예약 상세·합의 취소·시간대 시간표
  'src/app/owner/business-fields.ts',
  'src/app/owner/korean.ts',
  'src/app/owner/join/owner-join.ts',
  'src/app/owner/(console)/settings/shop/shop-profile.ts',
  'src/app/owner/(console)/settings/menu/menu.ts',
  'src/app/owner/(console)/settings/images/shop-images.ts',
  'src/app/owner/(console)/settlements/settlement-format.ts',
  'src/app/owner/(console)/dashboard/dashboard.ts',
  'src/app/owner/(console)/schedule/schedule.ts',
  'src/app/owner/(console)/reservations/reservation-detail.ts',
  'src/app/owner/(console)/reservations/cancel-request.ts',
  'src/app/owner/(console)/slots/calendar-days.ts',
  'src/app/owner/(console)/slots/slot-edit.ts',
  'src/app/owner/(console)/slots/slot-pricing.ts',
  'src/app/owner/(console)/slots/relist.ts',
  'src/app/owner/(console)/slots/window/window-cells.ts',
  // 11/22: 월별 통계(S-504)·지난 매물로 빠르게 올리기(S-207)·이의제기 안내(S-407)·운영자 사유 한 줄(#499)
  'src/app/owner/(console)/stats/stats.ts',
  'src/app/owner/(console)/slots/slot-presets.ts',
  'src/app/owner/(console)/reservations/reservation-dispute.ts',
  'src/app/owner/(console)/admin-notice-line.ts',
  // 11/25: 원장님 탈퇴·되살리기(#154)·끌어서 순서·게시 멈춤 안내 한 줄·알림함 빈 안내
  'src/app/owner/(console)/account/withdrawal-steps.ts',
  'src/app/owner/restore/restore-rules.ts',
  'src/app/owner/(console)/settings/reorder.ts',
  'src/app/owner/(console)/slots/publish-pause-notice.ts',
  'src/app/owner/(console)/notifications/owner-notifications.ts',
  // 11/29: 사진으로 메뉴 등록(S-109) 초안 규칙(범위 가격·소요 시간·이미 있는 메뉴·한도)
  'src/app/owner/(console)/settings/menu/menu-photo.ts',
  // 12/6: 메뉴판 사진을 진짜 AI로 읽을 때의 답 정리(가격·소요 시간·서비스 종류·추가 요금)와 실패 안내(S-109, 연결 30)
  'src/app/owner/(console)/settings/menu/menu-photo-ai.ts',
  // 운영자 화면 규칙(강규민). 주소 폴더 [reservationId]는 *로 쓴다
  'src/app/admin/jobs/status.ts',
  'src/app/admin/settlements/hold-panel.ts',
  'src/app/admin/reservations/*/visit-panel.ts',
  // 고객 화면 규칙(정찬형). 주소 폴더 [slotId] 같은 이름은 글롭에서 글자 묶음이 돼서 *로 쓴다
  'src/features/map/slot-list/badges.ts',
  'src/features/map/slot-list/merge.ts',
  'src/features/map/slot-list/window-range.ts',
  'src/features/map/slot-list/window-designers.ts',
  'src/features/map/filters.ts',
  'src/features/map/region-groups.ts',
  'src/app/(customer)/(tabs)/slots/*/detail-format.ts',
  'src/app/(customer)/(tabs)/reservations/reservation-tabs.ts',
  'src/app/(customer)/(tabs)/reservations/agreed-cancel-badge.ts',
  'src/app/(customer)/(focus)/checkout/*/phone-save-rules.ts',
  'src/app/(customer)/(focus)/payment/result/result-rules.ts',
  'src/app/(customer)/(focus)/login/login-params.ts',
  'src/app/(customer)/(focus)/join/agreements.ts',
  // 11/30: 3단계 고객 규칙(정찬형). 검색(C-210)·홈 바로가기(C-213)·최근 본 매물(C-212)·공유(C-310)·첫 안내(C-107)·
  // 샵 프로필 판매자 정보(C-309)·아낀 금액(C-108)·샵 묶음(관심 샵 C-211)·관심 화면 탭과 관심 매물 하트(C-211)
  'src/features/map/search.ts',
  'src/app/(customer)/(tabs)/home/search-rules.ts',
  'src/app/(customer)/(tabs)/home/lobby-rules.ts',
  'src/app/(customer)/(tabs)/recent/recent-rules.ts',
  'src/app/(customer)/(tabs)/slots/*/share-rules.ts',
  // 신고(C-311)의 사유·메모 규칙과 실패 뒤 할 일
  'src/app/(customer)/(tabs)/slots/*/report-rules.ts',
  // 12/2: 추가 요금 옵션 보이기(S-111 ①, 정찬형)
  'src/app/(customer)/(tabs)/slots/*/extra-options.ts',
  'src/app/(customer)/onboarding-rules.ts',
  'src/app/(customer)/(tabs)/shops/*/shop-format.ts',
  'src/app/(customer)/(tabs)/me/profile-rules.ts',
  'src/features/map/slot-list/shop-groups.ts',
  'src/app/(customer)/(tabs)/home/favorites/interest-tabs.ts',
  'src/app/(customer)/(tabs)/home/favorites/slot-interest-rules.ts',
  // 12/2: 내 예약 상세의 별점 칸(C-508). 칸을 둘 상태·별 수·마감 안내·잠글 실패
  'src/app/(customer)/(tabs)/reservations/*/rating-texts.ts',
  // 12/16: 내 예약 상세의 받지 않은 옵션 환불 신청 칸(S-111 ③). 칸을 둘 때·신청 상태 배지·옵션마다 결과·이의제기로 이어 주기·고른 옵션 순서
  'src/app/(customer)/(tabs)/reservations/*/option-refund-rules.ts',
  'src/app/(customer)/(tabs)/reservations/*/option-refund-texts.ts',
  'src/app/(customer)/(tabs)/rating-prompt-rules.ts',
  // 12/23: 서비스 점검 때 막히는 버튼(A-117, #919). 점검 문구로 버튼 막기, 매물 상세 [예약하기] 자리(결제 중인 매물은 막지 않기)
  'src/app/(customer)/pause-button.ts',
  'src/app/(customer)/(tabs)/slots/*/reserve-rules.ts',
  // 12/5: 문의하기(C-109). 쓰기 창의 입력 검사·사진 장수·실패 뒤 할 일·문구(공통 부품이라 원장님 S-413도 같이 쓴다)와 고객 화면 주소
  'src/components/ui/inquiry-rules.ts',
  'src/app/(customer)/(tabs)/me/inquiries/inquiry-paths.ts',
  // 12/5: 조건 알림 설정(C-604). 요일 줄여 쓰기·조건 꼬리표·모두 '상관없음'이면 저장 막기
  'src/app/(customer)/(tabs)/me/alert-conditions/alert-condition-rules.ts',
  // 12/22: 가격 직접 적기(C-206 필터, C-604 최고가, 12/19 회의). 범위·짧은 글·주소(예전 구간 포함)와 금액 입력칸의 쉼표
  'src/features/map/price-range.ts',
  'src/components/ui/price-input-rules.ts',
  // 12/6: 매물 목록 사이 광고 카드 자리(A-110). 6개마다, 샵 묶음은 6개 이상이 된 묶음 뒤, 돌려 쓰기
  'src/features/map/slot-list/list-ads.ts',
  // 11/30: 그 밖의 고객 규칙(정찬형). 예약 확인·결제(동의 문구는 문서와 줄마다 비교), 가입·되살리기·탈퇴, 결제 중 칩,
  // 쿠폰함·관심 동네·알림함, 예약 상세(취소·합의 후 취소·이의제기·환불 내역·노쇼·무효), 시간대 상세, 지도·동네·목록 결과.
  // 지도 아래 시트는 붙을 곳 규칙(sheet-snap.ts)만 넣는다(손가락 따라오기 sheet-drag.ts는 화면 코드라 단위 테스트가 닿지 않는다)
  'src/app/(customer)/(focus)/checkout/*/checkout-texts.ts',
  'src/app/(customer)/(focus)/checkout/*/coupon-texts.ts',
  'src/app/(customer)/(focus)/checkout/*/payment-window.ts',
  'src/app/(customer)/(focus)/join/join-request.ts',
  'src/app/(customer)/(focus)/restore/restore-rules.ts',
  'src/app/(customer)/(tabs)/hold-bar-texts.ts',
  'src/app/(customer)/(tabs)/hold-switch.ts',
  'src/app/(customer)/(tabs)/me/coupons/coupon-box-rules.ts',
  'src/app/(customer)/(tabs)/me/interest-area-rules.ts',
  'src/app/(customer)/(tabs)/me/withdrawal-steps.ts',
  'src/app/(customer)/(tabs)/notifications/notification-rules.ts',
  'src/app/(customer)/(tabs)/reservations/*/agreed-cancel-texts.ts',
  'src/app/(customer)/(tabs)/reservations/*/cancel-texts.ts',
  'src/app/(customer)/(tabs)/reservations/*/dispute-texts.ts',
  'src/app/(customer)/(tabs)/reservations/*/refund-history.ts',
  'src/app/(customer)/(tabs)/reservations/no-show-texts.ts',
  'src/app/(customer)/(tabs)/reservations/void-texts.ts',
  'src/app/(customer)/(tabs)/windows/*/window-texts.ts',
  'src/features/map/category-pins.ts',
  'src/features/map/map-config.ts',
  'src/features/map/region-link.ts',
  'src/features/map/regions.ts',
  'src/features/map/sheet-snap.ts',
  'src/features/map/slot-list/image-url.ts',
  'src/features/map/slot-list/result-view.ts',
  // 12/27 주간 점검: 새로 만들 때 더하지 않아 빠져 있던 규칙 파일
  'src/app/(customer)/(tabs)/home/favorites/follow-rules.ts',
  'src/app/owner/(console)/account/leave-rules.ts',
  'src/app/owner/(console)/account/profile/profile-rules.ts',
  'src/app/owner/(console)/reservations/option-refund-answer.ts',
  'src/app/owner/(console)/reservations/same-time-reopen.ts',
  'src/app/owner/start/start-rules.ts',
  'src/components/ui/ad-banner-rules.ts',
  'src/components/ui/back-button-rules.ts',
  'src/components/ui/customer-nav-rules.ts',
  'src/components/ui/notification-inbox-rules.ts',
  'src/components/ui/notification-toast-rules.ts',
  'src/components/ui/row-checks-rules.ts',
  'src/lib/time.ts',
  'src/lib/timeout.ts',
  'src/server/accounts/withdrawal-rules.ts',
  'src/server/admin/inactive-shops-rules.ts',
  'src/server/admin/price-raises-rules.ts',
  'src/server/admin/customer-name-rules.ts',
  'src/server/ads/admin-rules.ts',
  'src/server/ads/rules.ts',
  'src/server/inquiries/rules.ts',
  'src/server/maintenance/full-status.ts',
  'src/server/maintenance/screen-status.ts',
  'src/server/members/invite-rules.ts',
  'src/server/notices/rules.ts',
  'src/server/notifications/alert-condition-rules.ts',
  'src/server/notifications/condition-alert-rules.ts',
  'src/server/notifications/consent-recheck-rules.ts',
  'src/server/notifications/fee-grade-notice-rules.ts',
  'src/server/payments/payment-status.ts',
  // 1/2: 포트원 결제와 우리 기록을 하루 한 번 견주는 규칙(강규민, #1088)
  'src/server/payments/reconcile-rules.ts',
  'src/server/ratings/rules.ts',
  'src/server/refunds/option-refund-request-rules.ts',
  'src/server/refunds/owner-fault-rules.ts',
  'src/server/refunds/sweep-turn.ts',
  'src/server/reports/rules.ts',
  'src/server/shops/ai-review-rules.ts',
  'src/server/shops/business-doc-wait-rules.ts',
  'src/server/target-notify/rules.ts',
  'src/server/visits/auto-visit-rules.ts',
];

// 파일이 많아 GitHub에서는 넷으로 나눠 동시에 돈다(.github/workflows/mutation.yml). MUTATION_PART='2/4'면 둘째 부분만 본다
const [part, parts] = (process.env.MUTATION_PART ?? '1/1').split('/').map(Number);

/** @type {import('@stryker-mutator/api/core').PartialStrykerOptions} */
const config = {
  testRunner: 'vitest',
  vitest: { configFile: 'vitest.config.mts' },
  coverageAnalysis: 'perTest',
  // GitHub 실행(4코어·16GB)이 50분쯤 지나 러너와 연결이 끊긴 채 멈췄다(11/21·11/22, "lost communication" = 메모리·CPU 부족).
  // 테스트 러너가 돌수록 메모리가 쌓여서, 동시에 2개만 돌리고 25번 쓰면 새로 띄워 메모리를 비운다
  concurrency: 2,
  maxTestRunnerReuse: 25,
  mutate: FILES.filter((_, index) => index % parts === part - 1),
  // 개발자용 오류 문구는 돌연변이에서 뺀다(stryker/ignore-error-messages.mjs)
  appendPlugins: ['./stryker/ignore-error-messages.mjs'],
  ignorers: ['error-messages'],
  reporters: ['clear-text', 'progress', 'html', 'json'],
  htmlReporter: { fileName: 'reports/mutation/mutation.html' },
  jsonReporter: { fileName: 'reports/mutation/mutation.json' },
  // 점수로 실패시키지 않는다. 살아남은 돌연변이를 하나씩 보고 테스트를 더한다
  thresholds: { high: 80, low: 60, break: null },
};

export default config;
