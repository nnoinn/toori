import Link from 'next/link';

import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/state';
import { INQUIRY_ERRORS } from '@/server/inquiries/errors';

import { MY_INQUIRIES_PATH } from '../inquiry-paths';

// 내 문의 상세에서 notFound()일 때: 없는 문의이거나 다른 사람의 문의(있는지도 알려 주지 않는다, X-102).
// 전체 404 대신 고객 메뉴 안에서 내 문의로 돌아가게 한다(내 예약 상세와 같다)
export default function InquiryNotFound() {
  return (
    <main className="flex flex-1 flex-col px-4 py-6 md:mx-auto md:w-full md:max-w-xl">
      <h1 className="sr-only">문의 상세</h1>
      <EmptyState
        title={INQUIRY_ERRORS.INQUIRY_NOT_FOUND}
        description="주소를 다시 확인하거나 내 문의에서 찾아 주세요."
        action={
          <Button asChild className="max-md:h-10">
            <Link href={MY_INQUIRIES_PATH}>내 문의로</Link>
          </Button>
        }
      />
    </main>
  );
}
