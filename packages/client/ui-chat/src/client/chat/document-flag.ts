/** Device presentation flags that EvenDeeper General settings mirror onto the document element. */
import { useSyncExternalStore } from 'react'

/**
 * Follow one boolean attribute of `document.documentElement`.
 * @param name - attribute name, such as `data-even-hide-thinking`.
 * @returns whether the attribute is present; false during server rendering.
 */
export function useDocumentFlag(name: string): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const observer = new MutationObserver(onChange)
      observer.observe(document.documentElement, { attributes: true, attributeFilter: [name] })
      return () => { observer.disconnect() }
    },
    () => document.documentElement.hasAttribute(name),
    () => false,
  )
}
