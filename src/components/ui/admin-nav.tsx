'use client';

import {
  BadgeCheck,
  Bell,
  BookOpen,
  CircleAlert,
  ClipboardList,
  Construction,
  GalleryHorizontal,
  Megaphone,
  MessageSquareWarning,
  ScrollText,
  Timer,
  Users,
  Wallet,
} from 'lucide-react';

import { SideNav } from '@/components/ui/side-nav';

// 운영자 메뉴. 주소는 강규민이 화면을 만들면서 바꿀 수 있다(바꾸면 여기만 고친다).
// 아직 없는 화면은 잠가 둔다(누르면 404). 화면을 만들면 그 줄의 locked를 지운다
export function AdminNav() {
  return (
    <SideNav
      title="운영자"
      rootHref="/admin"
      items={[
        { href: '/admin/shops', label: '입점 승인', icon: BadgeCheck },
        { href: '/admin/users', label: '회원', icon: Users },
        { href: '/admin/reservations', label: '매물·예약', icon: ClipboardList },
        // 화면 안에서 탭으로 나눈다(#1075, src/app/admin/cases/). 옵션 환불 신청은 이의제기 주소 아래에 있다
        {
          href: '/admin/disputes',
          alsoFor: ['/admin/reports', '/admin/inquiries'],
          label: '이의제기·신고·문의',
          icon: MessageSquareWarning,
        },
        { href: '/admin/payment-issues', label: '결제·환불 확인', icon: CircleAlert },
        // 화면 안에서 보내기와 목록 탭으로 나눈다(#1075 ⑥, src/app/admin/notifications/notification-header.tsx)
        { href: '/admin/notify', alsoFor: ['/admin/notifications'], label: '알림', icon: Bell },
        { href: '/admin/notices', label: '공지', icon: Megaphone },
        { href: '/admin/ads', label: '광고', icon: GalleryHorizontal },
        { href: '/admin/settlements', label: '정산', icon: Wallet },
        { href: '/admin/jobs', label: '예약 작업', icon: Timer },
        { href: '/admin/maintenance', label: '서비스 점검', icon: Construction },
        { href: '/admin/logs', label: '운영자 기록', icon: ScrollText },
      ]}
      // 이용 매뉴얼(A-114)은 메뉴 맨 아래(왼쪽 아래)에 따로 둔다
      footerItems={[{ href: '/admin/manual', label: '이용 매뉴얼', icon: BookOpen }]}
    />
  );
}
