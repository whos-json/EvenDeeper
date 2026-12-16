import type { SidebarBrandMarkOwnerProps } from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import logo from './assets/evendeeper.png'

/**
 * Render the EvenDeeper mark at the size its host surface requests.
 * @param props - Host-supplied mark presentation.
 * @returns the product logo image.
 */
export function OfficialBrandMark({ size }: SidebarBrandMarkOwnerProps) {
  return <img src={logo} width={size} height={size} alt="" />
}

/**
 * Render the product name from the brand dictionary.
 * @param props - Locale seat of the `brand.official` namespace.
 * @returns the product name.
 */
export function OfficialBrandName({ t }: PropsLocale<'brand.official'>) {
  return <strong>{t('name')}</strong>
}
