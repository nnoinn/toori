import { getTableName, is } from 'drizzle-orm';
import { getTableConfig, PgTable } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';

import * as schema from './schema';

// 스키마 파일끼리 서로 가리키는 곳(주문 ↔ 쿠폰, 환불 → 정산 등)이 있어서,
// 실제로 불러왔을 때 모든 테이블과 FK 연결이 제대로 풀리는지 확인한다.
// .enableRLS()를 붙인 테이블은 타입 모양이 조금 달라서, 골라낸 뒤 PgTable 목록으로 다룬다
const tables = Object.values(schema).filter((value) => is(value, PgTable)) as unknown as PgTable[];

describe('DB 스키마 (docs/schema-v1.md W1a·W1b)', () => {
  it('테이블 55개가 모두 있다(운영자 열람 기록 #269, 정산 계좌 변경 기록 #295, 시간대 매물 #308, 합의 후 취소 요청 #320, 운영자 프로필 #372, 예약 작업 기록·정산 보류 #433, 회원 탈퇴 기록 #154, 관심 매물·공지·신고·별점 #616, 시간대 부분 마감·문의하기 #616·#702, 조건 알림·광고·홀딩 기록·정가 변경 기록 #720, AI 입점 심사·AI 호출 기록 #660, 디자이너 목록·샵 연결·초대 링크·샵 작업 기록 #793, 옵션 환불 신청 #844, 서비스 점검 #881, 등록증 가리기 대기 #907 포함)', () => {
    expect(tables.map((t) => getTableName(t)).sort()).toEqual(
      [
        'account_withdrawals',
        'ad_daily_stats',
        'admin_access_logs',
        'admin_actions',
        'admin_profiles',
        'agreed_cancel_requests',
        'ai_calls',
        'alert_conditions',
        'ads',
        'business_doc_waits',
        'coupons',
        'cron_runs',
        'customers',
        'designers',
        'disputes',
        'favorites',
        'inquiries',
        'interest_areas',
        'location_use_logs',
        'maintenance_windows',
        'menu_price_changes',
        'menus',
        'notices',
        'notifications',
        'orders',
        'owner_penalties',
        'option_refund_request_items',
        'option_refund_requests',
        'owners',
        'payout_account_changes',
        'payout_accounts',
        'penalty_collections',
        'profiles',
        'push_subscriptions',
        'refunds',
        'reports',
        'reservation_ratings',
        'reservations',
        'settlement_holds',
        'settlement_items',
        'settlements',
        'shop_actions',
        'shop_fee_grades',
        'shop_images',
        'shop_invites',
        'shop_members',
        'shop_reviews',
        'shops',
        'slot_hold_logs',
        'slot_interests',
        'slot_window_blocks',
        'slot_window_menus',
        'slot_windows',
        'slots',
        'terms_agreements',
        'webhook_events',
      ].sort(),
    );
  });

  it('모든 테이블에 RLS가 켜져 있다(기본 거부)', () => {
    for (const table of tables) {
      expect(getTableConfig(table).enableRLS, getTableName(table)).toBe(true);
    }
  });

  it('모든 FK가 실제 테이블을 가리킨다(서로 가리키는 파일도 풀린다)', () => {
    const names = new Set(tables.map((t) => getTableName(t)));
    for (const table of tables) {
      for (const fk of getTableConfig(table).foreignKeys) {
        const target = getTableName(fk.reference().foreignTable);
        expect(names.has(target), `${getTableName(table)} → ${target}`).toBe(true);
      }
    }
  });

  it('profiles는 로그인 정보(auth.users)를 FK로 가리키지 않는다(탈퇴 30일 뒤 로그인 정보를 지워도 기록은 남김, #154 (가))', () => {
    expect(getTableConfig(schema.profiles).foreignKeys).toEqual([]);
  });

  it('환불은 예약 없이도 남길 수 있다(자동 취소, #64)', () => {
    expect(schema.refunds.reservationId.notNull).toBe(false);
    expect(schema.refunds.orderId.notNull).toBe(true);
  });
});
