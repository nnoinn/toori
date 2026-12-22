// 네이버 링크 버튼(#966). 새 창으로 연다. 표의 줄 안에 둬도 된다: 링크를 두 번 눌러도 줄의 '두 번 누르면 상세'는 열리지 않는다(SelectableRow)

import { ExternalLink } from 'lucide-react';

import { buttonVariants } from '@/components/ui/button';

import type { NaverLink } from './naver-link';

export function NaverLinkButton({ link, shopName }: { link: NaverLink; shopName: string }) {
  return (
    <a
      href={link.href}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={`${shopName} ${link.label} (새 창)`}
      className={buttonVariants({ variant: 'outline', size: 'sm', className: 'w-fit gap-1' })}
    >
      {link.label}
      <ExternalLink className="size-3.5" aria-hidden />
    </a>
  );
}
