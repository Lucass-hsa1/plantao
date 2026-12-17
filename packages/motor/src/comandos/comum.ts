import type { Passos } from '../servidor.ts'
import type { Contexto } from '../shell/interprete.ts'

export type TipoArg = 'caminho' | 'conteiner' | 'pid' | 'imagem' | 'servico' | 'volume' | 'processo' | 'endereco' | 'comando' | 'texto' | 'dentro'
export interface Opcao { v: string; d: string; arg?: TipoArg | string[] }
export interface Uso { resumo: string; opcoes?: Opcao[]; args?: TipoArg[]; sub?: Record<string, Uso>; mexe?: boolean }
export type Grupo = 'maquina' | 'conteineres' | 'registros' | 'arquivos' | 'agir' | 'outros'
export interface DefComando extends Uso { nome: string; grupo: Grupo; faz(c: Contexto): number | Passos }

export interface Lidos { tem(...f: string[]): boolean; valor(...f: string[]): string | undefined; valores(f: string): string[]; resto: string[]; estranha?: string }

/**
 * Lê opções no estilo GNU: `-lh`, `-n 5`, `-n5`, `--tail=5`, `--tail 5`, `--`.
 * `comValor` diz quais pedem argumento; `param` para no primeiro argumento solto
 * (necessário em `docker exec c ls -la`, onde `-la` não é do docker).
 */
export function ler(args: string[], comValor: string[] = [], opc: { param?: boolean; conhecidas?: string } = {}): Lidos {
  const f = new Map<string, string[]>()
  const resto: string[] = []
  let estranha: string | undefined
  const por = (k: string, v = '') => f.set(k, [...(f.get(k) ?? []), v])
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!
    if (a === '--') { resto.push(...args.slice(i + 1)); break }
    if (a.startsWith('--')) {
      const [k, v] = a.includes('=') ? [a.slice(0, a.indexOf('=')), a.slice(a.indexOf('=') + 1)] : [a, undefined]
      if (v !== undefined) por(k, v)
      else if (comValor.includes(k)) por(k, args[++i] ?? '')
      else por(k)
    } else if (a.startsWith('-') && a.length > 1 && !/^-\d+$/.test(a)) {
      for (let j = 1; j < a.length; j++) {
        const k = `-${a[j]}`
        if (opc.conhecidas !== undefined && !opc.conhecidas.includes(a[j]!)) estranha ??= a[j]
        if (comValor.includes(k)) { por(k, a.slice(j + 1) || (args[++i] ?? '')); break }
        por(k)
      }
    } else if (/^-\d+$/.test(a)) por('-#', a.slice(1))
    else {
      resto.push(a)
      if (opc.param) { resto.push(...args.slice(i + 1)); break }
    }
  }
  return { tem: (...k) => k.some((x) => f.has(x)), valor: (...k) => k.map((x) => f.get(x)?.at(-1)).find((x) => x !== undefined), valores: (k) => f.get(k) ?? [], resto, estranha }
}

/** Moldes do Docker: `{{.Names}}`, `{{.State.Status}}`, `{{json .Config}}`, `\t`. */
export function molde(m: string, obj: unknown): string {
  return m.replace(/\\t/g, '\t').replace(/\\n/g, '\n').replace(/\{\{\s*(json\s+)?\.?([\w.]*)\s*\}\}/g, (_, json: string | undefined, caminho: string) => {
    let v: unknown = obj
    for (const k of caminho.split('.').filter(Boolean)) v = (v as Record<string, unknown> | undefined)?.[k]
    if (json || (typeof v === 'object' && v !== null)) return JSON.stringify(v)
    return v === undefined ? '<no value>' : String(v)
  })
}

export const linhas = (s: string): string[] => { const l = s.split('\n'); if (l.at(-1) === '') l.pop(); return l }
export const juntarLinhas = (l: string[]): string => (l.length ? `${l.join('\n')}\n` : '')
