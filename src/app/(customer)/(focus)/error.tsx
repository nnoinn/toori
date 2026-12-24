'use client';

import { usePathname } from 'next/navigation';

import { PageError } from '@/components/ui/page-error';
import { CUSTOMER_HOME } from '@/server/auth/paths';

import { isPaymentPath, PAYMENT_ERROR_DESCRIPTION } from './payment-error';

// 메뉴 없이 한 가지 일을 하는 손님 화면(로그인·가입·예약 확인·결제 결과)에서 오류가 났을 때.
// 결제 화면이면 두 번 결제하지 않게 내 예약부터 보게 한다
export default function CustomerFocusError({ retry }: { error: unknown; retry: () => void }) {
  const payment = isPaymentPath(usePathname());
  return (
    <main className="flex flex-1 flex-col justify-center px-4 py-6">
      <PageError
        retry={retry}
        description={payment ? PAYMENT_ERROR_DESCRIPTION : undefined}
        links={
          payment
            ? [{ href: '/reservations', label: '내 예약 보기' }]
            : [{ href: CUSTOMER_HOME, label: '홈으로' }]
        }
      />
    </main>
  );
}
