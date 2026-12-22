import Link from 'next/link';

import { readDocWaitWarning } from './doc-wait-warning-text';

/**
 * 운영자 화면 위 등록증 한도 경고 한 줄(A-115 '가리기 대기', #907 12/22 nnoinn). 한도 때문에 가리지 못하고 기다리는 새 등록증이 있을 때만 그린다.
 * 운영자에게 따로 알림은 보내지 않는다. 7일이 지나기 전에 운영자가 한도를 올리거나 원장님께 연락할 수 있게 한다(한도는 정책 값이라 코드로 올린다).
 * 예약 작업 경고(cron-warning.tsx)와 같은 자리·방식이다: 운영자로 들어왔을 때만 보이고, 조회가 실패하면 그리지 않는다
 */
export async function DocWaitWarning() {
  const text = await readDocWaitWarning();
  if (!text) return null;
  return (
    <div
      role="status"
      className="flex flex-wrap items-center justify-between gap-2 border-b bg-destructive/10 px-6 py-2 text-sm"
    >
      <p>{text}</p>
      <Link href="/admin" className="font-medium text-destructive hover:underline">
        대기 보기
      </Link>
    </div>
  );
}
