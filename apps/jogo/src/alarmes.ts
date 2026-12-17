import type { Plantao } from 'plantao-motor'
import { esc } from './dom.ts'

/**
 * Painel anunciador, como o das salas de controle: cada placa é um alarme,
 * pisca quando acende e fica firme depois de reconhecida. A que acendeu
 * primeiro leva a marca, porque costuma ser a mais perto da causa.
 */
export interface Placa { id: string; texto: string; nivel: 0 | 1 | 2; sobre: string }

export function placas(p: Plantao): Placa[] {
  const s = p.srv
  const e = s.estado
  const uso = s.discoUsado / e.maquina.discoBytes
  const mem = s.memUsada / e.maquina.memMb
  const cpu = s.demandaCpu / e.maquina.nucleos
  const fora = e.site.http !== 200
  const caido = e.conteineres.filter((c) => c.estado !== 'running' || c.saude === 'unhealthy')
  return [
    { id: 'site', texto: 'Site fora do ar', nivel: fora ? 2 : 0, sobre: 'site' },
    { id: 'lento', texto: 'Resposta lenta', nivel: e.site.latencia > 3000 ? 2 : e.site.latencia > 1200 ? 1 : 0, sobre: 'cpu' },
    { id: 'banco', texto: 'Banco parado', nivel: s.vale({ conteiner: 'banco', esta: 'no-ar' }) ? 0 : 2, sobre: 'conteiner:banco' },
    { id: 'conteiner', texto: 'Contêiner com problema', nivel: caido.length ? 1 : 0, sobre: caido[0] ? `conteiner:${caido[0].def.nome}` : '' },
    { id: 'disco', texto: 'Disco cheio', nivel: uso > 0.97 ? 2 : uso > 0.85 ? 1 : 0, sobre: 'disco' },
    { id: 'cpu', texto: 'Processador no teto', nivel: cpu > 1.5 ? 2 : cpu > 0.9 ? 1 : 0, sobre: 'cpu' },
    { id: 'memoria', texto: 'Memória no fim', nivel: mem > 0.95 ? 2 : mem > 0.85 ? 1 : 0, sobre: 'memoria' },
    // Quem atende por https tem a placa do certificado no lugar da placa da fila.
    s.def.conteineres.some((c) => c.tls)
      ? { id: 'cert', texto: 'Certificado vencido', nivel: e.site.recusa ? 2 : 0, sobre: 'cert' }
      : { id: 'fila', texto: 'Fila parada', nivel: s.vale({ conteiner: 'fila', esta: 'rodando' }) ? 0 : 1, sobre: 'conteiner:fila' },
  ]
}

export class Alarmes {
  private vistos = new Set<string>()
  private acesos = new Set<string>()
  private p: Plantao
  constructor(p: Plantao) { this.p = p }

  reconhecer(): void { for (const x of this.acesos) this.vistos.add(x) }
  get pendentes(): boolean { return [...this.acesos].some((x) => !this.vistos.has(x)) }

  /** Quando o problema começou: um fato ruim pode ter piorado depois ("caiu", "o Docker desistiu"). */
  private comeco(sobre: string): number {
    let f = this.p.srv.fato(sobre)
    if (f?.tipo !== 'ruim') return Infinity
    for (;;) {
      const a = this.p.srv.eventoPorId(f.causas[0] ?? 0)
      if (a?.sobre !== sobre || a.tipo !== 'ruim') return f.id
      f = a
    }
  }

  html(): { html: string; novo: boolean } {
    const l = placas(this.p)
    let novo = false
    for (const x of l) {
      if (x.nivel && !this.acesos.has(x.id)) { this.acesos.add(x.id); novo = true }
      if (!x.nivel) { this.acesos.delete(x.id); this.vistos.delete(x.id) }
    }
    const ordem = l.filter((x) => x.nivel).map((x) => ({ x, n: this.comeco(x.sobre) })).sort((a, b) => a.n - b.n)
    const primeira = ordem[0] && ordem[0].n < Infinity && ordem.length > 1 ? ordem[0].x.id : ''
    return {
      novo,
      html: l.map((x) => `<li class="placa n${x.nivel}${x.nivel && !this.vistos.has(x.id) ? ' pisca' : ''}"><span>${esc(x.texto)}${x.id === primeira ? ' <em title="Acendeu antes das outras">1ª a acender</em>' : ''}</span><i class="so-leitor">${x.nivel ? ', aceso' : ', apagado'}</i></li>`).join(''),
    }
  }
}
