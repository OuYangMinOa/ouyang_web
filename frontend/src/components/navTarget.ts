import type { NavItem } from './SideNav'

/** 這一項要連去哪裡：從別頁回來的，接著上次看到一半的樣子 */
export const navTarget = (item: NavItem, pathname: string) => (item.resume && pathname !== item.to ? item.resume() : item.to)
