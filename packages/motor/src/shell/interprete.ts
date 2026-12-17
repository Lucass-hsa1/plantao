import * as fs from '../arquivos.ts'
import { acharComando, DENTRO_DO_CONTEINER, DE_VERDADE, SO_DENTRO } from '../comandos/registro.ts'
import type { Passos, Saida, Servidor, Sessao } from '../servidor.ts'
import type { Processo } from '../tipos.ts'
import { curinga } from '../util.ts'
import { analisar, ErroDeSintaxe, type Comando, type Lista, type Palavra, type Redir } from './analise.ts'

/** O que cada comando recebe. */
export interface Contexto {
  srv: Servidor
  sessao: Sessao
  args: string[]
  nome: string
  entrada: string | null
  /** Bytes sem texto que passam pelo cano (o `pg_dump` de um banco de 600 MB). */
  volumeEntrada: number
  /** Escrevendo direto na tela de alguém? */
  tty: boolean
  out(s: string): void
  err(s: string): void
  volume(bytes: number): void
  quadro(s: string): void
  /** Aparece no `ps` enquanto o comando roda; some quando ele termina. */
  ocupar(cpu: number, kernel: number, memMb?: number): Processo
  rodar(palavras: string[], entrada?: string | null): Passos
}

/** Faz uma pergunta no terminal e espera. Sem ninguém do outro lado, a resposta é vazia. */
export function* perguntar(c: Contexto, texto: string): Generator<number, string, void> {
  c.out(texto)
  const t = c.srv.atual
  if (!c.tty || !t) { c.out('\n'); return '' }
  const p: { resposta?: string } = {}
  t.pergunta = p
  while (p.resposta === undefined) yield 1
  t.pergunta = undefined
  c.out(`${p.resposta}\n`)
  return p.resposta
}

interface Fios { entrada: string | null; volumeEntrada: number; out: Saida; err: Saida; tty: boolean; volume(b: number): void }

const SEM_VOLUME = () => {}

export function* rodarLinha(srv: Servidor, linha: string, sessao: Sessao, saida: Saida, tty = true): Passos {
  let lista: Lista
  try { lista = analisar(linha) } catch (e) {
    if (!(e instanceof ErroDeSintaxe)) throw e
    saida.texto(`bash: ${e.message}\n`, true)
    return 2
  }
  return yield* rodarLista(srv, lista, sessao, { entrada: null, volumeEntrada: 0, out: saida, err: saida, tty, volume: SEM_VOLUME })
}

function* rodarLista(srv: Servidor, lista: Lista, s: Sessao, f: Fios): Passos {
  let cod = s.ultimoCodigo
  let pula = false
  for (const it of lista) {
    if (!pula) {
      if (it.depois === '&') {
        const sub = { ...s, env: { ...s.env } }
        srv.agendar('&', rodarCano(srv, it.cano.comandos, sub, { ...f, tty: false }), sub, f.out, srv.causa)
        cod = 0
      } else {
        cod = yield* rodarCano(srv, it.cano.comandos, s, f)
        if (it.cano.nega) cod = cod ? 0 : 1
      }
      s.ultimoCodigo = cod
    }
    pula = it.depois === '&&' ? cod !== 0 : it.depois === '||' ? cod === 0 : false
  }
  return cod
}

function* rodarCano(srv: Servidor, cmds: Comando[], s: Sessao, f: Fios): Passos {
  let entrada = f.entrada
  let volumeEntrada = f.volumeEntrada
  let cod = 0
  for (const [i, c] of cmds.entries()) {
    if (i === cmds.length - 1) return yield* rodarComando(srv, c, s, { ...f, entrada, volumeEntrada })
    let buf = ''
    let vol = 0
    const cano: Saida = { texto: (t) => { buf += t }, quadro: (t) => { buf = t } }
    cod = yield* rodarComando(srv, c, s, { ...f, entrada, volumeEntrada, out: cano, tty: false, volume: (b) => { vol += b } })
    entrada = buf
    volumeEntrada = vol
  }
  return cod
}

function* rodarComando(srv: Servidor, c: Comando, s: Sessao, f: Fios): Passos {
  const ab = yield* abrirRedirs(srv, c.redirs, s, f)
  if (!ab) return 1
  let cod = 0
  try {
    if (c.t === 'simples') cod = yield* simples(srv, c, s, ab.fios)
    else if (c.t === 'grupo') cod = yield* rodarLista(srv, c.corpo, s, ab.fios)
    else if (c.t === 'if') {
      let foi = false
      for (const r of c.ramos) if ((yield* rodarLista(srv, r.cond, s, ab.fios)) === 0) { cod = yield* rodarLista(srv, r.corpo, s, ab.fios); foi = true; break }
      if (!foi && c.senao) cod = yield* rodarLista(srv, c.senao, s, ab.fios)
    } else if (c.t === 'for') {
      const vals: string[] = []
      for (const p of c.lista) vals.push(...(yield* expandir(srv, p, s)))
      for (const v of vals) { s.env[c.nome] = v; cod = yield* rodarLista(srv, c.corpo, s, ab.fios) }
    } else {
      for (let n = 0; ((yield* rodarLista(srv, c.cond, s, ab.fios)) === 0) !== c.ate; n++) {
        cod = yield* rodarLista(srv, c.corpo, s, ab.fios)
        // Laço sem `sleep` não pode travar o navegador: cede um segundo de vez em quando.
        if (n % 50 === 49) yield 1
      }
    }
  } finally { if (!ab.fechar()) { f.err.texto('bash: write error: No space left on device\n', true); cod = 1 } }
  return cod
}

function* abrirRedirs(srv: Servidor, redirs: Redir[], s: Sessao, f: Fios): Generator<number, { fios: Fios; fechar(): boolean } | null, void> {
  const fios = { ...f }
  const fechos: (() => boolean)[] = []
  for (const r of redirs) {
    if (r.modo === 'juntar') { if (r.fd === 2) fios.err = fios.out; else fios.out = fios.err; continue }
    const alvo = (yield* expandir(srv, r.alvo!, s)).join(' ')
    const c = srv.resolver(s, alvo)
    if (r.modo === 'ler') {
      const n = srv.no(c, s)
      if (n?.tipo !== 'arq') { f.err.texto(`bash: ${alvo}: ${n ? 'Is a directory' : 'No such file or directory'}\n`, true); return null }
      fios.entrada = srv.lerArquivo(n)
      fios.volumeEntrada = n.conteudo === undefined && !n.registroDe ? n.tamanho : 0
      continue
    }
    if (alvo === '/dev/null') {
      const nada: Saida = { texto: () => {}, quadro: () => {} }
      if (r.fd === 1) { fios.out = nada; fios.volume = SEM_VOLUME; fios.tty = false }
      if (r.fd === 2 || r.ambos) fios.err = nada
      continue
    }
    const pai = srv.no(fs.paiDe(c))
    if (pai?.tipo !== 'dir' || srv.no(c)?.tipo === 'dir') { f.err.texto(`bash: ${alvo}: ${pai?.tipo === 'dir' ? 'Is a directory' : 'No such file or directory'}\n`, true); return null }
    let buf = ''
    let vol = 0
    const arq: Saida = { texto: (t) => { buf += t }, quadro: (t) => { buf = t } }
    if (r.modo === 'criar') srv.gravar(c, '')
    if (r.fd === 1) { fios.out = arq; fios.tty = false; fios.volume = (b) => { vol += b } }
    if (r.fd === 2 || r.ambos) fios.err = arq
    fechos.push(() => (buf || vol ? srv.gravar(c, buf, { somar: r.modo === 'somar', volume: vol }) : true))
  }
  return { fios, fechar: () => fechos.map((x) => x()).every(Boolean) }
}

function* simples(srv: Servidor, c: Extract<Comando, { t: 'simples' }>, s: Sessao, f: Fios): Passos {
  const env: Record<string, string> = {}
  for (const v of c.env) env[v.nome] = (yield* expandir(srv, v.valor, s)).join(' ')
  const palavras: string[] = []
  for (const p of c.palavras) palavras.push(...(yield* expandir(srv, p, s)))
  if (!palavras.length) { Object.assign(s.env, env); return 0 }
  return yield* chamar(srv, palavras, s, f)
}

/** `$0`, `$1`... e `$#` de um script. */
export const posicionais = (nome: string, args: string[]): Record<string, string> => ({ 1: '', 2: '', 0: nome, '#': String(args.length), '@': args.join(' '), ...Object.fromEntries(args.map((a, i) => [String(i + 1), a])) })

/** Acha o comando, monta o contexto e garante que o processo some no fim. */
export function* chamar(srv: Servidor, palavras: string[], s: Sessao, f: Fios): Passos {
  const [nome, ...args] = palavras as [string, ...string[]]
  const curto = nome.includes('/') ? fs.nomeDe(nome) : nome
  const erro = (t: string) => f.err.texto(t, true)

  if (nome.includes('/')) {
    const n = srv.no(srv.resolver(s, nome), s)
    if (n?.tipo === 'arq' && n.conteudo !== undefined) {
      if (!n.executavel) { erro(`bash: ${nome}: Permission denied\n`); return 126 }
      return yield* rodarLista(srv, analisar(n.conteudo.replace(/^#!.*\n/, '\n')), { ...s, env: { ...s.env, ...posicionais(nome, args) } }, f)
    }
    if (!/^(\/usr)?\/s?bin\//.test(nome)) { erro(`bash: ${nome}: No such file or directory\n`); return 127 }
  }
  const cmd = acharComando(curto)
  if (!cmd || (s.conteiner ? !DENTRO_DO_CONTEINER.has(curto) : SO_DENTRO[curto])) {
    if (s.conteiner) erro(`sh: ${nome}: not found\n`)
    else if (SO_DENTRO[curto]) erro(`bash: ${nome}: command not found\nplantão: ele mora no contêiner. Tente \`docker exec ${SO_DENTRO[curto]} ${nome}\`.\n`)
    else if (DE_VERDADE[curto]) erro(`plantão: \`${curto}\` existe no Linux de verdade, mas não neste simulador. ${DE_VERDADE[curto]}\n`)
    else erro(`bash: ${nome}: command not found\n`)
    return 127
  }
  let proc: Processo | null = null
  const ctx: Contexto = {
    srv, sessao: s, args, nome: curto, entrada: f.entrada, volumeEntrada: f.volumeEntrada, tty: f.tty,
    out: (t) => f.out.texto(t, false), err: erro, volume: f.volume, quadro: (t) => f.out.quadro(t),
    ocupar(cpu, kernel, memMb = 3) {
      proc ??= srv.nascer({ nome: curto, comando: palavras.join(' '), memMb, conteiner: s.conteiner, ppid: s.conteiner ? (srv.estado.processos.find((p) => p.conteiner === s.conteiner && p.nome === 'containerd-shim')?.pid ?? 1) : (srv.estado.processos.find((p) => p.nome === 'bash')?.pid ?? 1) })
      proc.cpuQuer = cpu; proc.cpuKernel = kernel; proc.estado = cpu > 0.5 ? 'R' : 'S'
      if (srv.atual) srv.atual.pid = proc.pid
      return proc
    },
    rodar: (p, entrada = f.entrada) => chamar(srv, p, s, { ...f, entrada }),
  }
  try {
    const r = cmd.faz(ctx)
    return typeof r === 'number' ? r : yield* r
  } finally {
    const p = proc as Processo | null
    if (p) { const i = srv.estado.processos.indexOf(p); if (i >= 0) srv.estado.processos.splice(i, 1) }
  }
}

/** Expansão na ordem do shell: variáveis e `$()`, separação em palavras, curingas. */
function* expandir(srv: Servidor, p: Palavra, s: Sessao): Generator<number, string[], void> {
  // Cada campo guarda o texto e, em paralelo, o padrão com as aspas protegidas.
  let campos: { v: string; pad: string; tem: boolean }[] = [{ v: '', pad: '', tem: false }]
  const por = (v: string, aspas: boolean) => {
    const c = campos.at(-1)!
    c.v += v
    c.pad += aspas ? v.replace(/[*?[]/g, '\\$&') : v
    c.tem ||= aspas || v !== ''
  }
  for (const x of p) {
    if (x.t === 'texto') { por(x.v, x.aspas); continue }
    let v: string
    if (x.t === 'var') v = x.nome === '?' ? String(s.ultimoCodigo) : x.nome === '$' ? '2041' : (s.env[x.nome] ?? '')
    else {
      let buf = ''
      const saida: Saida = { texto: (t, e) => { if (!e) buf += t }, quadro: (t) => { buf = t } }
      yield* rodarLinha(srv, x.linha, s, saida, false)
      v = buf.replace(/\n+$/, '')
    }
    if (x.aspas) { por(v, true); continue }
    const ps = v.split(/\s+/)
    ps.forEach((q, i) => { if (i) campos.push({ v: '', pad: '', tem: false }); por(q, false) })
  }
  campos = campos.filter((c) => c.tem)
  return campos.flatMap((c) => {
    if (!/(^|[^\\])[*?[]/.test(c.pad)) return [c.v]
    const a = globo(srv, c.v, s)
    return a.length ? a : [c.v]
  })
}

function globo(srv: Servidor, padrao: string, s: Sessao): string[] {
  const abs = padrao.startsWith('/')
  let atuais = [abs ? '' : '.']
  for (const parte of padrao.split('/').filter(Boolean)) {
    const prox: string[] = []
    for (const a of atuais) {
      const no = srv.no(srv.resolver(s, a || '/'), s)
      if (no?.tipo !== 'dir') continue
      if (!/[*?[]/.test(parte)) { if (parte in no.filhos) prox.push(`${a}/${parte}`); continue }
      const re = curinga(parte)
      for (const k of Object.keys(no.filhos).sort()) if (re.test(k) && (!k.startsWith('.') || parte.startsWith('.'))) prox.push(`${a}/${k}`)
    }
    atuais = prox
  }
  return atuais.map((x) => (abs ? x : x.slice(2)))
}
