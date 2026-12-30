/** 简单的等宽表格，避免引入依赖。 */
export function formatTable(headers: string[], rows: string[][]): string {
  const widths = headers.map((header, index) =>
    Math.max(header.length, ...rows.map(row => row[index]?.length ?? 0)),
  )
  const render = (row: string[]): string =>
    row
      .map((cell, index) => (cell ?? '').padEnd(widths[index] ?? 0))
      .join('  ')
      .trimEnd()
  return [render(headers), ...rows.map(render)].join('\n')
}
