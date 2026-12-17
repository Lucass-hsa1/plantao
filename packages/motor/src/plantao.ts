import { semear } from './arquivos.ts'
import { Servidor } from './servidor.ts'
import type { Dano, Evento, Falha, Medida } from './tipos.ts'

export interface Prova {
  /** Uma medida por minuto simulado, do encerramento até o fim da prova. */
  medidas: Medida[]
  inicio: number
  fim: number
  /** Quando o site caiu de novo, se caiu. */
  voltou?: { t: number; corrente: Evento[] }
  /** O teste da madrugada, se a fase tem um. */
  ensaio?: { t: number; ok: boolean }
}
export interface Resultado {
  desfecho: 'resolvido' | 'voltou' | 'perda'
  segundosFora: number
  segundosNoPlantao: number
  comandos: number
  dicas: number
  danos: Dano[]
  ressalvas: string[]
  prova?: Prova
  criterios: { texto: string; ok: boolean }[]
}

/**
 * Um turno: a falha acontece de verdade na simulação, a pessoa assume no meio
 * dela e, ao encerrar, o servidor roda sozinho por horas para provar o conserto.
 */
export class Plantao {
  readonly falha: Falha
  readonly srv: Servidor
  readonly chegada: number
  readonly danos: Dano[] = []
  /** Índice da dica → quantos passos dela já foram mostrados. */
  readonly dicasVistas = new Map<number, number>()
  resultado?: Resultado
  /** Segundos fora do ar antes de a pessoa assumir. */
  readonly foraAntes: number

  constructor(falha: Falha, semente = 7) {
    this.falha = falha
    const inicio = Date.parse(`2026-03-19T${falha.comecaEm}:00Z`) / 1000
    this.srv = new Servidor(falha.servidor, inicio, semente)
    this.srv.avancar(1)
    for (let s = 0; s < falha.antes; s++) {
      for (const a of falha.agenda) if (a.em === s) {
        let ev: number | undefined
        for (const [c, x] of Object.entries(a.cria ?? {})) { semear(this.srv.estado, c, x); if (!a.sobre) ev = this.srv.evento('origem', `arquivo:${c}`, a.evento) }
        ev ??= this.srv.evento('origem', a.sobre ?? 'mao', a.evento)
        this.srv.causa = ev
        for (const n of a.para ?? []) this.srv.parar(this.srv.conteiner(n)!)
        this.srv.causa = null
      }
      this.srv.avancar(1)
    }
    this.chegada = this.srv.estado.agora
    this.foraAntes = this.srv.estado.site.segundosFora
  }

  avancar(segundos = 1): void {
    if (this.resultado) return
    for (let i = 0; i < segundos; i++) { this.srv.avancar(1); this.conferirDanos() }
  }

  conferirDanos(): void {
    for (const d of this.falha.danos) {
      if (this.danos.some((x) => x.id === d.id) || !this.srv.vale(d.quando)) continue
      this.danos.push({ id: d.id, t: this.srv.estado.agora, texto: d.texto, fatal: !!d.fatal })
      this.srv.evento('dano', `dano:${d.id}`, d.texto, [this.srv.comandos.at(-1)?.evento])
    }
    if (this.danos.some((d) => d.fatal) && !this.resultado) this.resultado = this.fechar('perda')
  }

  objetivos(): { texto: string; ok: boolean }[] {
    return this.falha.objetivos.map((o) => ({ texto: o.texto, ok: this.srv.vale(o.quando) }))
  }
  podeEncerrar(): boolean { return !this.resultado && this.objetivos().every((o) => o.ok) }

  /** A dica da vez depende do estado do servidor, não de quanto tempo passou. */
  dica(): { indice: number; passos: { texto: string; comando?: string }[]; restam: number } | null {
    const indice = this.falha.dicas.findIndex((d) => this.srv.vale(d.quando))
    if (indice < 0) return null
    const todos = this.falha.dicas[indice]!.passos
    const vistos = this.dicasVistas.get(indice) ?? 0
    return { indice, passos: todos.slice(0, vistos), restam: todos.length - vistos }
  }
  pedirDica(): void {
    const d = this.dica()
    if (d && d.restam > 0) this.dicasVistas.set(d.indice, d.passos.length + 1)
  }
  get totalDicas(): number { return [...this.dicasVistas.values()].reduce((a, b) => a + b, 0) + this.elosAbertos.size }

  // ── A corrente de causa, que se abre conforme a investigação ──────────────

  /** Elos que a pessoa preferiu abrir em vez de investigar. */
  readonly elosAbertos = new Set<number>()
  abrirElo(id: number): void { if (!this.eloVisto(this.srv.eventoPorId(id)!)) this.elosAbertos.add(id) }

  /** A queda mais recente do site, da origem até ela. */
  correnteDaQueda(): { evento: Evento; visto: boolean }[] {
    const queda = this.srv.estado.eventos.findLast((e) => e.sobre === 'site' && e.tipo === 'ruim')
    return queda ? this.srv.corrente(queda.id).map((evento) => ({ evento, visto: this.eloVisto(evento) })) : []
  }
  private eloVisto(e: Evento): boolean {
    if (this.resultado || e.sobre === 'site' || this.elosAbertos.has(e.id)) return true
    const re = this.pistas(e.sobre)
    return this.srv.comandos.some((c) => re.test(c.linha))
  }
  /** Que comandos mostram aquele fato a quem olha. */
  private pistas(sobre: string): RegExp {
    const [tipo, alvo = ''] = sobre.split(/:(.*)/s)
    const nome = alvo.slice(alvo.lastIndexOf('/') + 1).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    switch (tipo) {
      case 'disco': return /\bdf\b|system df/
      case 'conteiner': return /docker (ps|compose ps|inspect|logs)/
      case 'escrita': return new RegExp(`logs.*\\b${nome}\\b|-json\\.log|find .*-size|du .*containers`)
      case 'cpu': return /^(uptime|top|htop|ps)\b|docker stats/
      case 'processo': return /^(top|htop|ps aux|ps -e|pgrep)|docker (top|exec \S+ ps)/
      case 'memoria': return alvo ? /docker stats|^(ps aux|top|htop)/ : /dmesg|journalctl|^(free|top|htop)/
      case 'cert': return /curl .*(https|loja\.example)|openssl/
      case 'cron': return /journalctl|systemctl status cron|cron\.d/
      case 'arquivo': return new RegExp(nome)
      default: return /.^/
    }
  }

  /** Encerra o chamado e deixa o servidor rodar sozinho. É o teste que vale. */
  encerrar(): Resultado {
    const g = this.provar()
    for (;;) { const r = g.next(); if (r.done) return r.value }
  }
  /** O mesmo, em fatias de um minuto simulado: dá para desenhar a noite passando. */
  *provar(): Generator<Prova, Resultado, void> {
    if (this.resultado) return this.resultado
    this.conferirDanos()
    if (this.resultado) return this.resultado
    const ressalvas = this.falha.ressalvas.filter((r) => this.srv.vale(r.quando)).map((r) => r.texto)
    const parcial = this.fechar('resolvido', ressalvas)
    const prova: Prova = { medidas: [], inicio: this.srv.estado.agora, fim: 0 }
    const e = this.srv.estado
    let fora = 0
    const en = this.falha.ensaio
    const dia = Math.floor(e.agora / 86400) * 86400
    // Quem encerra depois da hora marcada faz o teste em seguida.
    const marca = en ? Math.max(e.agora + 60, dia + Date.parse(`1970-01-01T${en.as}:00Z`) / 1000) : Infinity
    const fim = marca + (en?.prazo ?? 0)
    for (let s = 0; s < this.falha.provaHoras * 3600; s++) {
      this.srv.avancar(1)
      if (en && e.agora === marca) {
        this.srv.avisosDesde = e.agora
        const ev = this.srv.evento('origem', 'ensaio', en.evento)
        const c = en.derruba ? this.srv.conteiner(en.derruba) : undefined
        if (c?.estado === 'running') this.srv.cair(c, 1, `${c.def.nome} saiu com código 1`, [ev])
      }
      if (en && e.agora === fim) {
        const ok = this.srv.vale(en.exige)
        prova.ensaio = { t: e.agora, ok }
        if (!ok) { prova.voltou = { t: e.agora, corrente: [] }; break }
        // Avisada, a pessoa liga de volta e a noite segue.
        const c = en.derruba ? this.srv.conteiner(en.derruba) : undefined
        if (c && c.estado === 'exited') this.srv.ligar(c)
      }
      if (s % 60 === 59) { prova.medidas.push(e.medidas.at(-1)!); prova.fim = e.agora; yield prova }
      fora = e.site.http === 200 || (e.agora >= marca && e.agora <= fim + 30) ? 0 : fora + 1
      if (fora >= 60) {
        const id = e.fatos.site!
        prova.voltou = { t: e.site.foraDesde ?? e.agora, corrente: this.srv.corrente(id) }
        break
      }
    }
    prova.fim = e.agora
    const r = prova.voltou ? { ...parcial, desfecho: 'voltou' as const, criterios: this.criterios('voltou', parcial) } : parcial
    this.resultado = { ...r, prova }
    return this.resultado
  }

  private fechar(desfecho: Resultado['desfecho'], ressalvas: string[] = []): Resultado {
    const e = this.srv.estado
    const r: Resultado = {
      desfecho, ressalvas, danos: [...this.danos], dicas: this.totalDicas, comandos: this.srv.comandos.length,
      segundosFora: e.site.segundosFora - this.foraAntes, segundosNoPlantao: e.agora - this.chegada, criterios: [],
    }
    r.criterios = this.criterios(desfecho, r)
    return r
  }
  private criterios(desfecho: Resultado['desfecho'], r: Resultado) {
    return [
      { texto: 'A causa foi embora, não só o sintoma', ok: desfecho === 'resolvido' },
      { texto: 'Site de volta em menos de 8 minutos', ok: desfecho !== 'perda' && r.segundosFora < 480 },
      { texto: 'Nada piorou pelo caminho', ok: r.danos.length === 0 },
      { texto: 'Nada ficou pendente para a manhã', ok: desfecho !== 'perda' && r.ressalvas.length === 0 },
      { texto: 'Sem dicas', ok: r.dicas === 0 },
    ]
  }
}

/** Erros que fariam uma falha ficar impossível ou sem sentido. Lista vazia = pode jogar. */
export function validarFalha(f: Falha): string[] {
  const p: string[] = []
  if (JSON.stringify(JSON.parse(JSON.stringify(f))) !== JSON.stringify(f)) p.push('a falha precisa ser dado puro, sem funções')
  const nomes = new Set(f.servidor.conteineres.map((c) => c.nome))
  for (const r of f.servidor.rota) if (!nomes.has(r)) p.push(`a rota cita o contêiner "${r}", que não existe`)
  for (const c of f.servidor.conteineres) if (!f.servidor.imagens.some((i) => i.nome === c.imagem)) p.push(`o contêiner "${c.nome}" usa a imagem "${c.imagem}", que não está na lista`)
  const citados = [...JSON.stringify(f).matchAll(/"conteiner":"([^"]+)"/g)].map((m) => m[1]!)
  for (const n of new Set(citados)) if (!nomes.has(n)) p.push(`uma condição cita o contêiner "${n}", que não existe`)
  if (!f.dicas.length) p.push('sem dicas, quem não conhece Linux fica preso')
  if (p.length) return p
  const t = new Plantao(f)
  if (t.podeEncerrar()) p.push('quando a pessoa assume, já está tudo resolvido')
  if (!t.dica()) p.push('nenhuma dica vale no começo do turno')
  return p
}
