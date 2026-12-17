import { hora, horaCurta, type Medida, type Plantao } from 'plantao-motor'

/**
 * Registrador de papel: quatro canais, um embaixo do outro, com o mesmo tempo.
 * Cada canal tem a própria escala; nada divide eixo com nada.
 */
interface Canal { id: string; nome: string; max: number; valor(m: Medida): number; texto(m: Medida): string; limite?: number; nota?: string; extra?(m: Medida): number }
const CANAIS: Canal[] = [
  { id: 'resposta', nome: 'Tempo de resposta', max: 6000, valor: (m) => m.latencia, texto: (m) => (m.http !== 200 ? `erro ${m.http || 'de conexão'}` : m.latencia >= 1000 ? `${(m.latencia / 1000).toFixed(1).replace('.', ',')} s` : `${Math.round(m.latencia)} ms`), limite: 5000, nota: '5 s' },
  { id: 'cpu', nome: 'Processador', max: 100, valor: (m) => m.cpuUsuario + m.cpuKernel, texto: (m) => `${Math.round(m.cpuUsuario + m.cpuKernel)}%`, extra: (m) => m.cpuKernel },
  { id: 'disco', nome: 'Disco', max: 100, valor: (m) => m.disco, texto: (m) => `${Math.min(100, Math.ceil(m.disco))}%`, limite: 85, nota: '85%' },
  { id: 'memoria', nome: 'Memória', max: 100, valor: (m) => m.memoria, texto: (m) => `${Math.round(m.memoria)}%` },
]
const L = 600
const A = 92
const JANELA = 20 * 60

export function registrador(p: Plantao, ponto: number | null): string {
  const todas = p.srv.estado.medidas
  const agora = todas.at(-1)?.t ?? 0
  const ini = agora - JANELA
  const ms = todas.filter((m) => m.t >= ini)
  const x = (t: number) => ((t - ini) / JANELA) * L
  const alvo = ponto === null ? ms.at(-1) : ms.reduce<Medida | undefined>((a, m) => (!a || Math.abs(x(m.t) - ponto * L) < Math.abs(x(a.t) - ponto * L) ? m : a), undefined)
  const marcas: number[] = []
  for (let t = Math.ceil(ini / 300) * 300; t <= agora; t += 300) marcas.push(t)
  return CANAIS.map((c) => {
    const y = (v: number) => A - 4 - (Math.min(v, c.max) / c.max) * (A - 12)
    const linha = (f: (m: Medida) => number) => ms.map((m, i) => `${i ? 'L' : 'M'}${x(m.t).toFixed(1)} ${y(f(m)).toFixed(1)}`).join('')
    // Faixas vermelhas: períodos em que o site esteve fora.
    const fora: [number, number][] = []
    if (c.id === 'resposta') for (const m of ms) if (m.http !== 200) { const u = fora.at(-1); if (u && m.t - u[1] <= 5) u[1] = m.t; else fora.push([m.t, m.t]) }
    const chegou = x(p.chegada)
    return `<figure class="canal" data-canal="${c.id}"><figcaption><span>${c.nome}</span><b class="${c.id === 'resposta' && alvo?.http !== 200 ? 'mal' : ''}">${alvo ? c.texto(alvo) : ''}</b></figcaption>
<div class="papel"><svg viewBox="0 0 ${L} ${A}" preserveAspectRatio="none" role="img" aria-label="${c.nome}: ${alvo ? c.texto(alvo) : ''}">
${marcas.map((t) => `<line class="grade" x1="${x(t)}" x2="${x(t)}" y1="0" y2="${A}"/>`).join('')}
${[0.25, 0.5, 0.75].map((f) => `<line class="grade fina" x1="0" x2="${L}" y1="${y(c.max * f)}" y2="${y(c.max * f)}"/>`).join('')}
${fora.map(([a, b]) => `<rect class="fora" x="${x(a)}" width="${Math.max(2, x(b) - x(a))}" y="0" height="${A}"/>`).join('')}
${c.limite ? `<line class="limite" x1="0" x2="${L}" y1="${y(c.limite)}" y2="${y(c.limite)}"/>` : '<line class="limite" x1="0" x2="0" y1="0" y2="0"/>'}
${c.extra ? `<path class="area" d="${linha(c.extra)}L${L} ${A}L${ms[0] ? x(ms[0].t) : 0} ${A}Z"/>` : '<path class="area" d=""/>'}
<path class="pena" d="${linha(c.valor)}"/>
<line class="chegada" x1="${chegou}" x2="${chegou}" y1="0" y2="${A}"/>
${ponto !== null && alvo ? `<line class="mira" x1="${x(alvo.t)}" x2="${x(alvo.t)}" y1="0" y2="${A}"/>` : ''}
</svg>${c.nota ? `<i class="nota" style="top:${(y(c.limite!) / A) * 100}%">${c.nota}</i>` : ''}</div>${c.extra && alvo ? `<small>parte do kernel: ${Math.round(c.extra(alvo))}%</small>` : ''}</figure>`
  }).join('') + `<div class="tempo" aria-hidden="true">${marcas.map((t) => `<span style="left:${(x(t) / L) * 100}%">${horaCurta(t)}</span>`).join('')}${ponto !== null && alvo ? `<b style="left:${(x(alvo.t) / L) * 100}%">${hora(alvo.t)}</b>` : ''}</div>`
}
