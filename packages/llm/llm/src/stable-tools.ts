/** Keep declaration order independent of plugin startup order. Never reorder
 * messages, schema fields, or declarations sharing a name. */
export function stableTools<T extends { readonly name: string }>(tools: readonly T[] | undefined): readonly T[] | undefined {
  if (!tools?.some((tool, i) => i > 0 && tools[i - 1]!.name > tool.name)) return tools
  return [...tools].sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0)
}
