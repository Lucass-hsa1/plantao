import { ESTADO_PT, fotoDisco, fotoProcessos, hora, humano, type Conteiner, type Plantao } from 'plantao-motor'
import { esc, pintar } from '../dom.ts'

/**
 * "Por dentro": o estado real do servidor simulado, lido direto do motor a cada
 * segundo. Só lê; quem muda o servidor é o terminal. O visual usa as variáveis
 * `--pd-*`, as mesmas do projeto Perfil Vivo, para os projetos ficarem parentes.
 */
export class PorDentro {
  private el: HTMLElement
  private p: Plantao
  private pid: number | null = null
  private aoUsarPista: () => void

  constructor(el: HTMLElement, p: Plantao, aoUsarPista: () => void) {
    this.el = el
    this.p = p
    this.aoUsarPista = aoUsarPista
    el.classList.add('pd')
    el.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-elo],[data-pid]')
      if (b?.dataset.elo) { p.abrirElo(Number(b.dataset.elo)); this.aoUsarPista(); this.desenhar() }
      if (b?.dataset.pid) { this.pid = this.pid === Number(b.dataset.pid) ? null : Number(b.dataset.pid); this.desenhar() }
    })
  }

  desenhar(): void {
    pintar(this.el, `<section><h2>O caminho de um pedido</h2>${this.mapa()}</section><section><h2>Da causa até a queda</h2>${corrente(this.p)}</section>
<section><h2>O que cada comando fez</h2>${efeitos(this.p)}</section><section><h2>Quem está com o processador</h2>${this.processos()}</section><section><h2>Quem está com o disco</h2>${this.disco()}</section>`)
  }

  private mapa(): string {
    const s = this.p.srv
    const e = s.estado
    const caixa = (c: Conteiner | undefined, nome: string) => {
      const ok = !!c && c.estado === 'running' && c.pronto && !c.errando
      const l = c ? s.processosDe(c.id) : []
      const est = !c ? 'ausente' : c.errando ? 'responde erro' : c.estado === 'running' && !c.pronto ? 'subindo' : ESTADO_PT[c.estado]!
      return `<div class="pd-no ${ok ? 'ok' : 'mal'}"><b>${esc(nome)}</b><span>${esc(est)}</span><small>${c && c.estado === 'running' ? `${(l.reduce((a, p) => a + p.cpuTem, 0) * 100).toFixed(0)}% cpu<br>${Math.round(l.reduce((a, p) => a + p.memMb, 0))} MB` : c ? `saiu com ${c.saida}<br>${c.reinicios} tentativas` : 'sem contêiner'}</small></div>`
    }
    const vivo = (n: string) => s.vale({ conteiner: n, esta: 'no-ar' })
    const fio = (ok: boolean) => `<i class="pd-fio ${ok ? 'ok' : 'mal'}"></i>`
    const [pr, we] = e.site.rota as [string, string]
    const uso = s.discoUsado / e.maquina.discoBytes
    const cpu = s.demandaCpu / e.maquina.nucleos
    const mem = s.memUsada / e.maquina.memMb
    const trilho = (n: string, v: number, t: string, mal: boolean) => `<div class="pd-trilho${mal ? ' mal' : ''}"><b>${n}</b><i><u style="width:${Math.min(100, v * 100).toFixed(1)}%"></u></i><span>${t}</span></div>`
    return `<div class="pd-mapa"><div class="pd-no cliente ${e.site.http === 200 ? 'ok' : 'mal'}"><b>cliente</b><span>${e.site.http === 200 ? 'recebe 200' : e.site.http ? `recebe ${e.site.http}` : 'sem conexão'}</span><small>${Math.round(Math.min(5000, e.site.latencia))} ms</small></div>${fio(s.vale({ conteiner: pr, esta: 'rodando' }))}${caixa(s.conteiner(pr), pr)}${fio(s.vale({ conteiner: we, esta: 'rodando' }) && e.site.http !== 504)}${caixa(s.conteiner(we), we)}${fio(vivo('banco'))}${caixa(s.conteiner('banco'), 'banco')}</div>
<div class="pd-base"><div class="pd-trilhos">${trilho('Disco', uso, `${humano(s.livre)} livres`, uso > 0.85)}${trilho('Processador', cpu, `querem ${s.demandaCpu.toFixed(1).replace('.', ',')} de ${e.maquina.nucleos} núcleos`, cpu > 0.9)}${trilho('Memória', mem, `${humano((e.maquina.memMb - s.memUsada) * 1048576)} livres`, mem > 0.85)}</div>${caixa(s.conteiner('fila'), 'fila')}</div>`
  }

  private processos(): string {
    const g = fotoProcessos(this.p.srv)
    const n = this.p.srv.estado.maquina.nucleos
    const sel = this.pid === null ? undefined : this.p.srv.estado.processos.find((p) => p.pid === this.pid)
    const ev = sel?.evento ? this.p.srv.eventoPorId(sel.evento) : undefined
    return `<div class="pd-grupos">${g.map((x) => {
      const t = x.lista.reduce((a, p) => a + p.cpuTem, 0)
      return `<div><h3>${esc(x.nome)}<span>${((100 * t) / n).toFixed(0)}%</span></h3><div class="pd-celulas">${x.lista.map((p) => `<button type="button" data-pid="${p.pid}" class="${p.cpuQuer > 0.5 ? 'quente' : p.cpuTem > 0.05 ? 'morno' : ''}${p.pid === this.pid ? ' sel' : ''}" aria-label="${esc(p.nome)}, processo ${p.pid}" title="${esc(`${p.pid} ${p.comando}`)}"></button>`).join('')}</div></div>`
    }).join('')}</div><p class="pd-detalhe">${sel ? `<code>${sel.pid}</code> <code>${esc(sel.comando)}</code> desde ${hora(sel.inicio)}, com ${(sel.cpuTem * 100).toFixed(0)}% de um núcleo (${Math.round(sel.cpuKernel * 100)}% disso no kernel).${ev && ev.tipo === 'ruim' ? ` ${esc(maiuscula(ev.texto))}.` : ''}` : 'Cada quadrado é um processo. Cheio: quer um núcleo inteiro só para ele. Toque para ver qual é.'}</p>`
  }

  private disco(): string {
    const f = fotoDisco(this.p.srv)
    const max = f[0]?.bytes ?? 1
    return `<ol class="pd-disco">${f.map((x) => `<li><b>${esc(x.nome)}</b><span>${humano(x.bytes)}</span><i style="width:${((100 * x.bytes) / max).toFixed(1)}%"></i><small>${esc(x.detalhe)}</small></li>`).join('')}</ol>`
  }
}

const maiuscula = (s: string) => s[0]!.toUpperCase() + s.slice(1)

/** Do primeiro acontecimento até o site cair. Elo não investigado fica fechado. */
export function corrente(p: Plantao): string {
  const l = p.correnteDaQueda()
  if (!l.length) return '<p>O site ainda não caiu.</p>'
  const falta = l.filter((x) => !x.visto).length
  return `<ol class="pd-corrente">${l.map(({ evento: e, visto }, i) => `<li class="${visto ? '' : 'fechado'}"><time>${visto ? hora(e.t) : '--:--:--'}</time>${visto ? `<span>${esc(maiuscula(e.texto))}</span>` : `<span>${i ? 'Um elo que você ainda não investigou' : 'A origem'}</span><button type="button" data-elo="${e.id}">Abrir (vale 1 dica)</button>`}</li>`).join('')}</ol>${falta ? '<p class="pd-detalhe">Os elos se abrem sozinhos conforme você olha o lugar certo no terminal.</p>' : ''}`
}

export function efeitos(p: Plantao, todos = false): string {
  const l = p.srv.comandos.map((c) => ({ c, cons: p.srv.consequencias(c.evento).filter((e) => !['espaco', 'mortes'].includes(e.sobre)) })).filter((x) => x.c.linha)
  if (!l.length) return '<p>Nenhum comando ainda. Cada um aparece aqui com o que mudou no servidor, inclusive minutos depois.</p>'
  return `<ol class="pd-efeitos">${(todos ? l : l.slice(-7)).reverse().map(({ c, cons }) => `<li><time>${hora(c.t)}</time><code>${esc(c.linha)}</code>${c.efeitos.length || cons.length ? `<ul>${c.efeitos.map((e) => `<li class="${e.tom}">${esc(e.texto)}${e.de !== undefined ? `: ${esc(e.de)} → ${esc(e.para)}` : ''}</li>`).join('')}${cons.slice(0, 6).map((e) => `<li class="seg ${e.tipo === 'bom' ? 'bom' : e.tipo === 'ruim' || e.tipo === 'dano' ? 'ruim' : ''}">${hora(e.t)} ${esc(e.texto)}</li>`).join('')}</ul>` : `<em>${c.tFim === undefined ? 'rodando' : c.codigo && c.codigo !== 130 ? `não deu certo (saída ${c.codigo})` : 'só olhou, não mudou nada'}</em>`}</li>`).join('')}</ol>`
}
