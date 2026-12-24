'use client';

import { Button } from '@/components/ui/button';
import { ErrorState } from '@/components/ui/state';

// 서비스 점검 화면에서 조회가 실패했을 때(세 상태 중 오류). DB가 멈췄으면 이 화면으로 켤 수 없어서 비상 스위치를 알린다
export default function AdminMaintenanceError({ retry }: { error: Error; retry: () => void }) {
  return (
    <main className="flex flex-1 flex-col p-6">
      <ErrorState
        description="점검을 불러오지 못했어요. DB가 멈췄는데 점검을 켜야 하면 Vercel 환경변수 MAINTENANCE_MODE를 쓰고 다시 배포해 주세요."
        action={<Button onClick={retry}>다시 시도</Button>}
        className="rounded-xl bg-card"
      />
    </main>
  );
}
