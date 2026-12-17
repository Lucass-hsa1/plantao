import * as fs from './arquivos.ts'
import { completar, type Sugestoes } from './completar.ts'
import { cronVence } from './cron.ts'
import { rodarLinha } from './shell/interprete.ts'
import type {
  Arquivo, Condicao, Conteiner, DefConteiner, DefServidor, Estado, Evento, Imagem, No, Pasta, Processo, Servico, Sinal, TipoEvento,
} from './tipos.ts'
import { GB, MB } from './tipos.ts'
import { duracao, humano, lerCertificado } from './util.ts'

/** Quem está digitando, de onde e dentro de qual contêiner. */
export interface Sessao {
  usuario: string
  cwd: string
  conteiner?: string
  env: Record<string, string>
  ultimoCodigo: number
}

export interface Saida {
  texto(s: string, erro: boolean): void
  /** Substitui o quadro anterior: `top`, `watch`, `docker stats`. */
  quadro(s: string): void
}

/** Cada `yield n` quer dizer "volte daqui a n segundos simulados". */
export type Passos = Generator<number, number, void>

export interface Tarefa {
  linha: string
  passos: Passos
  espera: number
  fim: boolean
  codigo: number
  causa: number | null
  pid?: number
  sessao: Sessao
  saida: Saida
  /** Está no meio de um passo agora (não dá para interromper por dentro). */
  rodando?: boolean
  /** Esperando um `y/N` de quem está no terminal. */
  pergunta?: { resposta?: string }
  aoFim?: () => void
}

export interface Efeito { texto: string; de?: string; para?: string; tom: 'bom' | 'ruim' | 'neutro' }
export interface ComandoDado { linha: string; t: number; tFim?: number; codigo: number; efeitos: Efeito[]; evento: number; dentroDe?: string }

const DOCKER = '/var/lib/docker'
/** Memória que o kernel e o cache mínimo ocupam. */
const MEM_KERNEL = 340
/** Acima disto o proxy desiste de esperar e devolve 504. */
export const LIMITE_PROXY_MS = 5000
export const LATENCIA_BASE_MS = 85

export const pastaRegistro = (id: string) => `${DOCKER}/containers/${id}`
export const caminhoRegistro = (id: string) => `${pastaRegistro(id)}/${id}-json.log`
export const raizConteiner = (id: string) => `${DOCKER}/overlay2/${id.slice(0, 20)}/merged`
export const pastaImagem = (id: string) => `${DOCKER}/overlay2/${id.slice(0, 20)}`

export class Servidor {
  readonly def: DefServidor
  readonly estado: Estado
  readonly comandos: ComandoDado[] = []
  /** Sessões abertas no terminal: `docker exec -it web sh` empilha uma. */
  readonly terminal: Sessao[]
  readonly historico: string[] = []
  tarefas: Tarefa[] = []
  /** A tarefa que está dando um passo agora. */
  atual: Tarefa | null = null
  /** O evento responsável pelo que está mudando agora. */
  causa: number | null = null
  private usado = 0
  private mortos: string[] = []
  private cronVisto = -1
  /** Arquivos de que algum contêiner depende: mexer neles entra na corrente de causa. */
  private readonly observados: Set<string>
  /** Só contam os avisos a partir daqui (o ensaio adianta este ponteiro). */
  avisosDesde = 0

  constructor(def: DefServidor, inicio: number, semente = 7) {
    this.def = def
    this.observados = new Set(def.conteineres.flatMap((c) => [c.tls?.arquivo, ...[...JSON.stringify([c.programa.precisa, c.programa.vazaEnquanto]).matchAll(/"arquivo":"([^"]+)"/g)].map((m) => m[1])]).filter((x): x is string => !!x))
    this.estado = {
      agora: inicio, inicio,
      maquina: { nome: def.nome, nucleos: def.nucleos, memMb: def.memMb, discoBytes: def.discoGb * GB, kernel: '6.8.0-45-generic', dominio: def.dominio },
      raiz: { tipo: 'dir', filhos: {}, dono: 'root', mtime: inicio, inode: 2 },
      orfaos: [], processos: [], conteineres: [], imagens: [], servicos: structuredClone(def.servicos),
      diario: [], kernel: [], eventos: [], fatos: {}, carga: [0.2, 0.2, 0.2],
      site: { http: 200, latencia: LATENCIA_BASE_MS, desde: inicio, segundosFora: 0, rota: def.rota }, avisos: [],
      medidas: [], sequencia: { pid: 812, inode: 1000, evento: 1, aleatorio: semente },
    }
    this.terminal = [this.novaSessao()]
    this.montar()
  }

  // ── Montagem inicial ──────────────────────────────────────────────────────

  private montar(): void {
    const e = this.estado
    for (const p of ['/bin', '/etc/cron.d', '/home', '/opt', '/proc', '/root', '/sys', '/tmp', '/var/log', '/var/tmp', `${DOCKER}/containers`, `${DOCKER}/overlay2`, `${DOCKER}/volumes`]) fs.garantirPasta(e, p)
    fs.por(e, '/etc/hostname', { conteudo: `${this.def.nome}\n` })
    for (const [c, s] of Object.entries(this.def.arquivos)) fs.semear(e, c, s)
    this.nascer({ nome: 'systemd', comando: '/sbin/init', memMb: 13, ppid: 0, pid: 1 })
    for (const s of e.servicos) if (s.ativo) this.ligarServico(s)
    this.nascer({ nome: 'sshd', comando: 'sshd: root@pts/0', memMb: 10 })
    this.nascer({ nome: 'bash', comando: '-bash', memMb: 5, ppid: e.sequencia.pid - 1 })
    for (const p of this.def.processosExtras ?? []) this.nascer({ ...p, cpuQuer: p.cpu })
    for (const i of this.def.imagens) {
      const [repositorio, etiqueta] = i.nome.split(':') as [string, string]
      this.criarImagem({ repositorio, etiqueta, tamanho: i.mb * MB, criada: e.agora - i.diasAtras * 86400, publica: !!i.publica })
    }
    if (this.def.cacheDeBuildMb) fs.por(e, `${DOCKER}/buildkit/cache.db`, { tamanho: this.def.cacheDeBuildMb * MB })
    for (const d of this.def.conteineres) {
      const c = this.criarConteiner(d)
      c.criado -= 9 * 86400
      this.subir(c)
      c.iniciado -= 9 * 86400
      c.pronto = true
      c.saude = 'healthy'
    }
    for (const p of e.processos) p.inicio -= 9 * 86400
    this.medirDisco()
    this.cpu()
  }

  criarImagem(i: Omit<Imagem, 'id'>): Imagem {
    const img = { ...i, id: this.hex(64) }
    this.estado.imagens.push(img)
    fs.por(this.estado, `${pastaImagem(img.id)}/diff/camadas`, { tamanho: i.tamanho, mtime: i.criada })
    this.medirDisco()
    return img
  }
  removerImagem(img: Imagem): void {
    this.estado.imagens = this.estado.imagens.filter((x) => x !== img)
    fs.tirar(this.estado.raiz, pastaImagem(img.id))
    this.medirDisco()
  }
  imagem(ref: string): Imagem | undefined {
    const [r, t = 'latest'] = ref.split(':')
    return this.estado.imagens.find((i) => i.repositorio === r && i.etiqueta === t)
      ?? (/^[0-9a-f]{3,64}$/.test(ref) ? this.estado.imagens.find((i) => i.id.startsWith(ref)) : undefined)
  }

  criarConteiner(def: DefConteiner): Conteiner {
    const e = this.estado
    def = structuredClone(def)
    const img = this.imagem(def.imagem)
    if (!img) throw new Error(`imagem ausente: ${def.imagem}`)
    const c: Conteiner = {
      id: this.hex(64), def, imagemId: img.id, estado: 'created', saida: 0, criado: e.agora, iniciado: 0, terminado: 0, reinicios: 0,
      pronto: false, saude: 'starting', falhasSaude: 0, oom: false, paradoNaMao: false, registros: [], contadorFala: 0, proximoPid: 1,
    }
    e.conteineres.push(c)
    const raiz = raizConteiner(c.id)
    for (const p of ['/app', '/etc', '/proc', '/sys', '/tmp', '/usr', '/var/log']) fs.garantirPasta(e, raiz + p)
    fs.por(e, `${raiz}/etc/hostname`, { conteudo: `${c.id.slice(0, 12)}\n` })
    for (const [k, v] of Object.entries(def.arquivos ?? {})) fs.por(e, raiz + k, { conteudo: v })
    for (const m of def.montagens ?? []) { fs.garantirPasta(e, raiz + m.destino); if (!this.no(m.origem)) fs.garantirPasta(e, m.origem) }
    fs.por(e, caminhoRegistro(c.id), { tamanho: 0, registroDe: c.id })
    fs.por(e, `${pastaRegistro(c.id)}/config.v2.json`, { conteudo: JSON.stringify({ ID: c.id, Name: `/${def.nome}`, Image: def.imagem }) })
    this.medirDisco()
    return c
  }

  // ── Consultas ─────────────────────────────────────────────────────────────

  conteiner(ref: string): Conteiner | undefined {
    return this.estado.conteineres.find((c) => c.def.nome === ref)
      ?? (/^[0-9a-f]{2,64}$/.test(ref) ? this.estado.conteineres.find((c) => c.id.startsWith(ref)) : undefined)
  }
  servico(nome: string): Servico | undefined {
    const n = nome.replace(/\.service$/, '')
    return this.estado.servicos.find((s) => s.nome === n)
  }
  processosDe(id: string): Processo[] { return this.estado.processos.filter((p) => p.conteiner === id && p.nome !== 'containerd-shim') }
  get livre(): number { return Math.max(0, this.estado.maquina.discoBytes - this.usado) }
  get discoUsado(): number { return this.usado }
  get memUsada(): number { return Math.min(this.estado.maquina.memMb, MEM_KERNEL + this.estado.processos.reduce((s, p) => s + p.memMb, 0)) }
  get demandaCpu(): number { return this.estado.processos.reduce((s, p) => s + (p.estado === 'T' ? 0 : p.cpuQuer), 0) }
  get sessao(): Sessao { return this.terminal[this.terminal.length - 1]! }

  novaSessao(p: Partial<Sessao> = {}): Sessao {
    return { usuario: 'root', cwd: p.conteiner ? '/app' : '/root', env: { HOME: '/root', USER: 'root', PATH: '/usr/sbin:/usr/bin:/sbin:/bin' }, ultimoCodigo: 0, ...p }
  }
  prompt(): string {
    const s = this.sessao
    if (s.conteiner) return `/${s.cwd.slice(1)} # `
    return `root@${this.estado.maquina.nome}:${s.cwd === '/root' ? '~' : s.cwd.replace(/^\/root\//, '~/')}# `
  }

  /** Caminho digitado numa sessão → caminho no disco do servidor. */
  resolver(s: Sessao, caminho: string): string {
    const c = fs.normalizar(caminho.replace(/^~(?=\/|$)/, '/root'), s.cwd)
    if (!s.conteiner) return c
    const cont = this.estado.conteineres.find((x) => x.id === s.conteiner)
    const m = (cont?.def.montagens ?? []).filter((x) => c === x.destino || c.startsWith(`${x.destino}/`)).sort((a, b) => b.destino.length - a.destino.length)[0]
    if (m) return m.origem + c.slice(m.destino.length)
    if (c === '/proc' || c.startsWith('/proc/')) return c
    return c === '/' ? raizConteiner(s.conteiner) : raizConteiner(s.conteiner) + c
  }
  no(caminho: string, s?: Sessao): No | null {
    if (caminho === '/proc' || caminho.startsWith('/proc/')) return fs.buscar({ ...this.estado.raiz, filhos: { proc: this.proc(s?.conteiner) } }, caminho)
    return fs.buscar(this.estado.raiz, caminho)
  }

  /** `/proc` não existe no disco: é o estado do kernel em forma de pasta. */
  private proc(conteiner?: string): Pasta {
    const e = this.estado
    const arq = (conteudo: string): Arquivo => ({ tipo: 'arq', tamanho: 0, conteudo, dono: 'root', mtime: e.agora, inode: 0 })
    const dir = (filhos: Record<string, No>): Pasta => ({ tipo: 'dir', filhos, dono: 'root', mtime: e.agora, inode: 0 })
    const total = e.maquina.memMb * 1024
    const livre = Math.round((e.maquina.memMb - this.memUsada) * 1024)
    const f: Record<string, No> = {
      loadavg: arq(`${e.carga.map((x) => x.toFixed(2)).join(' ')} ${Math.max(1, Math.round(this.demandaCpu))}/${e.processos.length + 140} ${e.sequencia.pid}\n`),
      meminfo: arq(`MemTotal:       ${total} kB\nMemFree:        ${Math.round(livre * 0.4)} kB\nMemAvailable:   ${livre} kB\nSwapTotal:             0 kB\nSwapFree:              0 kB\n`),
      uptime: arq(`${e.agora - e.inicio + 9 * 86400}.00 0.00\n`),
      kmsg: arq(''), kcore: { ...arq(''), tamanho: 0 },
    }
    for (const p of e.processos) {
      if (conteiner && p.conteiner !== conteiner) continue
      const c = p.conteiner && p.nome !== 'containerd-shim' ? `0::/system.slice/docker-${p.conteiner}.scope\n` : `0::/system.slice\n`
      f[String(conteiner ? p.pidInterno : p.pid)] = dir({
        cmdline: arq(p.comando.replaceAll(' ', '\0')), comm: arq(`${p.nome}\n`), cgroup: arq(c),
        status: arq(`Name:\t${p.nome}\nState:\t${p.estado}\nPid:\t${p.pid}\nPPid:\t${p.ppid}\nVmRSS:\t${Math.round(p.memMb * 1024)} kB\n${p.pidInterno ? `NSpid:\t${p.pid}\t${p.pidInterno}\n` : ''}`),
      })
    }
    return dir(f)
  }

  lerArquivo(a: Arquivo): string {
    if (a.registroDe) {
      const c = this.estado.conteineres.find((x) => x.id === a.registroDe)
      if (!c || a.tamanho === 0) return ''
      return c.registros.map((r) => `${JSON.stringify({ log: `${r.texto}\n`, stream: r.erro ? 'stderr' : 'stdout', time: new Date(r.t * 1000).toISOString() })}\n`).join('')
    }
    return a.conteudo ?? ''
  }

  // ── Eventos e fatos ───────────────────────────────────────────────────────

  evento(tipo: TipoEvento, sobre: string, texto: string, causas: (number | null | undefined)[] = []): number {
    const e = this.estado
    const id = e.sequencia.evento++
    const lista = [...new Set(causas.filter((c): c is number => typeof c === 'number' && c !== id))]
    e.eventos.push({ id, t: e.agora, tipo, sobre, texto, causas: lista })
    e.fatos[sobre] = id
    return id
  }
  fato(sobre: string): Evento | undefined {
    const id = this.estado.fatos[sobre]
    return id === undefined ? undefined : this.eventoPorId(id)
  }
  eventoPorId(id: number): Evento | undefined { return this.estado.eventos[id - 1] }

  /** Do evento até a raiz, sempre pela causa principal. */
  corrente(id: number): Evento[] {
    const r: Evento[] = []
    const vistos = new Set<number>()
    let a = this.eventoPorId(id)
    while (a && !vistos.has(a.id)) {
      vistos.add(a.id)
      r.unshift(a)
      a = a.causas.length ? this.eventoPorId(a.causas[0]!) : undefined
    }
    return r
  }
  /** Tudo que um comando provocou, mesmo minutos depois. */
  consequencias(id: number): Evento[] {
    const alvo = new Set([id])
    return this.estado.eventos.filter((ev) => ev.id > id && ev.causas.some((c) => alvo.has(c)) && !!alvo.add(ev.id))
  }

  /** Os eventos vigentes sobre o que uma condição observa. */
  fatosDe(c: Condicao): number[] {
    const f = (s: string) => (this.estado.fatos[s] === undefined ? [] : [this.estado.fatos[s]!])
    if ('disco' in c) return f('disco')
    if ('conteiner' in c) return f(`conteiner:${c.conteiner}`)
    if ('arquivo' in c) return f(`arquivo:${c.arquivo}`)
    if ('servico' in c) return f(`servico:${c.servico}`)
    if ('site' in c) return f('site')
    if ('memoriaLivreMb' in c) return f('memoria')
    if ('processos' in c || 'cargaPorNucleoAbaixoDe' in c) return f('cpu')
    if ('todas' in c) return c.todas.filter((x) => !this.vale(x)).flatMap((x) => this.fatosDe(x))
    if ('alguma' in c) return c.alguma.flatMap((x) => this.fatosDe(x))
    if ('nao' in c) return this.fatosDe(c.nao)
    return []
  }

  vale(c: Condicao): boolean {
    const e = this.estado
    if ('disco' in c) {
      if (c.disco.livreMb !== undefined && this.livre < c.disco.livreMb * MB) return false
      return c.disco.usoAbaixoDe === undefined || (100 * this.usado) / e.maquina.discoBytes < c.disco.usoAbaixoDe
    }
    if ('conteiner' in c) {
      const k = this.conteiner(c.conteiner)
      if (c.esta === 'ausente') return !k
      if (!k) return c.esta === 'parado'
      if (c.esta === 'no-ar') return k.estado === 'running' && k.pronto && !k.errando
      if (c.esta === 'rodando') return k.estado === 'running' && k.pronto
      if (c.esta === 'reiniciando') return k.estado === 'restarting' || (k.estado === 'running' && !k.pronto && k.reinicios > 0)
      return k.estado === 'exited' || k.estado === 'created'
    }
    if ('arquivo' in c) {
      const n = this.no(c.arquivo)
      if ('existe' in c) return !!n === c.existe
      if (!n || n.tipo !== 'arq') return false
      if ('json' in c) { try { JSON.parse(this.lerArquivo(n)); return true } catch { return false } }
      return 'contem' in c ? this.lerArquivo(n).includes(c.contem) : n.tamanho > c.maiorQueMb * MB
    }
    if ('arquivoChamado' in c) { for (const [k] of fs.percorrer(e.raiz, '/')) if (fs.nomeDe(k) === c.arquivoChamado) return c.existe; return !c.existe }
    if ('processos' in c) return e.processos.filter((p) => p.comando.includes(c.processos)).length <= c.noMaximo
    if ('servico' in c) return !!this.servico(c.servico)?.ativo === c.ativo
    if ('site' in c) {
      const fora = e.site.http !== 200
      return c.site === 'fora' ? fora : c.site === 'lento' ? !fora && e.site.latencia > 1200 : !fora && e.site.latencia <= 1200
    }
    if ('cargaPorNucleoAbaixoDe' in c) return this.demandaCpu / e.maquina.nucleos < c.cargaPorNucleoAbaixoDe
    if ('memoriaLivreMb' in c) return e.maquina.memMb - this.memUsada >= c.memoriaLivreMb
    if ('avisou' in c) return e.avisos.some((a) => a.t >= this.avisosDesde && a.texto.includes(c.avisou))
    if ('rodou' in c) return this.comandos.some((k) => new RegExp(c.rodou).test(k.linha))
    if ('todas' in c) return c.todas.every((x) => this.vale(x))
    if ('alguma' in c) return c.alguma.some((x) => this.vale(x))
    return !this.vale(c.nao)
  }

  // ── Disco ─────────────────────────────────────────────────────────────────

  medirDisco(): void {
    this.usado = fs.tamanhoDe(this.estado.raiz) + this.estado.orfaos.reduce((s, o) => s + o.tamanho, 0)
  }
  /** Aumenta um arquivo até onde couber. Devolve quanto coube. */
  crescer(a: { tamanho: number; mtime?: number }, bytes: number): number {
    const n = Math.min(bytes, this.livre)
    a.tamanho += n
    if ('mtime' in a) a.mtime = this.estado.agora
    this.usado += n
    return n
  }
  /** Grava texto. `false` quando o disco não deixa. */
  gravar(caminho: string, conteudo: string, opc: { somar?: boolean; volume?: number } = {}): boolean {
    const atual = this.no(caminho)
    const antes = atual?.tipo === 'arq' ? atual : null
    const texto = opc.somar && antes ? (antes.conteudo ?? '') + conteudo : conteudo
    const tamanho = fs.bytesDe(conteudo) + (opc.volume ?? 0) + (opc.somar && antes ? antes.tamanho : 0)
    const extra = tamanho - (antes?.tamanho ?? 0)
    const coube = extra <= 0 || extra <= this.livre
    if (antes) {
      antes.tamanho = coube ? tamanho : opc.somar ? antes.tamanho : 0
      antes.conteudo = coube ? texto : opc.somar ? antes.conteudo : ''
      antes.mtime = this.estado.agora
      if (antes.registroDe && !opc.somar) { const c = this.estado.conteineres.find((x) => x.id === antes.registroDe); if (c) c.registros = [] }
    } else fs.por(this.estado, caminho, { conteudo: coube ? texto : '', tamanho: coube ? tamanho : 0 })
    this.medirDisco()
    this.mexeram(caminho, 'foi alterado')
    return coube
  }
  /** Um arquivo mudou. Se alguém depende dele, isto é um elo; a origem do conteúdo vem na frente. */
  mexeram(caminho: string, oque: string, fonte?: string): void {
    const k = `arquivo:${caminho}`
    if (this.estado.fatos[k] !== undefined || this.observados.has(caminho)) this.evento('neutro', k, fonte ? `${fs.nomeDe(caminho)} ${oque}` : `${caminho} ${oque}`, [fonte ? this.estado.fatos[`arquivo:${fonte}`] : undefined, this.causa])
  }
  /** Apaga. O que um contêiner vivo mantém aberto vira órfão e segue ocupando espaço. */
  apagar(caminho: string): void {
    const no = this.no(caminho)
    if (!no) return
    for (const [c, n] of fs.percorrer(no, caminho)) {
      if (n.tipo === 'arq' && n.registroDe) {
        const dono = this.estado.conteineres.find((x) => x.id === n.registroDe)
        if (dono && (dono.estado === 'running' || dono.estado === 'restarting')) this.estado.orfaos.push({ caminho: c, inode: n.inode, tamanho: n.tamanho, conteiner: dono.id })
      }
      if (this.fato(`arquivo:${c}`)) this.evento('neutro', `arquivo:${c}`, `${c} saiu do lugar`, [this.causa])
    }
    fs.tirar(this.estado.raiz, caminho)
    this.medirDisco()
  }
  private arquivoDeRegistro(c: Conteiner): { tamanho: number } | null {
    const n = this.no(caminhoRegistro(c.id))
    if (n?.tipo === 'arq') return n
    return this.estado.orfaos.find((o) => o.conteiner === c.id) ?? null
  }
  registrar(c: Conteiner, texto: string, erro = false): void {
    const t = texto.replaceAll('{n}', String(++c.contadorFala)).replaceAll('{http}', String(this.estado.site.http || 502)).replaceAll('{ms}', String(Math.round(this.estado.site.latencia)))
    c.registros.push({ t: this.estado.agora, erro, texto: t })
    if (c.registros.length > 500) c.registros.splice(0, c.registros.length - 500)
    const a = this.arquivoDeRegistro(c)
    // Com o disco cheio a linha curta ainda entra na sobra do último bloco do arquivo.
    if (a) this.crescer(a, t.length + 92)
  }
  anotar(unidade: string, texto: string): void {
    this.estado.diario.push({ t: this.estado.agora, unidade, texto })
    if (this.estado.diario.length > 600) this.estado.diario.shift()
  }

  // ── Processos ─────────────────────────────────────────────────────────────

  nascer(p: Partial<Processo> & { nome: string; comando: string }): Processo {
    const e = this.estado
    const novo: Processo = {
      pid: p.pid ?? (e.sequencia.pid += 1 + (this.sorteio() % 5)), ppid: 1, usuario: 'root', estado: 'S', cpuQuer: 0.001, cpuTem: 0,
      cpuKernel: 0.2, cpuSegundos: 0, memMb: 4, inicio: e.agora, ...p,
    }
    if (novo.conteiner && novo.nome !== 'containerd-shim') {
      const c = e.conteineres.find((x) => x.id === novo.conteiner)!
      novo.pidInterno = novo.principal ? 1 : (c.proximoPid += 1 + (this.sorteio() % 6))
    }
    e.processos.push(novo)
    return novo
  }
  sumir(pid: number): void {
    const i = this.estado.processos.findIndex((p) => p.pid === pid)
    if (i >= 0) this.estado.processos.splice(i, 1)
    for (const t of this.tarefas) if (t.pid === pid) this.cancelar(t, 137)
  }

  sinalizar(p: Processo, sinal: Sinal): void {
    if (p.pid === 1) return
    if (sinal === 'STOP') { p.estado = 'T'; return }
    if (sinal === 'CONT') { if (p.estado === 'T') p.estado = p.cpuQuer > 0.5 ? 'R' : 'S'; return }
    if (sinal === 'USR1' || (sinal === 'HUP' && p.principal)) return
    if (sinal !== 'KILL' && p.ignoraTerm) return
    this.mortos.push(p.nome)
    const c = p.conteiner ? this.estado.conteineres.find((x) => x.id === p.conteiner) : undefined
    if (c && (p.principal || p.nome === 'containerd-shim')) {
      this.cair(c, sinal === 'KILL' ? 137 : c.def.programa.nome === 'node' ? 143 : 0, `o processo principal de ${c.def.nome} foi encerrado`, [this.causa])
      return
    }
    const serv = this.estado.servicos.find((s) => s.ativo && s.processo?.nome === p.nome && !p.conteiner)
    this.sumir(p.pid)
    if (serv) { this.ligarServico(serv); this.anotar('systemd', `${serv.nome}.service: Scheduled restart job, restart counter is at 1.`) }
  }

  ligarServico(s: Servico): void {
    s.ativo = true
    if (s.processo) this.nascer({ ...s.processo })
  }
  desligarServico(s: Servico): void {
    s.ativo = false
    const p = this.estado.processos.find((x) => !x.conteiner && x.nome === s.processo?.nome)
    if (p) this.sumir(p.pid)
  }

  // ── Contêineres ───────────────────────────────────────────────────────────

  subir(c: Conteiner): void {
    const e = this.estado
    const p = c.def.programa
    c.estado = 'running'; c.iniciado = e.agora; c.pronto = false; c.errando = undefined; c.saude = 'starting'; c.falhasSaude = 0
    c.oom = false; c.paradoNaMao = false; c.proximaTentativa = undefined; c.proximoPid = 6
    const ini = p.inicia
    if (ini && !this.no(ini.seFaltar)) { for (const [k, v] of Object.entries(ini.cria)) fs.semear(e, k, v); for (const l of ini.registro) this.registrar(c, l); this.medirDisco() }
    if (c.def.tls) this.lerTls(c)
    const shim = this.nascer({ nome: 'containerd-shim', comando: `/usr/bin/containerd-shim-runc-v2 -namespace moby -id ${c.id.slice(0, 12)}`, memMb: 11, conteiner: c.id, evento: this.causa ?? undefined })
    const pai = this.nascer({ nome: p.nome, comando: p.comando, usuario: p.usuario, cpuQuer: p.cpu, cpuKernel: p.cpuKernel ?? 0.15, memMb: p.memMb, vaza: p.vazaMbPorMinuto, ppid: shim.pid, conteiner: c.id, principal: true })
    for (const f of p.filhos ?? []) this.nascer({ nome: f.nome, comando: f.comando, usuario: p.usuario, cpuQuer: f.cpu, memMb: f.memMb, vaza: f.vazaMbPorMinuto, ppid: pai.pid, conteiner: c.id })
    if (e.agora > e.inicio) for (const l of p.aoSubir) this.registrar(c, l)
  }

  /** Lê o certificado do disco para a memória. `false`: não deu, e o antigo continua valendo. */
  lerTls(c: Conteiner): boolean {
    const a = c.def.tls!.arquivo
    const n = this.no(a)
    const x = n?.tipo === 'arq' ? lerCertificado(this.lerArquivo(n)) : null
    if (!x) return false
    c.tls = { dominio: x.dominio, de: x.de, ate: x.ate, evento: this.estado.fatos[`arquivo:${a}`] }
    return true
  }

  /** Tira do ar os processos e o que rodava dentro, inclusive `docker exec` esquecido. */
  private esvaziar(c: Conteiner, saida: number): void {
    const e = this.estado
    for (const p of e.processos.filter((x) => x.conteiner === c.id)) this.sumir(p.pid)
    e.orfaos = e.orfaos.filter((o) => o.conteiner !== c.id)
    c.saida = saida; c.terminado = e.agora; c.pronto = false; c.errando = undefined
    this.medirDisco()
  }

  /** Caiu sozinho (ou foi morto por fora): a política de reinício decide o resto. */
  cair(c: Conteiner, saida: number, porque: string, causas: (number | null | undefined)[]): void {
    const n = `conteiner:${c.def.nome}`
    const viveu = this.estado.agora - c.iniciado
    const primeira = this.fato(n)?.tipo !== 'ruim'
    this.esvaziar(c, saida)
    if (primeira) this.evento('ruim', n, porque, causas)
    const pol = c.def.politica
    const tenta = pol.nome === 'always' || pol.nome === 'unless-stopped' || (pol.nome === 'on-failure' && saida !== 0 && c.reinicios < (pol.maximo ?? Infinity))
    if (!tenta) {
      c.estado = 'exited'
      if (pol.nome === 'on-failure' && saida !== 0) this.evento('ruim', n, `o Docker tentou religar ${c.def.nome} ${c.reinicios} vezes e desistiu`, [this.estado.fatos[n]])
      return
    }
    c.estado = 'restarting'
    const espera = Math.min(60, Math.ceil(0.1 * 2 ** Math.min(c.reinicios, 12)))
    c.proximaTentativa = this.estado.agora + Math.max(1, viveu >= 10 ? 1 : espera)
  }

  /** `docker stop`: parou porque alguém mandou, então não volta sozinho. */
  parar(c: Conteiner, saida = 0): void {
    if (c.estado === 'exited' || c.estado === 'created') return
    if (c.estado === 'running') for (const l of c.def.programa.aoParar) this.registrar(c, l)
    this.esvaziar(c, saida)
    c.estado = 'exited'; c.paradoNaMao = true; c.proximaTentativa = undefined
    this.evento('neutro', `conteiner:${c.def.nome}`, `${c.def.nome} foi parado de propósito`, [this.causa])
  }
  ligar(c: Conteiner): void {
    c.reinicios = 0
    this.subir(c)
    this.evento('neutro', `conteiner:${c.def.nome}`, `${c.def.nome} foi ligado`, [this.causa])
  }
  removerConteiner(c: Conteiner): void {
    const e = this.estado
    if (c.estado !== 'exited' && c.estado !== 'created') this.esvaziar(c, 137)
    e.conteineres = e.conteineres.filter((x) => x !== c)
    fs.tirar(e.raiz, pastaRegistro(c.id))
    fs.tirar(e.raiz, fs.paiDe(raizConteiner(c.id)))
    this.medirDisco()
    this.evento('ruim', `conteiner:${c.def.nome}`, `o contêiner ${c.def.nome} foi removido`, [this.causa])
  }

  // ── Tarefas: comandos que levam tempo ─────────────────────────────────────

  agendar(linha: string, passos: Passos, sessao: Sessao, saida: Saida, causa: number | null): Tarefa {
    const t: Tarefa = { linha, passos, espera: 0, fim: false, codigo: 0, causa, sessao, saida }
    this.tarefas.push(t)
    this.tocar(t)
    return t
  }
  private tocar(t: Tarefa): void {
    const antes = this.causa
    const quem = this.atual
    this.causa = t.causa
    this.atual = t
    t.rodando = true
    while (!t.fim && t.espera <= 0) {
      const r = t.passos.next()
      if (r.done) { if (!t.fim) t.codigo = r.value; this.encerrar(t) } else t.espera += r.value
    }
    t.rodando = false
    if (t.fim) t.passos.return(t.codigo)
    this.atual = quem
    this.causa = antes
  }
  /** Responde à pergunta que um comando deixou na tela. */
  responder(t: Tarefa, resposta: string): void {
    if (!t.pergunta || t.fim) return
    t.pergunta.resposta = resposta
    t.espera = 0
    this.tocar(t)
  }
  private encerrar(t: Tarefa): void {
    if (t.fim) return
    t.fim = true
    this.tarefas = this.tarefas.filter((x) => x !== t)
    t.aoFim?.()
  }
  /** Ctrl+C. O `finally` de cada comando decide o que fica para trás. */
  cancelar(t: Tarefa, codigo = 130): void {
    if (t.fim) return
    t.codigo = codigo
    t.fim = true
    this.tarefas = this.tarefas.filter((x) => x !== t)
    const antes = this.causa
    this.causa = t.causa
    if (!t.rodando) t.passos.return(codigo)
    this.causa = antes
    t.aoFim?.()
  }

  /** Começa um comando digitado no terminal. O tempo só anda com `avancar`. */
  iniciar(linha: string, saida: Saida): Tarefa {
    const sessao = this.sessao
    if (linha.trim()) this.historico.push(linha)
    const nome = sessao.conteiner ? this.estado.conteineres.find((c) => c.id === sessao.conteiner)?.def.nome : undefined
    const ev = this.evento('comando', `comando:${this.comandos.length}`, linha, [])
    const dado: ComandoDado = { linha, t: this.estado.agora, codigo: 0, efeitos: [], evento: ev, dentroDe: nome }
    this.comandos.push(dado)
    const antes = this.resumo()
    this.mortos = []
    const causaAntes = this.causa
    this.causa = ev
    const passos = rodarLinha(this, linha, sessao, saida)
    let t!: Tarefa
    const fechar = () => {
      sessao.ultimoCodigo = t.codigo
      dado.codigo = t.codigo
      dado.tFim = this.estado.agora
      this.medirDisco()
      dado.efeitos = this.comparar(antes, this.resumo(), ev)
    }
    t = { linha, passos, espera: 0, fim: false, codigo: 0, causa: ev, sessao, saida, aoFim: fechar }
    this.tarefas.push(t)
    this.tocar(t)
    this.causa = causaAntes
    return t
  }

  /** Para testes e scripts: roda até o fim, adiantando o relógio. */
  executar(linha: string, limite = 120, resposta = ''): { saida: string; codigo: number; segundos: number } {
    let txt = ''
    let quadro = ''
    const t0 = this.estado.agora
    const t = this.iniciar(linha, { texto: (s) => { txt += s }, quadro: (s) => { quadro = s } })
    while (!t.fim && this.estado.agora - t0 < limite) {
      if (t.pergunta && t.pergunta.resposta === undefined) this.responder(t, resposta)
      else this.avancar(1)
    }
    if (!t.fim) this.cancelar(t)
    return { saida: txt + quadro, codigo: t.codigo, segundos: this.estado.agora - t0 }
  }
  completar(linha: string): Sugestoes { return completar(this, linha) }

  // ── Efeito de cada comando ────────────────────────────────────────────────

  private resumo() {
    const e = this.estado
    return {
      usado: this.usado, imagens: e.imagens.length,
      processos: new Map(e.processos.map((p) => [p.pid, p.nome])),
      conteineres: new Map(e.conteineres.map((c) => [c.def.nome, c.estado])),
      servicos: new Map(e.servicos.map((s) => [s.nome, s.ativo])),
    }
  }
  private comparar(a: ReturnType<Servidor['resumo']>, d: ReturnType<Servidor['resumo']>, ev: number): Efeito[] {
    const r: Efeito[] = []
    const total = this.estado.maquina.discoBytes
    const pct = (u: number) => `${Math.min(100, Math.ceil((100 * u) / total))}%`
    const dif = d.usado - a.usado
    if (dif < -MB) {
      r.push({ texto: `devolveu ${humano(-dif)} ao disco`, de: pct(a.usado), para: pct(d.usado), tom: 'bom' })
      this.evento('bom', 'espaco', `o comando devolveu ${humano(-dif)} ao disco`, [ev])
    } else if (dif > 80 * MB && !this.tarefas.length) r.push({ texto: `ocupou mais ${humano(dif)}`, de: pct(a.usado), para: pct(d.usado), tom: 'ruim' })
    if (a.imagens !== d.imagens) r.push({ texto: 'imagens do Docker', de: String(a.imagens), para: String(d.imagens), tom: 'neutro' })
    for (const n of new Set([...a.conteineres.keys(), ...d.conteineres.keys()])) {
      const x = a.conteineres.get(n) ?? 'ausente'
      const y = d.conteineres.get(n) ?? 'ausente'
      if (x !== y) r.push({ texto: `contêiner ${n}`, de: ESTADO_PT[x], para: ESTADO_PT[y], tom: y === 'running' ? 'bom' : 'ruim' })
    }
    for (const [n, v] of d.servicos) if (v !== a.servicos.get(n)) r.push({ texto: `serviço ${n}`, de: v ? 'parado' : 'ativo', para: v ? 'ativo' : 'parado', tom: v ? 'bom' : 'ruim' })
    if (this.mortos.length) {
      const conta = new Map<string, number>()
      for (const m of this.mortos) conta.set(m, (conta.get(m) ?? 0) + 1)
      const txt = [...conta].map(([n, q]) => (q > 1 ? `${q} × ${n}` : n)).join(', ')
      r.push({ texto: `encerrou ${txt}`, tom: 'neutro' })
      this.evento('neutro', 'mortes', `o comando encerrou ${txt}`, [ev])
      this.mortos = []
    }
    const presos = this.estado.processos.filter((p) => !a.processos.has(p.pid) && p.evento && this.eventoPorId(p.evento)?.causas.includes(ev) && p.cpuQuer > 0.5)
    if (presos.length) r.push({ texto: `deixou ${presos.length} processo para trás`, tom: 'ruim' })
    return r
  }

  // ── Relógio ───────────────────────────────────────────────────────────────

  avancar(segundos: number): void { for (let i = 0; i < segundos; i++) this.segundo() }

  private segundo(): void {
    const e = this.estado
    e.agora++
    this.cron()
    for (const t of [...this.tarefas]) if (!t.fim && --t.espera <= 0) this.tocar(t)
    for (const c of [...e.conteineres]) this.viver(c)
    this.discoMudou()
    this.cpu()
    this.memoria()
    if (e.agora % 2 === 0) this.sondar()
    if (e.site.http !== 200) e.site.segundosFora++
    if (e.agora % 5 === 0) this.medir()
  }

  private cron(): void {
    const e = this.estado
    const minuto = Math.floor(e.agora / 60)
    if (minuto === this.cronVisto) return
    const primeira = this.cronVisto < 0
    this.cronVisto = minuto
    if (primeira || !this.servico('cron')?.ativo) return
    const pasta = this.no('/etc/cron.d')
    if (pasta?.tipo !== 'dir') return
    for (const [nome, a] of Object.entries(pasta.filhos)) {
      if (a.tipo !== 'arq') continue
      for (const l of (a.conteudo ?? '').split('\n')) {
        const m = /^\s*((?:[\d*\/,\-]+\s+){5})(\S+)\s+(.+)$/.exec(l)
        if (!m || l.trimStart().startsWith('#') || !cronVence(m[1]!.trim(), e.agora)) continue
        const linha = m[3]!
        this.anotar('CRON', `(${m[2]}) CMD (${linha})`)
        const ev = this.evento('neutro', `cron:${nome}`, `o cron rodou ${linha}`, [e.fatos[`arquivo:/etc/cron.d/${nome}`]])
        const sessao = this.novaSessao()
        const mudo: Saida = { texto: () => {}, quadro: () => {} }
        const proc = this.nascer({ nome: 'sh', comando: `/bin/sh -c ${linha}`, memMb: 2, ppid: e.processos.find((p) => p.nome === 'cron')?.pid ?? 1 })
        const antes = this.causa
        this.causa = ev
        const t = this.agendar(linha, rodarLinha(this, linha, sessao, mudo), sessao, mudo, ev)
        this.causa = antes
        t.aoFim = () => this.sumir(proc.pid)
        if (t.fim) this.sumir(proc.pid)
      }
    }
  }

  private viver(c: Conteiner): void {
    const e = this.estado
    if (c.estado === 'restarting' && c.proximaTentativa !== undefined && e.agora >= c.proximaTentativa) { const r = c.reinicios + 1; this.subir(c); c.reinicios = r; return }
    if (c.estado !== 'running') return
    const p = c.def.programa
    const idade = e.agora - c.iniciado
    const chave = `conteiner:${c.def.nome}`
    if (idade < p.partida) return
    this.discoMudou()
    let errando: string | undefined
    for (const n of p.precisa) {
      if (n.soNaPartida && c.pronto) continue
      if (this.vale(n.de)) continue
      if (n.senao === 'morre') {
        for (const l of n.registro) this.registrar(c, l, true)
        this.cair(c, n.codigo ?? 1, `${c.def.nome} caiu: ${n.porque}`, this.fatosDe(n.de))
        return
      }
      if (!errando) {
        errando = n.porque
        if (c.errando !== n.porque) this.evento('ruim', chave, `${c.def.nome} responde erro: ${n.porque}`, this.fatosDe(n.de))
        if (idade % 4 === 0) for (const l of n.registro) this.registrar(c, l, true)
      }
    }
    if (!c.pronto) {
      c.pronto = true
      for (const l of p.aoFicarPronto) this.registrar(c, l)
      if (!errando) this.evento('bom', chave, `${c.def.nome} está no ar`, [e.fatos[chave]])
    } else if (c.errando && !errando) {
      const n = p.precisa.find((x) => x.porque === c.errando)
      this.evento('bom', chave, `${c.def.nome} voltou a responder`, n ? this.fatosDe(n.de) : [])
    }
    c.errando = errando
    for (const f of p.falas) {
      const ativa = !f.enquanto || this.vale(f.enquanto)
      if (f.bytesPorSegundo) {
        const k = `escrita:${c.def.nome}`
        const tinha = this.fato(k)?.tipo === 'ruim'
        if (ativa && !tinha) this.evento('ruim', k, f.porque ?? `${c.def.nome} escreve sem parar no registro`, f.enquanto ? this.fatosDe(f.enquanto) : [])
        if (!ativa && tinha) this.evento('bom', k, `${c.def.nome} parou de escrever sem parar`, f.enquanto ? this.fatosDe(f.enquanto) : [])
        const a = ativa ? this.arquivoDeRegistro(c) : null
        if (a) this.crescer(a, f.bytesPorSegundo)
      }
      if (ativa && !errando && e.agora % f.cada === 0) {
        const l = Array.isArray(f.texto) ? f.texto[Math.floor(e.agora / f.cada) % f.texto.length]! : f.texto
        this.registrar(c, l, f.erro)
      }
    }
    if (c.def.temSaude && idade % 10 === 0) {
      const ok = !errando && e.site.latencia < 3000
      c.falhasSaude = ok ? 0 : c.falhasSaude + 1
      if (ok) c.saude = 'healthy'
      else if (c.falhasSaude >= 3) c.saude = 'unhealthy'
    }
  }

  private discoMudou(): void {
    const total = this.estado.maquina.discoBytes
    const uso = this.usado / total
    const f = this.fato('disco')
    if (this.livre < 24 * MB) {
      if (f?.texto !== DISCO_CHEIO) {
        const escritas = Object.keys(this.estado.fatos).filter((k) => k.startsWith('escrita:') && this.fato(k)?.tipo === 'ruim').map((k) => this.estado.fatos[k])
        this.evento('ruim', 'disco', DISCO_CHEIO, escritas)
        for (const c of this.estado.conteineres) if (c.estado === 'running') this.anotar('dockerd', `level=error msg="Failed to log msg \\"\\" for logger json-file: write ${caminhoRegistro(c.id)}: no space left on device"`)
        this.estado.kernel.push({ t: this.estado.agora, texto: 'EXT4-fs warning (device sda1): ext4_end_bio: No space left on device' })
      }
    } else if (f?.tipo === 'ruim' && uso < 0.97) this.evento('bom', 'disco', `o disco voltou a ter espaço (${Math.ceil(uso * 100)}%)`, [this.estado.fatos.espaco])
  }

  private cpu(): void {
    const e = this.estado
    const vivos = e.processos.filter((p) => p.estado !== 'T' && p.cpuQuer > 0)
    for (const p of e.processos) p.cpuTem = 0
    // Limite por contêiner (`docker update --cpus`).
    const quer = new Map<Processo, number>(vivos.map((p) => [p, p.cpuQuer]))
    for (const c of e.conteineres) {
      if (!c.def.limiteCpus) continue
      const meus = vivos.filter((p) => p.conteiner === c.id)
      const soma = meus.reduce((s, p) => s + p.cpuQuer, 0)
      if (soma > c.def.limiteCpus) for (const p of meus) quer.set(p, (p.cpuQuer * c.def.limiteCpus) / soma)
    }
    // Divisão justa: quem quer pouco leva tudo o que pediu, o resto é repartido.
    let resta = e.maquina.nucleos
    const fila = vivos.sort((a, b) => quer.get(a)! - quer.get(b)!)
    fila.forEach((p, i) => {
      p.cpuTem = Math.min(quer.get(p)!, resta / (fila.length - i))
      resta -= p.cpuTem
      p.cpuSegundos += p.cpuTem
    })
    const d = this.demandaCpu
    for (const [i, jan] of [60, 300, 900].entries()) e.carga[i] = e.carga[i]! + (d - e.carga[i]!) * (1 - Math.exp(-1 / jan))
    const excesso = Math.max(0, d / e.maquina.nucleos - 1)
    const ruido = ((this.sorteio() % 100) / 100 - 0.5) * 14
    e.site.latencia = LATENCIA_BASE_MS * (1 + 8 * excesso ** 1.5) + ruido
    const f = this.fato('cpu')
    if (excesso > 0.5 && f?.tipo !== 'ruim') {
      const culpados = vivos.filter((p) => p.cpuQuer > 0.5 && p.evento).sort((a, b) => a.inicio - b.inicio).map((p) => p.evento)
      this.evento('ruim', 'cpu', `${d.toFixed(0)} processos disputam ${e.maquina.nucleos} núcleos`, culpados)
    } else if (excesso === 0 && f?.tipo === 'ruim') this.evento('bom', 'cpu', 'sobrou processador de novo', [e.fatos.mortes ?? this.ultimoComando()])
  }
  private ultimoComando(): number | undefined { return this.comandos.at(-1)?.evento }

  private memoria(): void {
    const e = this.estado
    for (const c of e.conteineres) {
      if (c.estado !== 'running') continue
      const pg = c.def.programa
      if (pg.vazaMbPorMinuto || pg.filhos?.some((f) => f.vazaMbPorMinuto)) {
        const ativa = !pg.vazaEnquanto || this.vale(pg.vazaEnquanto)
        const k = `memoria:${c.def.nome}`
        const tinha = this.fato(k)?.tipo === 'ruim'
        const de = pg.vazaEnquanto ? this.fatosDe(pg.vazaEnquanto) : []
        if (ativa && !tinha) this.evento('ruim', k, pg.vazaPorque ?? `${c.def.nome} pede cada vez mais memória`, de)
        if (!ativa && tinha) this.evento('bom', k, `${c.def.nome} parou de pedir memória`, de)
        if (ativa) for (const x of e.processos) if (x.conteiner === c.id && x.vaza) x.memMb += x.vaza / 60
      }
      const lim = c.def.limiteMemMb
      if (lim && this.processosDe(c.id).reduce((s, p) => s + p.memMb, 0) > lim) this.faltouMemoria(c, 'CONSTRAINT_MEMCG', `${c.def.nome} passou do limite de ${lim} MB`)
    }
    const total = MEM_KERNEL + e.processos.reduce((s, p) => s + p.memMb, 0)
    if (total <= e.maquina.memMb) return
    const maior = [...e.processos].sort((a, b) => b.memMb - a.memMb)[0]!
    const c = e.conteineres.find((x) => x.id === maior.conteiner)
    const ev = this.evento('ruim', 'memoria', `a memória acabou e o kernel escolheu ${maior.nome} (${Math.round(maior.memMb)} MB) para matar`, [this.quemVaza()])
    if (c) this.faltouMemoria(c, 'CONSTRAINT_NONE', `o kernel matou ${c.def.nome} por falta de memória`, ev)
    else this.sumir(maior.pid)
  }
  /** O contêiner que mais engordou: quase nunca é o que o kernel mata. */
  private quemVaza(): number | undefined {
    const e = this.estado
    const l = e.conteineres.filter((c) => this.fato(`memoria:${c.def.nome}`)?.tipo === 'ruim')
      .map((c) => ({ c, m: this.processosDe(c.id).reduce((s, p) => s + p.memMb, 0) })).sort((a, b) => b.m - a.m)
    return l[0] && e.fatos[`memoria:${l[0].c.def.nome}`]
  }
  private faltouMemoria(c: Conteiner, tipo: string, porque: string, causa?: number): void {
    const p = this.estado.processos.find((x) => x.conteiner === c.id && x.principal)
    this.estado.kernel.push({ t: this.estado.agora, texto: `oom-kill:constraint=${tipo},task=${c.def.programa.nome},pid=${p?.pid},uid=0` })
    this.estado.kernel.push({ t: this.estado.agora, texto: `Out of memory: Killed process ${p?.pid} (${c.def.programa.nome}) total-vm:${Math.round((p?.memMb ?? 0) * 2048)}kB, anon-rss:${Math.round((p?.memMb ?? 0) * 1024)}kB` })
    this.cair(c, 137, porque, [causa])
    c.oom = true
  }

  /** Um pedido de verdade percorre a rota: proxy → web → o que ela precisar. */
  private sondar(): void {
    const e = this.estado
    const [entrada, ...resto] = this.def.rota.map((n) => ({ n, c: this.conteiner(n) }))
    let http = 200
    let culpado = 'cpu'
    let recusa: string | undefined
    if (!entrada?.c || entrada.c.estado !== 'running' || !entrada.c.pronto) { http = 0; culpado = `conteiner:${entrada?.n}` }
    const tls = entrada?.c?.tls
    if (http === 200 && tls) {
      const venceu = e.agora >= tls.ate
      const f = this.fato('cert')
      if (venceu) { http = 0; culpado = 'cert'; recusa = 'certificado vencido' }
      if (venceu && f?.tipo !== 'ruim') this.evento('ruim', 'cert', `venceu o certificado que o ${entrada!.n} está usando`, [tls.evento])
      if (!venceu && f?.tipo === 'ruim') this.evento('bom', 'cert', `o ${entrada!.n} passou a usar um certificado válido`, [tls.evento, e.fatos[`conteiner:${entrada!.n}`]])
    }
    e.site.recusa = recusa
    for (const { n, c } of resto) {
      if (http !== 200) break
      if (!c || c.estado !== 'running' || !c.pronto) { http = 502; culpado = `conteiner:${n}` }
      else if (c.errando) { http = 500; culpado = `conteiner:${n}` }
    }
    if (http === 200 && e.site.latencia > LIMITE_PROXY_MS) http = 504
    const era = e.site.http
    if (http === era) {
      // Parou de propósito e depois não conseguiu subir: a queda passa a ter outro motivo.
      const f = this.fato(culpado)
      const antes = this.eventoPorId(this.fato('site')?.causas[0] ?? 0)
      if (http !== 200 && f?.tipo === 'ruim' && antes?.sobre === culpado && antes.tipo !== 'ruim') this.evento('ruim', 'site', http ? `o site segue fora, com ${http}` : 'o site segue fora', [f.id])
      return
    }
    e.site.http = http
    e.site.desde = e.agora
    const texto = recusa ? 'o navegador recusa abrir o site' : http === 0 ? 'o site nem aceita conexão' : `o site responde ${http}`
    if (http !== 200) {
      if (era === 200) e.site.foraDesde = e.agora
      this.evento('ruim', 'site', texto, [e.fatos[culpado]])
    } else {
      // Quem destravou por último é quem explica a volta.
      const boas = [...this.def.rota.map((n) => `conteiner:${n}`), 'cpu', 'cert'].map((k) => this.fato(k)).filter((f) => f?.tipo === 'bom').sort((a, b) => b!.id - a!.id)
      this.evento('bom', 'site', `o site voltou a responder, depois de ${duracao(e.agora - (e.site.foraDesde ?? e.agora))} fora`, [boas[0]?.id])
      e.site.foraDesde = undefined
    }
  }

  private medir(): void {
    const e = this.estado
    const n = e.maquina.nucleos
    const kernel = e.processos.reduce((s, p) => s + p.cpuTem * p.cpuKernel, 0) / n
    const total = e.processos.reduce((s, p) => s + p.cpuTem, 0) / n
    e.medidas.push({
      t: e.agora, cpuUsuario: 100 * (total - kernel), cpuKernel: 100 * kernel, carga: e.carga[0], memoria: (100 * this.memUsada) / e.maquina.memMb,
      disco: Math.min(100, (100 * this.usado) / e.maquina.discoBytes), latencia: e.site.latencia, http: e.site.http,
    })
    if (e.medidas.length > 1440) e.medidas.shift()
  }

  // ── Acaso repetível ───────────────────────────────────────────────────────

  sorteio(): number {
    const s = this.estado.sequencia
    s.aleatorio = (Math.imul(s.aleatorio, 1103515245) + 12345) & 0x7fffffff
    return s.aleatorio >> 8
  }
  hex(n: number): string {
    let r = ''
    while (r.length < n) r += (this.sorteio() & 0xffff).toString(16).padStart(4, '0')
    return r.slice(0, n)
  }
}

const DISCO_CHEIO = 'o disco chegou a 100%'
export const ESTADO_PT: Record<string, string> = { created: 'criado', running: 'rodando', restarting: 'reiniciando', exited: 'parado', ausente: 'ausente' }
