/**
 * Analisador do shell. Um subconjunto honesto do `sh`: aspas, variáveis,
 * `$(...)`, curingas, canos, redirecionamentos, `&&`/`||`/`;`/`&`, `for`,
 * `while`, `if` e subshell. O que não cabe aqui vira erro de sintaxe, nunca
 * um resultado errado em silêncio.
 */

export type Parte =
  | { t: 'texto'; v: string; aspas: boolean }
  | { t: 'var'; nome: string; aspas: boolean }
  | { t: 'cmd'; linha: string; aspas: boolean }
export type Palavra = Parte[]

export interface Redir { fd: 0 | 1 | 2; modo: 'ler' | 'criar' | 'somar' | 'juntar'; alvo?: Palavra; ambos?: boolean }

export type Comando =
  | { t: 'simples'; env: { nome: string; valor: Palavra }[]; palavras: Palavra[]; redirs: Redir[] }
  | { t: 'for'; nome: string; lista: Palavra[]; corpo: Lista; redirs: Redir[] }
  | { t: 'while'; ate: boolean; cond: Lista; corpo: Lista; redirs: Redir[] }
  | { t: 'if'; ramos: { cond: Lista; corpo: Lista }[]; senao?: Lista; redirs: Redir[] }
  | { t: 'grupo'; corpo: Lista; redirs: Redir[] }

export interface Cano { nega: boolean; comandos: Comando[] }
export interface Item { cano: Cano; depois: ';' | '&&' | '||' | '&' }
export type Lista = Item[]

type Ficha = { t: 'palavra'; v: Palavra } | { t: 'op'; v: string }

export class ErroDeSintaxe extends Error {}

const OPS = ['2>&1', '1>&2', '>&2', '&>>', '2>>', '&>', '2>', '1>', '>>', '&&', '||', ';;', '>', '<', '|', '&', ';', '(', ')', '\n']

function fichas(s: string): Ficha[] {
  const r: Ficha[] = []
  let p: Palavra = []
  let aberta = false
  let i = 0
  const lit = (v: string, aspas: boolean) => {
    const u = p.at(-1)
    if (u?.t === 'texto' && u.aspas === aspas) u.v += v
    else p.push({ t: 'texto', v, aspas })
    aberta = true
  }
  const fechar = () => { if (aberta) r.push({ t: 'palavra', v: p }); p = []; aberta = false }
  /** Lê `$x`, `${x}`, `$(...)` a partir de i; devolve falso se for só um cifrão. */
  const cifrao = (aspas: boolean): boolean => {
    if (s[i + 1] === '(') {
      let n = 1
      let j = i + 2
      for (; j < s.length && n > 0; j++) { if (s[j] === '(') n++; else if (s[j] === ')') n-- }
      if (n) throw new ErroDeSintaxe("unexpected EOF while looking for matching `)'")
      p.push({ t: 'cmd', linha: s.slice(i + 2, j - 1), aspas })
      i = j
    } else {
      const m = /^\$(?:\{(\w+|\?)\}|(\w+|[?$#@*]))/.exec(s.slice(i))
      if (!m) return false
      p.push({ t: 'var', nome: (m[1] ?? m[2])!, aspas })
      i += m[0].length
    }
    aberta = true
    return true
  }
  while (i < s.length) {
    const c = s[i]!
    if (c === ' ' || c === '\t') { fechar(); i++; continue }
    if (c === '#' && !aberta) { while (i < s.length && s[i] !== '\n') i++; continue }
    if (c === '\\') { if (s[i + 1] === '\n') { i += 2; continue } if (i + 1 < s.length) lit(s[i + 1]!, true); i += 2; continue }
    if (c === "'") {
      const f = s.indexOf("'", i + 1)
      if (f < 0) throw new ErroDeSintaxe("unexpected EOF while looking for matching `''")
      lit(s.slice(i + 1, f), true); i = f + 1; continue
    }
    if (c === '"') {
      i++
      lit('', true)
      while (s[i] !== '"') {
        if (i >= s.length) throw new ErroDeSintaxe('unexpected EOF while looking for matching `"\'')
        if (s[i] === '\\' && '"\\$`'.includes(s[i + 1] ?? ' ')) { lit(s[i + 1]!, true); i += 2 } else if (s[i] === '$' && cifrao(true)) { /* já andou */ } else lit(s[i++]!, true)
      }
      i++; continue
    }
    if (c === '`') {
      const f = s.indexOf('`', i + 1)
      if (f < 0) throw new ErroDeSintaxe("unexpected EOF while looking for matching ``'")
      p.push({ t: 'cmd', linha: s.slice(i + 1, f), aspas: false }); aberta = true; i = f + 1; continue
    }
    if (c === '$' && cifrao(false)) continue
    const op = OPS.find((o) => s.startsWith(o, i) && !(aberta && /^[12]/.test(o)))
    if (op) { fechar(); r.push({ t: 'op', v: op }); i += op.length; continue }
    lit(c, false); i++
  }
  fechar()
  return r
}

const pura = (p?: Palavra) => (p?.length === 1 && p[0]!.t === 'texto' && !p[0]!.aspas ? p[0]!.v : null)
const FECHA = new Set(['do', 'done', 'then', 'else', 'elif', 'fi', '}'])

export function analisar(linha: string): Lista {
  const f = fichas(linha)
  let i = 0
  const op = (v: string) => { const x = f[i]; if (x?.t === 'op' && x.v === v) { i++; return true } return false }
  const chave = (): string | null => { const x = f[i]; return x?.t === 'palavra' ? pura(x.v) : null }
  const ruim = (): never => {
    const x = f[i]
    const v = !x ? 'newline' : x.t === 'op' ? (x.v === '\n' ? 'newline' : x.v) : (pura(x.v) ?? 'word')
    throw new ErroDeSintaxe(x ? `syntax error near unexpected token \`${v}'` : 'syntax error: unexpected end of file')
  }
  const exige = (k: string) => { pular(); if (chave() !== k) ruim(); i++ }
  const pular = () => { while (f[i]?.t === 'op' && (f[i]!.v === '\n' || f[i]!.v === ';')) i++ }

  function redir(): Redir | null {
    const x = f[i]
    if (x?.t !== 'op') return null
    if (x.v === '2>&1') { i++; return { fd: 2, modo: 'juntar' } }
    if (x.v === '>&2' || x.v === '1>&2') { i++; return { fd: 1, modo: 'juntar' } }
    const tab: Record<string, Redir> = {
      '>': { fd: 1, modo: 'criar' }, '1>': { fd: 1, modo: 'criar' }, '>>': { fd: 1, modo: 'somar' }, '2>': { fd: 2, modo: 'criar' }, '2>>': { fd: 2, modo: 'somar' },
      '&>': { fd: 1, modo: 'criar', ambos: true }, '&>>': { fd: 1, modo: 'somar', ambos: true }, '<': { fd: 0, modo: 'ler' },
    }
    const d = tab[x.v as string]
    if (!d) return null
    i++
    const alvo = f[i]
    if (alvo?.t !== 'palavra') return ruim()
    i++
    return { ...d, alvo: alvo.v }
  }
  const redirs = () => { const r: Redir[] = []; for (let x = redir(); x; x = redir()) r.push(x); return r }

  function comando(): Comando {
    if (op('(')) { const corpo = lista(); if (!op(')')) ruim(); return { t: 'grupo', corpo, redirs: redirs() } }
    const k = chave()
    if (k === '{') { i++; const corpo = lista(); exige('}'); return { t: 'grupo', corpo, redirs: redirs() } }
    if (k === 'for') {
      i++
      const nome = chave() ?? ruim()
      i++
      exige('in')
      const l: Palavra[] = []
      while (f[i]?.t === 'palavra') l.push((f[i++] as { v: Palavra }).v)
      exige('do'); const corpo = lista(); exige('done')
      return { t: 'for', nome, lista: l, corpo, redirs: redirs() }
    }
    if (k === 'while' || k === 'until') {
      i++
      const cond = lista(); exige('do'); const corpo = lista(); exige('done')
      return { t: 'while', ate: k === 'until', cond, corpo, redirs: redirs() }
    }
    if (k === 'if') {
      const ramos: { cond: Lista; corpo: Lista }[] = []
      let senao: Lista | undefined
      do { i++; const cond = lista(); exige('then'); ramos.push({ cond, corpo: lista() }); pular() } while (chave() === 'elif')
      if (chave() === 'else') { i++; senao = lista() }
      exige('fi')
      return { t: 'if', ramos, senao, redirs: redirs() }
    }
    if (k && FECHA.has(k)) ruim()
    const c: Comando = { t: 'simples', env: [], palavras: [], redirs: [] }
    for (;;) {
      const x = f[i]
      if (x?.t === 'palavra') {
        const p0 = x.v[0]
        const m = !c.palavras.length && p0?.t === 'texto' && !p0.aspas ? /^([A-Za-z_]\w*)=(.*)$/s.exec(p0.v) : null
        if (m) c.env.push({ nome: m[1]!, valor: [{ t: 'texto', v: m[2]!, aspas: true }, ...x.v.slice(1)] })
        else c.palavras.push(x.v)
        i++
        continue
      }
      const r = redir()
      if (!r) break
      c.redirs.push(r)
    }
    if (!c.palavras.length && !c.env.length && !c.redirs.length) ruim()
    return c
  }
  function lista(): Lista {
    const l: Lista = []
    for (;;) {
      pular()
      const k = chave()
      const x = f[i]
      if (!x || (x.t === 'op' && x.v === ')') || (k && FECHA.has(k))) return l
      let nega = false
      if (k === '!') { nega = true; i++ }
      const cano: Cano = { nega, comandos: [comando()] }
      while (op('|')) { while (op('\n')); cano.comandos.push(comando()) }
      let depois: Item['depois'] = ';'
      if (op('&&')) depois = '&&'
      else if (op('||')) depois = '||'
      else if (op('&')) depois = '&'
      else if (f[i] && !op(';') && !op('\n') && !(f[i]!.t === 'op' && f[i]!.v === ')')) ruim()
      l.push({ cano, depois })
      if ((depois === '&&' || depois === '||') && !f[i]) ruim()
    }
  }
  const l = lista()
  if (i < f.length) ruim()
  return l
}
