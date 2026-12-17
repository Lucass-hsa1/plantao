import { COMANDOS, type Grupo, type Plantao, type Sugestao, type Tarefa } from 'plantao-motor'
import { $, esc, pintar } from './dom.ts'

const GRUPOS: [Grupo, string][] = [['maquina', 'A máquina'], ['conteineres', 'Contêineres'], ['registros', 'Registros'], ['arquivos', 'Arquivos'], ['agir', 'Agir']]
const PASTAS = /(?<![\w"])(?:\/[\w.@+:-]*[\w@+-])+\/?/

/**
 * Terminal com duas mãos: teclado no computador; no celular, peças que montam o
 * comando. As peças vêm do mesmo completador do Tab, então só oferecem o que existe.
 */
export class Terminal {
  readonly raiz: HTMLElement
  private p: Plantao
  private aoRodar: () => void
  private tarefa: Tarefa | null = null
  private quadro: HTMLElement | null = null
  private hist = -1
  private grupo: Grupo = 'maquina'
  private tela: HTMLElement
  private campo: HTMLInputElement
  private toque = matchMedia('(pointer: coarse), (max-width: 820px)')

  constructor(raiz: HTMLElement, p: Plantao, aoRodar: () => void) {
    this.raiz = raiz
    this.p = p
    this.aoRodar = aoRodar
    raiz.innerHTML = `
      <div class="tela" tabindex="0" role="log" aria-label="Saída do terminal"></div>
      <form class="linha" autocomplete="off"><label class="prompt" for="cmd"></label><input id="cmd" autocapitalize="off" autocorrect="off" spellcheck="false" enterkeyhint="send" aria-label="Comando">
        <button type="button" class="apaga" aria-label="Apagar a última peça">⌫</button><button type="button" class="para" hidden>Interromper</button><button class="envia">Enviar</button></form>
      <div class="pecas"></div>`
    this.tela = $('.tela', raiz)
    this.campo = $<HTMLInputElement>('#cmd', raiz)
    $('form', raiz).addEventListener('submit', (e) => { e.preventDefault(); this.enviar() })
    this.campo.addEventListener('input', () => this.pecas())
    this.campo.addEventListener('keydown', (e) => this.tecla(e))
    $('.para', raiz).addEventListener('click', () => this.interromper())
    $('.apaga', raiz).addEventListener('click', () => { this.linha = this.linha.trimEnd().replace(/(?:^|(?<=[\s/]))[^\s/]*\/?$/, ''); this.pecas() })
    this.tela.addEventListener('click', (e) => {
      const t = (e.target as HTMLElement).closest<HTMLElement>('[data-t]')
      if (t && !getSelection()?.toString()) this.juntar(t.dataset.t!)
      else if (!this.toque.matches && !getSelection()?.toString()) this.campo.focus()
    })
    $('.pecas', raiz).addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button')
      if (!b) return
      if (b.dataset.grupo) { this.grupo = b.dataset.grupo as Grupo; this.pecas() } else if (b.dataset.r !== undefined) this.responder(b.dataset.r)
      else if (b.dataset.dobra) { this.raiz.classList.toggle('dobrada'); this.pecas(); this.tela.scrollTop = this.tela.scrollHeight } else if (b.dataset.teclado) this.teclado(this.campo.readOnly)
      else if (b.dataset.peca !== undefined) this.por(b.dataset.peca, Number(b.dataset.ini), b.dataset.aberto === '1')
    })
    this.teclado(!this.toque.matches)
    this.toque.addEventListener('change', () => this.teclado(!this.toque.matches))
    this.prompt()
    this.pecas()
  }

  get linha(): string { return this.campo.value }
  set linha(v: string) { this.campo.value = v; this.campo.scrollLeft = 1e6 }

  /** Aviso do próprio jogo, fora da conversa com o servidor. */
  aviso(html: string): void { const d = document.createElement('div'); d.className = 'aviso'; d.innerHTML = html; this.tela.append(d); this.rolar() }

  private teclado(sim: boolean): void {
    this.campo.readOnly = !sim
    this.raiz.classList.toggle('por-pecas', !sim)
    if (sim) this.campo.focus()
    this.pecas()
  }
  private juntar(t: string): void { this.linha = `${this.linha}${!this.linha || /[\s/]$/.test(this.linha) ? '' : ' '}${t}`; if (!this.campo.readOnly) this.campo.focus(); this.pecas() }
  private por(texto: string, ini: number, aberto: boolean): void {
    this.linha = this.linha.slice(0, ini) + texto + (aberto ? '' : ' ')
    if (!this.campo.readOnly) this.campo.focus()
    this.pecas()
  }

  private tecla(e: KeyboardEvent): void {
    const h = this.p.srv.historico
    if (e.ctrlKey && e.key.toLowerCase() === 'c' && !getSelection()?.toString()) { e.preventDefault(); if (this.tarefa) this.interromper(); else { this.ecoar(`${this.linha}^C`); this.linha = ''; this.pecas() } } else if (e.ctrlKey && e.key.toLowerCase() === 'l') { e.preventDefault(); this.tela.replaceChildren() } else if (e.ctrlKey && e.key.toLowerCase() === 'u') { e.preventDefault(); this.linha = ''; this.pecas() } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault()
      if (this.hist < 0) this.hist = h.length
      this.hist = Math.max(0, Math.min(h.length, this.hist + (e.key === 'ArrowUp' ? -1 : 1)))
      this.linha = h[this.hist] ?? ''
      this.pecas()
    } else if (e.key === 'Tab' && !e.shiftKey && this.linha) {
      e.preventDefault()
      const { itens, inicio } = this.p.srv.completar(this.linha)
      if (itens.length === 1) this.por(itens[0]!.texto, inicio, !!itens[0]!.aberto)
      else if (itens.length) {
        let c = itens[0]!.texto
        for (const i of itens) while (!i.texto.startsWith(c)) c = c.slice(0, -1)
        if (c.length > this.linha.length - inicio) this.por(c, inicio, true)
      }
    }
  }

  rodar(linha: string): void { if (this.tarefa) this.interromper(); this.linha = linha; this.enviar() }

  private enviar(): void {
    if (this.tarefa?.pergunta) { const r = this.linha; this.linha = ''; this.responder(r); return }
    if (this.tarefa || this.p.resultado) return
    const l = this.linha.trim()
    this.linha = ''
    this.hist = -1
    this.ecoar(l)
    this.quadro = null
    const t = this.p.srv.iniciar(l, { texto: (s, e) => this.escrever(s, e, l), quadro: (s) => this.trocar(s, l) })
    this.p.conferirDanos()
    if (t.fim) this.terminou()
    else { this.tarefa = t; const a = t.aoFim; t.aoFim = () => { a?.(); this.tarefa = null; this.terminou() } }
    this.prompt()
    this.pecas()
    this.aoRodar()
  }
  private responder(r: string): void { const t = this.tarefa; if (!t) return; this.p.srv.responder(t, r); this.prompt(); this.pecas(); this.aoRodar() }
  interromper(): void { if (!this.tarefa) return; this.escrever('^C\n', false, ''); this.p.srv.cancelar(this.tarefa); this.aoRodar() }
  private terminou(): void { this.quadro = null; this.prompt(); this.pecas() }

  private ecoar(l: string): void {
    const d = document.createElement('div')
    d.className = 'eco'
    d.innerHTML = `<span>${esc(this.p.srv.prompt())}</span>${esc(l)}`
    this.tela.append(d)
    this.tela.scrollTop = this.tela.scrollHeight
  }
  private escrever(s: string, erro: boolean, cmd: string): void {
    if (!s) return
    const d = document.createElement('span')
    const casa = s.startsWith('plantão:')
    d.className = casa ? 'casa' : erro ? 'erro' : ''
    d.innerHTML = this.tocavel(casa ? s.replace(/`([^`]+)`/g, '$1') : s, cmd)
    this.tela.append(d)
    while (this.tela.childNodes.length > 400) this.tela.firstChild!.remove()
    this.rolar()
  }
  private trocar(s: string, cmd: string): void {
    if (s === '\f') { this.tela.replaceChildren(); return }
    if (!this.quadro) { this.quadro = document.createElement('div'); this.quadro.className = 'quadro'; this.tela.append(this.quadro) }
    this.quadro.innerHTML = this.tocavel(s, cmd)
    this.rolar()
  }
  private rolar(): void { const t = this.tela; if (t.scrollHeight - t.scrollTop - t.clientHeight < 600) t.scrollTop = t.scrollHeight }

  /** Nome de contêiner, caminho e número de processo na saída viram peças. */
  private tocavel(s: string, cmd: string): string {
    const e = this.p.srv.estado
    const nomes = e.conteineres.map((c) => c.def.nome).join('|') || '-'
    const pids = /\b(ps|top|htop|pgrep|pstree)\b/.test(cmd) ? '|(?<=^\\s*(?:[\\w]+ +)?)\\d{3,5}(?= )|(?<=\\()\\d{3,5}(?=\\))|^\\d{3,5}$' : ''
    const re = new RegExp(`${PASTAS.source}|(?<![\\w/.-])(?:${nomes})(?![\\w/.-])${pids}`, 'gm')
    let r = ''
    let i = 0
    for (const m of s.matchAll(re)) {
      if (m[0].length < 2 || /^\/\d/.test(m[0])) continue
      r += `${esc(s.slice(i, m.index))}<span data-t="${esc(m[0])}">${esc(m[0])}</span>`
      i = m.index + m[0].length
    }
    return r + esc(s.slice(i))
  }

  private prompt(): void {
    const dentro = this.p.srv.sessao.conteiner
    const curto = this.toque.matches ? `${dentro ? this.p.srv.conteiner(dentro)?.def.nome : ''}#` : this.p.srv.prompt()
    $('.prompt', this.raiz).textContent = this.tarefa ? (this.tarefa.pergunta ? 'y/N' : 'rodando…') : curto
    const ocupado = !!this.tarefa && !this.tarefa.pergunta
    this.raiz.classList.toggle('ocupado', ocupado)
    $('.para', this.raiz).hidden = !this.tarefa
  }

  /** Redesenha as peças do próximo pedaço do comando. */
  pecas(): void {
    const alvo = $('.pecas', this.raiz)
    const curto = !this.campo.readOnly
    const modo = this.toque.matches ? `${curto ? '' : `<button type="button" class="modo" data-dobra="1">${this.raiz.classList.contains('dobrada') ? 'Abrir peças' : 'Ver saída'}</button>`}<button type="button" class="modo" data-teclado="1">${curto ? 'Usar peças' : 'Usar teclado'}</button>` : ''
    if (this.tarefa?.pergunta) { pintar(alvo, `<div class="lista"><button type="button" data-r="y"><b>y</b><span>sim, pode fazer</span></button><button type="button" data-r="N"><b>N</b><span>não, deixa como está</span></button></div>`); return }
    if (this.tarefa) { pintar(alvo, '<p>O comando está rodando. Use Interromper para voltar.</p>'); return }
    const { itens, inicio, pronto } = this.p.srv.completar(this.linha)
    $('.envia', this.raiz).classList.toggle('pronto', pronto && !!this.linha.trim())
    const peca = (i: Sugestao) => `<button type="button" class="${i.mexe ? 'mexe' : ''}" data-peca="${esc(i.texto)}" data-ini="${inicio}" data-aberto="${i.aberto ? 1 : 0}"><b>${esc(encurtar(i.texto, i.aberto || i.texto.startsWith('/')))}</b><span>${esc(i.descricao)}</span></button>`
    if (curto) { pintar(alvo, `${modo}<div class="lista curta">${(this.linha ? itens : itens.filter((i) => ['ajuda', 'docker', 'top', 'df', 'ps', 'journalctl', 'ls', 'curl'].includes(i.texto))).slice(0, 8).map(peca).join('')}</div>`); return }
    if (!this.linha) {
      const abas = GRUPOS.map(([g, n]) => `<button type="button" data-grupo="${g}" aria-pressed="${g === this.grupo}">${n}</button>`).join('')
      const l = COMANDOS.filter((d) => d.grupo === this.grupo)
      pintar(alvo, `<div class="abas">${modo}${abas}</div><div class="lista">${l.map((d) => peca({ texto: d.nome, descricao: d.resumo, tipo: 'comando', mexe: d.mexe })).join('')}</div>`)
      return
    }
    pintar(alvo, `<div class="abas"><em>${itens.length ? (pronto ? 'Pode enviar, ou acrescentar:' : 'Agora escolha:') : 'Pronto para enviar.'}</em>${modo}</div><div class="lista">${itens.slice(0, 40).map(peca).join('')}</div>`)
  }
}

/** Caminho comprido: mostra só o fim, que é o que distingue. */
function encurtar(t: string, caminho?: boolean): string {
  const n = caminho ? t.replace(/\/$/, '').split('/').pop()! + (t.endsWith('/') ? '/' : '') : t
  return t === '/' ? '/' : n.length > 26 ? `${n.slice(0, 10)}…${n.slice(-13)}` : n
}
