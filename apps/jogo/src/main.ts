import '@fontsource/b612/latin-400.css'
import '@fontsource/b612/latin-700.css'
import '@fontsource/barlow-condensed/latin-600.css'
import '@fontsource/inconsolata/latin-400.css'
import '@fontsource/inconsolata/latin-700.css'
import './estilo.css'
import './por-dentro/por-dentro.css'
import { FALHAS } from 'plantao-fases'
import { duracao, hora, Plantao, type Falha } from 'plantao-motor'
import { Alarmes } from './alarmes.ts'
import { $, esc, pintar } from './dom.ts'
import { livro, passarANoite } from './livro.ts'
import { PorDentro } from './por-dentro/index.ts'
import { registrador } from './registrador.ts'
import * as som from './som.ts'
import { Terminal } from './terminal.ts'

const app = $('#app')
let relogio = 0

const NIVEL = { 1: 'fácil', 2: 'médio', 3: 'difícil' }
const guardado = (id: string) => Number(localStorage.getItem(`plantao:${id}`) ?? 0)

function parede(): void {
  clearInterval(relogio)
  document.body.className = ''
  app.onclick = null
  app.innerHTML = `<main class="parede"><header><h1>Plantão</h1><p>São 3 da manhã, o alerta tocou e o servidor caiu. Você tem um terminal. Ache a causa e resolva sem piorar.</p></header>
<ul class="anunciador grande">${FALHAS.map((f, i) => `<li><button type="button" class="placa n2 pisca" data-fase="${f.id}"><span>${esc(f.placa)}</span><small>${esc(f.resumo)}</small><em>${guardado(f.id) ? `melhor: ${guardado(f.id)} de 5` : i === 0 ? 'comece por aqui' : NIVEL[f.dificuldade]}</em></button></li>`).join('')}</ul>
<footer><p>O servidor é simulado dentro desta página. Nenhum comando chega a uma máquina de verdade, então pode errar à vontade.</p><p>Nunca usou Linux? As dicas levam até o fim, e no celular os comandos são montados por peças.</p></footer></main>`
  app.onclick = (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-fase]')
    if (b) chamado(FALHAS.find((f) => f.id === b.dataset.fase)!)
  }
  history.replaceState(null, '', location.pathname + location.search)
}

/** O telefone tocando. Enquanto se lê, a falha já está sendo simulada. */
function chamado(f: Falha): void {
  const d = document.createElement('dialog')
  d.className = 'telefone'
  d.innerHTML = `<h2></h2><ol>${f.chamado.map((m) => `<li><b>${esc(m.de)}</b>${esc(m.texto)}</li>`).join('')}</ol><button type="button" class="botao" autofocus>Assumir o plantão</button><button type="button" class="botao claro">Agora não</button>`
  document.body.append(d)
  $('h2', d).textContent = hora(Date.parse(`2000-01-01T${f.comecaEm}:00Z`) / 1000 + f.antes + 1).slice(0, 5)
  d.showModal()
  // Simular a queda leva um instante: a janela aparece antes.
  let p: Plantao | null = null
  const preparo = setTimeout(() => { p = new Plantao(f) }, 60)
  const [sim, nao] = d.querySelectorAll('button')
  sim!.onclick = () => { clearTimeout(preparo); d.close(); turno(p ?? new Plantao(f)) }
  nao!.onclick = () => d.close()
  d.onclose = () => d.remove()
}

type Aba = 'terminal' | 'graficos' | 'dentro' | 'chamado'

function turno(p: Plantao): void {
  clearInterval(relogio)
  app.onclick = null
  document.body.className = 'em-turno'
  app.innerHTML = `<main class="mesa" data-aba="terminal">
<header class="topo"><div class="visor"><time></time><span></span></div><ul class="anunciador"></ul><div class="comandos"><button type="button" class="botao rec">Reconhecer</button><button type="button" class="botao encerra">Encerrar chamado</button></div></header>
<section class="terminal" aria-label="Terminal"></section>
<aside class="lado"><div class="lado-cab"><button type="button" class="pd-interruptor" role="switch" aria-checked="false">Por dentro<span class="pd-chave"></span></button><button type="button" class="botao claro som" aria-pressed="${som.ligado}">Som</button><button type="button" class="botao claro sair">Sair</button></div>
<div class="folha"><div class="chamado"></div><div class="registrador" aria-label="Gráficos dos últimos 20 minutos"></div></div><div class="dentro" hidden></div></aside>
<nav class="abas-baixo">${([['terminal', 'Terminal'], ['graficos', 'Gráficos'], ['dentro', 'Por dentro'], ['chamado', 'Chamado']] as [Aba, string][]).map(([a, n]) => `<button type="button" data-aba="${a}" aria-pressed="${a === 'terminal'}">${n}</button>`).join('')}</nav></main>`
  const mesa = $('.mesa')
  const alarmes = new Alarmes(p)
  const dentro = $('.dentro')
  const painel = new PorDentro(dentro, p, () => desenhar())
  const chave = $('.pd-interruptor')
  let ponto: number | null = null
  let aberto = false
  let fim = false

  const abrir = (v: boolean) => {
    aberto = v
    chave.setAttribute('aria-checked', String(v))
    mesa.classList.toggle('aberta', v)
    dentro.hidden = !v
    if (v) painel.desenhar()
  }
  const aba = (a: Aba) => {
    mesa.dataset.aba = a
    for (const b of mesa.querySelectorAll<HTMLElement>('.abas-baixo button')) b.setAttribute('aria-pressed', String(b.dataset.aba === a))
    abrir(a === 'dentro')
  }

  const desenhar = () => {
    const e = p.srv.estado
    const s = e.site
    $('.visor time').textContent = hora(e.agora)
    pintar($('.visor span'), s.http === 200 ? 'site no ar' : `fora há ${duracao(e.agora - (s.foraDesde ?? e.agora))}`)
    $('.visor').classList.toggle('mal', s.http !== 200)
    const a = alarmes.html()
    pintar($('.topo .anunciador'), a.html)
    if (a.novo) som.tocar()
    $<HTMLButtonElement>('.rec').disabled = !alarmes.pendentes
    const pode = p.podeEncerrar()
    $('.encerra').classList.toggle('pronto', pode)
    pintar($('.registrador'), registrador(p, ponto))
    const d = p.dica()
    const avisos = p.srv.estado.avisos.slice(-3)
    pintar($('.chamado'), `${avisos.length ? `<div class="avisos" role="status"><h2>No seu telefone</h2><ul>${avisos.map((a) => `<li><time>${hora(a.t).slice(0, 5)}</time>${esc(a.texto)}</li>`).join('')}</ul></div>` : ''}<div class="objetivos"><h2>Para encerrar</h2><ul>${p.objetivos().map((o) => `<li class="${o.ok ? 'sim' : ''}"><i></i>${esc(o.texto)}<span class="so-leitor">${o.ok ? ', feito' : ', falta'}</span></li>`).join('')}</ul></div>
<div class="dica"><h2>${d?.passos.length ? 'Dica' : 'O chamado'}</h2>${d?.passos.length ? `<ol>${d.passos.map((x) => `<li>${esc(x.texto).replace(/`([^`]+)`/g, '<code>$1</code>')}${x.comando ? `<button type="button" data-cmd="${esc(x.comando)}"><code>${esc(x.comando)}</code><span>Rodar</span></button>` : ''}</li>`).join('')}</ol>` : `<p>${p.falha.chamado.map((m) => `<b>${esc(m.de)}:</b> ${esc(m.texto)}`).join('<br>')}</p>`}${d && d.restam ? `<button type="button" class="botao claro pede">${d.passos.length ? 'Mais uma dica' : 'Pedir uma dica'}</button>` : ''}</div>`)
    if (aberto) painel.desenhar()
  }

  const encerrarTurno = async () => {
    if (fim) return
    fim = true
    clearInterval(relogio)
    document.body.className = ''
    const r = p.resultado ?? (await passarANoite(app, p))
    const ok = r.criterios.filter((c) => c.ok).length
    if (ok > guardado(p.falha.id)) localStorage.setItem(`plantao:${p.falha.id}`, String(ok))
    livro(app, p, { denovo: () => { app.onclick = null; turno(new Plantao(p.falha)) }, painel: parede })
  }
  const terminal = new Terminal($('.terminal'), p, () => { desenhar(); if (p.resultado) setTimeout(encerrarTurno, 1800) })
  terminal.aviso(`Servidor simulado. ${matchMedia('(pointer: coarse), (max-width: 820px)').matches ? 'Monte o comando com as peças aqui embaixo.' : '<b>ajuda</b> lista os comandos, <b>Tab</b> completa.'} Nome, caminho ou número sublinhado na saída também vira peça.`)

  mesa.addEventListener('click', (ev) => {
    const b = (ev.target as HTMLElement).closest<HTMLElement>('button')
    if (!b) return
    if (b.dataset.cmd) { if (innerWidth <= 820) aba('terminal'); terminal.rodar(b.dataset.cmd) } else if (b.classList.contains('pede')) { p.pedirDica(); desenhar() } else if (b === chave) abrir(!aberto)
    else if (b.parentElement?.classList.contains('abas-baixo')) { aba(b.dataset.aba as Aba); desenhar() } else if (b.classList.contains('rec')) { alarmes.reconhecer(); desenhar() } else if (b.classList.contains('som')) b.setAttribute('aria-pressed', String(som.alternar()))
    else if (b.classList.contains('sair')) parede()
    else if (b.classList.contains('encerra')) {
      if (p.podeEncerrar()) void encerrarTurno()
      else { if (innerWidth <= 820) aba('terminal'); terminal.aviso(`Ainda não dá para encerrar. Falta: ${p.objetivos().filter((o) => !o.ok).map((o) => esc(o.texto.toLowerCase())).join('; ')}.`) }
    }
  })
  const folha = $('.registrador')
  folha.addEventListener('pointermove', (ev) => { const r = $('.papel', folha).getBoundingClientRect(); const x = (ev.clientX - r.left) / r.width; ponto = x >= 0 && x <= 1 ? x : null; pintar(folha, registrador(p, ponto)) })
  folha.addEventListener('pointerleave', () => { ponto = null; pintar(folha, registrador(p, null)) })

  desenhar()
  som.tocar()
  relogio = window.setInterval(() => {
    // Aba escondida: o servidor espera. Ninguém perde o turno por atender a porta.
    if (document.hidden || fim) return
    p.avancar(1)
    desenhar()
    if (p.resultado) void encerrarTurno()
  }, 1000)
  if (import.meta.env.DEV) Object.assign(window, { plantao: p })
}

parede()
