// The work of `.agents` a tool call touched: Read, Edit, Write and the rest
// name their file in `file_path` (NotebookEdit in `notebook_path`). The block
// checks that the folder is a work; this only finds it. Pure.

function record(v: unknown): Record<string, unknown> | null {
  return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null
}

/** The folder `/…/.agents/<work>` of the file a tool's input names, or undefined. */
export function workOf(input: unknown): string | undefined {
  const inp = record(input)
  const path = inp?.file_path ?? inp?.notebook_path
  if (typeof path !== 'string' || !path.startsWith('/')) return undefined
  const m = /^(.*\/\.agents\/[^/]+)\/./.exec(path)
  return m?.[1]
}
