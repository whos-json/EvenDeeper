import type { SidebarBrandMarkOwnerProps } from '@deepseek-ai/dsh-client-ui-sidebar/client'
import logo from './assets/evendeeper.png'

export function OfficialBrandMark({ size }: SidebarBrandMarkOwnerProps) {
  return <img src={logo} width={size} height={size} alt="" />
}

export function OfficialBrandName() {
  return <strong>EvenDeeper</strong>
}
