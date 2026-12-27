'use client';

// [매니저·디자이너가 보는 메뉴] 버튼과 표가 있는 창 (S-415, 12/25 nnoinn, #1034).
// '계정' 칸, 초대 창의 '매니저 권한도 주기' 옆, 연결된 계정의 '매니저' 스위치 옆에서 같은 창을 연다.
import { CircleQuestionMark } from 'lucide-react';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';

import { ROLE_MENU_ROLES, ROLE_MENU_TEXTS as T, roleMenuRows } from './role-menus';

export function RoleMenusButton({
  iconOnly = false,
  className,
}: {
  /** 스위치 옆처럼 좁은 자리에서는 물음표만 보인다. 이름은 화면 낭독기가 읽는다 */
  iconOnly?: boolean;
  className?: string;
}) {
  return (
    <Dialog>
      <DialogTrigger asChild>
        {iconOnly ? (
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={T.title}
            title={T.title}
            className={className}
          >
            <CircleQuestionMark aria-hidden />
          </Button>
        ) : (
          <Button type="button" variant="outline" size="sm" className={className}>
            {T.title}
          </Button>
        )}
      </DialogTrigger>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>{T.title}</DialogTitle>
          <DialogDescription>{T.description}</DialogDescription>
        </DialogHeader>
        <RoleMenusTable />
      </DialogContent>
    </Dialog>
  );
}

/** 줄은 메뉴, 칸은 원장님·매니저·디자이너. 색이나 표시만 두지 않고 글자로 적는다 */
export function RoleMenusTable() {
  return (
    <>
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b text-left text-muted-foreground">
            <th scope="col" className="py-2 pr-2 font-medium">
              {T.menu}
            </th>
            {ROLE_MENU_ROLES.map((role) => (
              <th key={role} scope="col" className="w-24 px-2 py-2 font-medium">
                {T.roles[role]}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {roleMenuRows().map((row) => (
            <tr key={row.href} className="border-b last:border-b-0">
              <th scope="row" className="py-2 pr-2 text-left font-medium">
                {row.label}
              </th>
              {ROLE_MENU_ROLES.map((role) => (
                <td
                  key={role}
                  className={
                    row.cells[role] === '안 보여요'
                      ? 'px-2 py-2 text-muted-foreground'
                      : 'px-2 py-2'
                  }
                >
                  {row.cells[role]}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <div className="flex flex-col gap-1 rounded-lg bg-muted p-3">
        <h3 className="text-sm font-semibold">{T.ownerOnlyTitle}</h3>
        <ul className="list-disc pl-5 text-sm">
          {T.ownerOnly.map((text) => (
            <li key={text}>{text}</li>
          ))}
        </ul>
      </div>
    </>
  );
}
