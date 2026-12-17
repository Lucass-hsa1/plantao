import { GB, KB, MB } from './tipos.ts'

/** Tamanho como o coreutils mostra (`-h`): arredonda para cima, uma casa abaixo de 10. */
export function humano(bytes: number): string {
  if (bytes <= 0) return '0'
  const un = ['', 'K', 'M', 'G', 'T']
  let i = 0
  let v = bytes
  while (v >= 1024 && i < un.length - 1) { v /= 1024; i++ }
  if (i === 0) return String(Math.ceil(v))
  if (v < 10) {
    const r = Math.ceil(v * 10) / 10
    return r >= 10 ? `10${un[i]}` : `${r.toFixed(1)}${un[i]}`
  }
  const r = Math.ceil(v)
  return r >= 1024 && i < un.length - 1 ? `1.0${un[i + 1]}` : `${r}${un[i]}`
}

/** Tamanho como o Docker mostra: base 1000, três algarismos. */
export function humanoDocker(bytes: number): string {
  const un = ['B', 'kB', 'MB', 'GB', 'TB']
  let i = 0
  let v = bytes
  while (v >= 1000 && i < un.length - 1) { v /= 1000; i++ }
  return `${Number(v.toPrecision(i ? 4 : 3))}${un[i]}`
}

export function lerTamanho(s: string): number | null {
  const m = /^(\d+(?:\.\d+)?)([KMG]?)(?:i?B)?$/i.exec(s)
  if (!m) return null
  const f = { '': 1, K: KB, M: MB, G: GB }[m[2]!.toUpperCase() as 'K'] ?? 1
  return Math.round(Number(m[1]) * f)
}

const dois = (n: number) => String(n).padStart(2, '0')
const MESES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const DIAS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

/** O servidor vive em UTC; o relógio é um número de segundos. */
export const data = (t: number) => new Date(t * 1000)
export const hora = (t: number) => { const d = data(t); return `${dois(d.getUTCHours())}:${dois(d.getUTCMinutes())}:${dois(d.getUTCSeconds())}` }
export const horaCurta = (t: number) => hora(t).slice(0, 5)
export const dataSyslog = (t: number) => { const d = data(t); return `${MESES[d.getUTCMonth()]} ${String(d.getUTCDate()).padStart(2)} ${hora(t)}` }
export const dataLs = (t: number) => dataSyslog(t).slice(0, 12)
export const dataIso = (t: number) => `${data(t).toISOString().slice(0, 19)}`
export const dataCompleta = (t: number) => { const d = data(t); return `${DIAS[d.getUTCDay()]} ${MESES[d.getUTCMonth()]} ${String(d.getUTCDate()).padStart(2)} ${hora(t)} UTC ${d.getUTCFullYear()}` }

/** "12 min", "1 h 05 min", "40 s". */
export function duracao(s: number): string {
  if (s < 60) return `${Math.round(s)} s`
  const m = Math.floor(s / 60)
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${dois(m % 60)} min`
}

/** "4 minutes", do jeito que o Docker fala. */
export function haQuanto(seg: number): string {
  const s = Math.max(0, Math.floor(seg))
  if (s < 1) return 'Less than a second'
  if (s === 1) return '1 second'
  if (s < 60) return `${s} seconds`
  const m = Math.floor(s / 60)
  if (m === 1) return 'About a minute'
  if (m < 60) return `${m} minutes`
  const h = Math.round(m / 60)
  if (h === 1) return 'About an hour'
  if (h < 48) return `${h} hours`
  const d = Math.floor(h / 24)
  if (d < 14) return `${d} days`
  if (d < 60) return `${Math.floor(d / 7)} weeks`
  return `${Math.floor(d / 30)} months`
}

/** Colunas alinhadas. `direita` lista os índices alinhados à direita. */
export function tabela(linhas: string[][], vao = 1, direita: number[] = []): string {
  if (!linhas.length) return ''
  const n = Math.max(...linhas.map((l) => l.length))
  const larg = Array.from({ length: n }, (_, i) => Math.max(...linhas.map((l) => (l[i] ?? '').length)))
  return linhas
    .map((l) => l.map((c, i) => (direita.includes(i) ? c.padStart(larg[i]!) : i === l.length - 1 ? c : c.padEnd(larg[i]!))).join(' '.repeat(vao)).trimEnd())
    .join('\n') + '\n'
}

/** Curinga de shell (`*`, `?`, `[abc]`) para expressão regular. */
export function curinga(p: string): RegExp {
  let r = ''
  for (let i = 0; i < p.length; i++) {
    const c = p[i]!
    if (c === '*') r += '[^/]*'
    else if (c === '?') r += '[^/]'
    else if (c === '[') {
      const f = p.indexOf(']', i + 1)
      if (f < 0) r += '\\['
      else { r += `[${p.slice(i + 1, f).replace(/^!/, '^')}]`; i = f }
    } else r += c.replace(/[.+^${}()|\\]/g, '\\$&')
  }
  return new RegExp(`^${r}$`)
}

// ── Certificados e cópias de banco: texto que se lê de volta ────────────────

export function escreverCertificado(dominio: string, de: number, ate: number): string {
  const b = btoa(JSON.stringify({ dominio, de, ate, emissor: 'Autoridade de Exemplo R3' }))
  return `-----BEGIN CERTIFICATE-----\n${b.match(/.{1,64}/g)!.join('\n')}\n-----END CERTIFICATE-----\n`
}
export function lerCertificado(texto: string): { dominio: string; de: number; ate: number; emissor: string } | null {
  const m = /-----BEGIN CERTIFICATE-----([\s\S]+?)-----END CERTIFICATE-----/.exec(texto)
  try { return m ? JSON.parse(atob(m[1]!.replace(/\s/g, ''))) : null } catch { return null }
}
/** "Mar 19 03:00:30 2026 GMT", como o openssl escreve. */
export const dataTls = (t: number) => `${dataSyslog(t)} ${data(t).getUTCFullYear()} GMT`

/** Começo e fim de um `pg_dump`. Sem a última linha, a cópia ficou pela metade. */
export const FIM_DO_DUMP = '-- PostgreSQL database dump complete'
export const dump = (pedidos: number | null, ate: string, inteiro = true) => `--\n-- PostgreSQL database dump\n--\n-- Dumped from database version 16.4\n${pedidos === null ? '' : `\nCREATE TABLE public.produtos (id integer, nome text, preco numeric);\nCREATE TABLE public.pedidos (id integer, cliente text, criado timestamp);\n\nCOPY public.pedidos (id, cliente, criado) FROM stdin;\n${pedidos}\tc-1190\t${ate}\n`}${inteiro ? `\\.\n\n--\n${FIM_DO_DUMP}\n--\n` : ''}`
