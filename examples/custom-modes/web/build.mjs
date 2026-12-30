import fs from 'node:fs'

const mode = process.env.ORKIT_MODE ?? 'dev'
const variantArg = process.argv.find(arg => arg.startsWith('--variant='))
const variant = variantArg ? variantArg.slice('--variant='.length) : mode
const outDir = `.output/dist_${mode}`

fs.mkdirSync(outDir, { recursive: true })
fs.writeFileSync(
  `${outDir}/index.html`,
  `<html><body>web demo<br>mode=${mode}<br>variant=${variant}</body></html>\n`,
)
console.log(`[web] ${outDir}/index.html (variant=${variant})`)
