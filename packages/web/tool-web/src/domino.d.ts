/**
 * Ambient module declaration for `@mixmark-io/domino`, turndown's DOM implementation. Its bundled
 * typings declare the module under the name `domino`, so only the parser entry used here is declared.
 */
declare module '@mixmark-io/domino' {
  /** Parse an HTML string into a detached document; scripts never run. */
  export function createDocument(html?: string, force?: boolean): Document
}
