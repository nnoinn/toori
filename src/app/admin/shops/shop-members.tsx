// 운영자 샵 상세의 '연결된 계정' 칸(S-415, MEMBER-19). 지금 연결된 계정과 끝난 연결을 표로 보여 준다.
// 디자이너·매니저의 휴대폰 번호는 가려서 보여 주고 줄마다 [번호 보기]로만 전체를 본다. 원장님 번호는 위 '원장님' 칸에서 본다.
// 지금 연결된 디자이너·매니저는 줄마다 [연결 끊기]로 끊을 수 있다(신고·분쟁 때). 원장님 줄에는 없다

import type { ReactNode } from 'react';

import { memberRoleLabel } from '@/app/owner/(console)/settings/designers/designer-accounts';
import { formatKst } from '@/lib/time';
import { cn } from '@/lib/utils';

import { revealShopMemberContact } from '../users/contact-actions';
import { ContactReveal, RevealButton, RevealedValue } from '../users/contact-reveal';
import { REVEAL_HINT } from '../users/reveal-hint';
import { labelMemberEndReason } from './format';
import { MemberDisconnectButton } from './member-disconnect';
import type { AdminShopMembers, ShopMemberRow } from './member-queries';
import { PERSON_CELL, TableBox } from '../table-box';

export function ShopMembersView({
  shopId,
  members,
}: {
  shopId: string;
  members: AdminShopMembers;
}) {
  const { active, ended, endedCount } = members;
  const hasStaff = active.some((member) => member.role !== 'owner');
  const hasPhone = [...active, ...ended].some(canReveal);
  return (
    <div className="flex flex-col gap-4 text-sm">
      {hasPhone ? <p className="text-xs text-muted-foreground">{REVEAL_HINT}</p> : null}
      {hasStaff ? (
        <MemberTable
          label="지금 연결된 계정"
          heads={['이름', '역할', '들어온 날', '연락처', '연결']}
        >
          {active.map((member) => (
            <tr key={member.memberId} className="border-b last:border-0">
              <MemberCells member={member} />
              <Cell>
                <MemberPhone shopId={shopId} member={member} />
              </Cell>
              <Cell>
                {member.role === 'owner' ? (
                  <span className="text-muted-foreground">-</span>
                ) : (
                  <MemberDisconnectButton
                    shopId={shopId}
                    memberId={member.memberId}
                    name={member.name}
                    roleLabel={memberRoleLabel(member)}
                  />
                )}
              </Cell>
            </tr>
          ))}
        </MemberTable>
      ) : (
        <p className="text-muted-foreground">지금 연결된 디자이너·매니저가 없어요</p>
      )}

      {ended.length > 0 ? (
        <div className="flex flex-col gap-2 border-t pt-4">
          <p className="font-medium">
            끝난 연결 {endedCount}개
            {endedCount > ended.length ? ` · 최근 ${ended.length}개만 보여요` : ''}
          </p>
          <MemberTable
            label="끝난 연결"
            heads={['이름', '역할', '들어온 날', '끝난 날', '끝난 이유', '연락처']}
          >
            {ended.map((member) => (
              <tr key={member.memberId} className="border-b last:border-0">
                <MemberCells member={member} />
                <Cell>{formatKst(member.endedAt)}</Cell>
                <Cell>{labelMemberEndReason(member.endReason)}</Cell>
                <Cell>
                  <MemberPhone shopId={shopId} member={member} />
                </Cell>
              </tr>
            ))}
          </MemberTable>
        </div>
      ) : null}
    </div>
  );
}

/** [번호 보기]를 둘 줄인지. 원장님은 위 칸에서 보고, 지운 번호는 볼 것이 없다 */
function canReveal(member: ShopMemberRow): boolean {
  return member.role !== 'owner' && member.maskedPhone !== null;
}

function MemberTable({
  label,
  heads,
  children,
}: {
  label: string;
  heads: string[];
  children: ReactNode;
}) {
  return (
    <TableBox plain>
      <table aria-label={label} className="w-full min-w-[40rem]">
        <thead className="text-left text-muted-foreground">
          <tr className="border-b">
            {heads.map((head) => (
              <th key={head} className="px-2 py-2 font-medium">
                {head}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </TableBox>
  );
}

function Cell({ children }: { children: ReactNode }) {
  return <td className="px-2 py-2 whitespace-nowrap">{children}</td>;
}

function MemberCells({ member }: { member: ShopMemberRow }) {
  return (
    <>
      <td className={cn('px-2 py-2 font-medium', PERSON_CELL)}>{member.name}</td>
      <td className="px-2 py-2">{memberRoleLabel(member)}</td>
      <Cell>{formatKst(member.joinedAt)}</Cell>
    </>
  );
}

function MemberPhone({ shopId, member }: { shopId: string; member: ShopMemberRow }) {
  if (member.role === 'owner') {
    return <span className="text-muted-foreground">위 원장님 칸에서 봐요</span>;
  }
  if (member.maskedPhone === null) return '-';
  return (
    <ContactReveal reveal={revealShopMemberContact.bind(null, shopId, member.memberId)}>
      <div className="flex items-center gap-2">
        <RevealedValue field="phone" masked={member.maskedPhone} />
        <RevealButton rowName={member.name} />
      </div>
    </ContactReveal>
  );
}
