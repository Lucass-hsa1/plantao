/**
 * Gera `packages/motor/dist`: o motor em JavaScript, com os tipos e um package.json
 * próprio. Dá para instalar em outro projeto com `npm install CAMINHO/packages/motor/dist`.
 */
import { execFileSync } from 'node:child_process'
import { copyFileSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const aqui = (p) => fileURLToPath(new URL(p, import.meta.url))
rmSync(aqui('dist'), { recursive: true, force: true })
execFileSync('npx', ['tsc', '-p', aqui('tsconfig.pacote.json')], { stdio: 'inherit' })
const { exports: _, ...p } = JSON.parse(readFileSync(aqui('package.json'), 'utf8'))
writeFileSync(aqui('dist/package.json'), `${JSON.stringify({ ...p, exports: { '.': { types: './index.d.ts', default: './index.js' } } }, null, 2)}\n`)
copyFileSync(aqui('../../LICENSE'), aqui('dist/LICENSE'))
console.log('Pronto em packages/motor/dist')
