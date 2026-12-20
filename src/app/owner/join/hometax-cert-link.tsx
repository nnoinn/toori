import { ExternalLink } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { HOMETAX_BUSINESS_CERT_URL } from '@/lib/site';

/** 등록증의 주민등록번호 뒷자리를 가리지 못했을 때(DOC_NOT_MASKED) 오류 문구 아래에 두는 버튼 */
export const DOC_NOT_MASKED_CODE = 'DOC_NOT_MASKED';

/**
 * [홈택스에서 발급하기]: 홈택스 사업자등록증 재발급 화면을 새 탭으로 연다(A-115, 12/19 nnoinn).
 * 등록증 칸 아래 기본 안내에는 두지 않고, 뒷자리를 가리지 못했다는 오류가 보일 때만 둔다
 */
export function HometaxCertLink() {
  return (
    <Button asChild variant="outline" size="sm" className="self-start">
      <a href={HOMETAX_BUSINESS_CERT_URL} target="_blank" rel="noopener noreferrer">
        <ExternalLink aria-hidden />
        홈택스에서 발급하기
      </a>
    </Button>
  );
}
