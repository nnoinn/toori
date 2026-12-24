import { Logo } from '@/components/ui/logo';

// 샵이 없는 원장님 쪽 계정 /owner/start (S-415, #795). 샵이 없어서 메뉴가 있는 원장님 화면 묶음((console))과 나눴다.
// 되살리기(/owner/restore)·초대 받기처럼 메뉴 없이 가운데 카드에 담는다. PC 기준
export default function OwnerStartLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <div className="flex flex-1 flex-col items-center gap-6 px-4 py-8 md:px-6 md:py-12">
      <Logo className="h-7" />
      <div className="flex w-full max-w-lg flex-col">{children}</div>
    </div>
  );
}
