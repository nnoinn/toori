// 고를 메뉴가 없을 때 역할마다 다른 안내(S-415). 매물 등록·수정 화면이 같이 쓴다.
// 메뉴 화면은 아직 원장님만 열어서, 디자이너와 매니저에게는 메뉴를 등록하라고 하지 않고 원장님에게 부탁하게 한다
import type { ShopScope } from '../shop-scope';

export const NO_MENUS: Record<ShopScope['role'], { title: string; description: string }> = {
  owner: {
    title: '메뉴를 먼저 등록해 주세요',
    description: '매물은 등록한 메뉴 중에서 골라 올려요',
  },
  manager: {
    title: '아직 메뉴가 없어요',
    description: '매물은 등록한 메뉴 중에서 골라 올려요. 원장님에게 메뉴 등록을 부탁해 주세요',
  },
  designer: {
    title: '내 메뉴가 아직 없어요',
    description:
      '매물은 내 메뉴 중에서 골라 올려요. 원장님에게 내 메뉴를 등록해 달라고 부탁해 주세요',
  },
};
