import { Logo } from '@/components/ui/logo';

// 초대 받기 /owner/invite/[토큰] (S-415, #795). 원장님 쪽 계정이나 샵이 아직 없을 수 있어서 메뉴가 있는 원장님 화면 묶음((console))과 나눴다.
// 원장님 가입(join)처럼 메뉴 없이 가운데 카드에 담는다. 칸이 적어서 가입보다 좁게 둔다. PC 기준
export default function OwnerInviteLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <div className="flex flex-1 flex-col items-center gap-6 px-4 py-8 md:px-6 md:py-12">
      <Logo className="h-7" />
      <div className="flex w-full max-w-lg flex-col">{children}</div>
    </div>
  );
}
