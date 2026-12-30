import fs from 'node:fs'

const mode = process.env.ORKIT_MODE ?? 'dev'
const outDir = `.output/dist_${mode}`

fs.mkdirSync(outDir, { recursive: true })
fs.writeFileSync(`${outDir}/api.txt`, `api build\nmode=${mode}\n`)
console.log(`[api] ${outDir}/api.txt`)
