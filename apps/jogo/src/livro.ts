import { duracao, hora, horaCurta, type Plantao, type Prova, type Resultado } from 'plantao-motor'
import { $, esc, markdown } from './dom.ts'
import { corrente, maiuscula } from './por-dentro/index.ts'

const ROTEIROS = import.meta.glob<string>('../../../packages/fases/src/*/roteiro.md', { query: '?raw', import: 'default', eager: true })
const roteiroDe = (id: string) => Object.entries(ROTEIROS).find(([k]) => k.includes(`/${id}/`))?.[1] ?? ''

/** A noite passando: o servidor roda sozinho e a folha vai sendo riscada. */
export function passarANoite(raiz: HTMLElement, p: Plantao): Promise<Resultado> {
  raiz.innerHTML = `<main class="noite"><h1>Você voltou a dormir.</h1><p>O servidor segue sozinho até as ${horaCurta(p.srv.estado.agora + p.falha.provaHoras * 3600)}. Se a causa ainda estiver lá, ele cai de novo.</p><div class="noite-hora" role="timer"></div><div class="noite-folha"><svg viewBox="0 0 ${p.falha.provaHoras * 60} 60" preserveAspectRatio="none"></svg></div><p class="noite-nota">Cada risco é um minuto. Altura: disco, memória ou processador, o que estiver pior.</p></main>`
  const total = p.falha.provaHoras * 60
  const g = p.provar()
  const svg = $('svg', raiz)
  const ver = (v: Prova) => {
    $('.noite-hora', raiz).textContent = horaCurta(v.fim)
    svg.innerHTML = v.medidas.map((m, i) => { const h = Math.max(m.disco, m.memoria, Math.min(100, m.cpuUsuario + m.cpuKernel)) * 0.56; return `<rect class="${m.http !== 200 ? 'fora' : h > 47 ? 'alto' : ''}" x="${i}" width=".72" y="${60 - h}" height="${h}"/>` }).join('')
  }
  const passo = matchMedia('(prefers-reduced-motion: reduce)').matches ? total : 2
  return new Promise((pronto) => {
    const quadro = () => {
      let ult: Prova | undefined
      for (let i = 0; i < passo; i++) {
        const r = g.next()
        if (r.done) { setTimeout(() => pronto(r.value), r.value.prova ? 900 : 0); return }
        ult = r.value
      }
      if (ult) ver(ult)
      requestAnimationFrame(quadro)
    }
    quadro()
  })
}

const reprovou = (r: Resultado) => r.prova?.ensaio?.ok === false
const TITULO = (r: Resultado, p: Plantao) => (reprovou(r) ? p.falha.ensaio!.titulo : r.desfecho === 'resolvido' ? 'Resolvido de vez' : r.desfecho === 'voltou' ? `O telefone tocou de novo às ${horaCurta(r.prova!.voltou!.t)}` : 'Os dados se perderam')

function linhaDoTempo(p: Plantao): { t: number; texto: string; cmd: boolean }[] {
  const e = p.srv.estado
  const fim = p.resultado?.prova?.inicio ?? e.agora
  const fatos = e.eventos.filter((x) => x.t <= fim && (x.sobre === 'site' || x.tipo === 'dano' || x.sobre === 'disco' || (x.sobre.startsWith('conteiner:') && x.tipo === 'ruim')))
    .map((x) => ({ t: x.t, texto: maiuscula(x.texto), cmd: false }))
  const cmds = p.srv.comandos.filter((c) => c.efeitos.length || p.srv.consequencias(c.evento).length).map((c) => ({ t: c.t, texto: c.linha, cmd: true }))
  return [...fatos, { t: p.chegada, texto: 'Você assumiu o plantão', cmd: false }, { t: fim, texto: 'Chamado encerrado', cmd: false }, ...cmds].sort((a, b) => a.t - b.t)
}

export function relato(p: Plantao): string {
  const r = p.resultado!
  return [`# Plantão: ${p.falha.titulo}`, '', `${TITULO(r, p)}. Site fora por ${duracao(r.segundosFora + p.foraAntes)}, ${duracao(r.segundosFora)} com você no turno.`, '', '## Causa', p.falha.causa, '', '## Linha do tempo',
    ...linhaDoTempo(p).map((x) => `- ${hora(x.t)} ${x.cmd ? `\`${x.texto}\`` : x.texto}`), ...(r.ressalvas.length ? ['', '## Pendências', ...r.ressalvas.map((x) => `- ${x}`)] : [])].join('\n')
}

export function livro(raiz: HTMLElement, p: Plantao, ir: { denovo(): void; painel(): void }): void {
  const r = p.resultado!
  const bons = r.criterios.filter((c) => c.ok).length
  raiz.innerHTML = `<main class="livro"><header><p>Livro de plantão: ${esc(p.falha.titulo.toLowerCase())}</p><h1 class="${r.desfecho}">${esc(TITULO(r, p))}</h1>
<p class="livro-sub">${reprovou(r) ? esc(p.falha.ensaio!.texto) : r.desfecho === 'voltou' ? `O site ficou de pé por ${duracao(r.prova!.voltou!.t - r.prova!.inicio)} depois que você encerrou. O sintoma saiu, a causa ficou.` : r.desfecho === 'perda' ? esc(r.danos.find((d) => d.fatal)?.texto) : `O servidor passou ${p.falha.provaHoras} horas sozinho${p.falha.ensaio ? '' : ' sem cair'}.${p.falha.ensaio ? ` ${esc(p.falha.ensaio.passou)}` : ''}`}</p></header>
<div class="livro-corpo"><section class="livro-nota"><h2>${bons} de ${r.criterios.length}</h2><ul>${r.criterios.map((c) => `<li class="${c.ok ? 'sim' : 'nao'}"><i aria-label="${c.ok ? 'sim' : 'não'}">${c.ok ? '✓' : '✗'}</i>${esc(c.texto)}</li>`).join('')}</ul>
<p>Fora do ar com você no turno: <b>${duracao(r.segundosFora)}</b>. Comandos: <b>${r.comandos}</b>.</p>
${r.danos.length || r.ressalvas.length ? `<h3>O que ficou no caminho</h3><ul class="livro-pend">${[...r.danos.map((d) => d.texto), ...r.ressalvas].map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
<div class="livro-botoes"><button type="button" class="botao" data-ir="denovo">Jogar de novo</button><button type="button" class="botao claro" data-ir="painel">Escolher outro alarme</button><button type="button" class="botao claro" data-ir="copiar">Copiar o relato</button></div></section>
<section><h2>O que aconteceu</h2><p>${esc(p.falha.causa)}</p><div class="pd livro-pd">${corrente(p)}</div></section>
<section><h2>Linha do tempo</h2><ol class="livro-tempo">${linhaDoTempo(p).map((x) => `<li><time>${hora(x.t)}</time>${x.cmd ? `<code>${esc(x.texto)}</code>` : `<span>${esc(x.texto)}</span>`}</li>`).join('')}</ol></section></div>
<article class="roteiro"><p class="roteiro-nota">Roteiro para usar num servidor de verdade</p>${markdown(roteiroDe(p.falha.id))}</article></main>`
  raiz.onclick = async (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-ir]')
    if (b?.dataset.ir === 'denovo') ir.denovo()
    if (b?.dataset.ir === 'painel') ir.painel()
    if (b?.dataset.ir === 'copiar') { try { await navigator.clipboard.writeText(relato(p)); b.textContent = 'Copiado' } catch { b.textContent = 'O navegador não deixou copiar' } }
  }
  scrollTo(0, 0)
}
