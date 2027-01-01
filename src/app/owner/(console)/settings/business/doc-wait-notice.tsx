import { HometaxCertLink } from '../../../join/hometax-cert-link';
import type { OwnerDocWaitNotice } from './doc-wait-rules';

/** 사업자 정보 위의 등록증 안내(#897). 무엇을 언제 보여 줄지는 doc-wait-rules.ts */
export function DocWaitNotice({ notice }: { notice: OwnerDocWaitNotice }) {
  return (
    <div role="status" className="flex flex-col gap-2 rounded-lg bg-warning/15 p-4 text-sm">
      <p className="font-medium">{notice.title}</p>
      {notice.detail ? <p className="text-muted-foreground">{notice.detail}</p> : null}
      {notice.reissue ? <HometaxCertLink /> : null}
    </div>
  );
}
