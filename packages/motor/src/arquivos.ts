import type { Arquivo, Estado, No, Pasta, SementeArquivo } from './tipos.ts'
import { MB } from './tipos.ts'
import { escreverCertificado } from './util.ts'

/** Resolve `.` e `..` e devolve sempre um caminho absoluto, sem barra no fim. */
export function normalizar(caminho: string, base = '/'): string {
  const partes: string[] = []
  for (const p of (caminho.startsWith('/') ? caminho : `${base}/${caminho}`).split('/')) {
    if (!p || p === '.') continue
    if (p === '..') partes.pop()
    else partes.push(p)
  }
  return `/${partes.join('/')}`
}
export const juntar = (a: string, b: string) => (a === '/' ? `/${b}` : `${a}/${b}`)
export const nomeDe = (c: string) => c.slice(c.lastIndexOf('/') + 1)
export const paiDe = (c: string) => c.slice(0, c.lastIndexOf('/')) || '/'

const enc = new TextEncoder()
export const bytesDe = (s: string) => enc.encode(s).length

export function buscar(raiz: Pasta, caminho: string): No | null {
  let no: No = raiz
  for (const p of caminho.split('/')) {
    if (!p) continue
    if (no.tipo !== 'dir') return null
    const f: No | undefined = Object.hasOwn(no.filhos, p) ? no.filhos[p] : undefined
    if (!f) return null
    no = f
  }
  return no
}

export function novaPasta(e: Estado, dono = 'root'): Pasta {
  return { tipo: 'dir', filhos: {}, dono, mtime: e.agora, inode: e.sequencia.inode++ }
}

export function garantirPasta(e: Estado, caminho: string, dono = 'root'): Pasta {
  let no = e.raiz
  for (const p of caminho.split('/')) {
    if (!p) continue
    let f = Object.hasOwn(no.filhos, p) ? no.filhos[p] : undefined
    if (!f || f.tipo !== 'dir') { f = novaPasta(e, dono); no.filhos[p] = f }
    no = f
  }
  return no
}

/** Cria ou substitui um arquivo, sem conferir espaço (quem confere é o servidor). */
export function por(e: Estado, caminho: string, dados: Partial<Arquivo>): Arquivo {
  const pasta = garantirPasta(e, paiDe(caminho))
  const a: Arquivo = {
    tipo: 'arq', dono: 'root', mtime: e.agora, inode: e.sequencia.inode++,
    tamanho: dados.conteudo !== undefined ? bytesDe(dados.conteudo) : 0, ...dados,
  }
  pasta.filhos[nomeDe(caminho)] = a
  pasta.mtime = e.agora
  return a
}

export function semear(e: Estado, caminho: string, s: SementeArquivo): void {
  if (caminho.endsWith('/')) { garantirPasta(e, caminho); return }
  if (typeof s === 'string') por(e, caminho, { conteudo: s })
  else if ('certificado' in s) por(e, caminho, { conteudo: escreverCertificado(s.certificado.dominio, Date.parse(s.certificado.de) / 1000, Date.parse(s.certificado.ate) / 1000) })
  else if ('mb' in s) por(e, caminho, { tamanho: Math.round(s.mb * MB), ...('texto' in s ? { conteudo: s.texto } : {}), dono: s.dono ?? 'root', mtime: s.em ? Date.parse(s.em) / 1000 : e.agora - (s.diasAtras ?? 0) * 86400 })
  else por(e, caminho, { conteudo: s.texto, executavel: s.executavel, dono: s.dono ?? 'root' })
}

export function tirar(raiz: Pasta, caminho: string): No | null {
  const pai = buscar(raiz, paiDe(caminho))
  if (!pai || pai.tipo !== 'dir') return null
  const no = pai.filhos[nomeDe(caminho)]
  if (!no) return null
  delete pai.filhos[nomeDe(caminho)]
  return no
}

export function tamanhoDe(no: No): number {
  if (no.tipo === 'arq') return no.tamanho
  let t = 4096
  for (const k in no.filhos) t += tamanhoDe(no.filhos[k]!)
  return t
}

export function* percorrer(no: No, caminho: string): Generator<[string, No]> {
  yield [caminho, no]
  if (no.tipo === 'dir') for (const k of Object.keys(no.filhos).sort()) yield* percorrer(no.filhos[k]!, juntar(caminho, k))
}
