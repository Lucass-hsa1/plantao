/**
 * O motor sem o jogo: uma fase jogada num terminal de verdade.
 *   npm run terminal -- disco-cheio
 */
import { createInterface } from 'node:readline'
import { FALHAS } from '../../fases/src/index.ts'
import { duracao, Plantao, type Saida, type Tarefa } from '../src/index.ts'

const falha = FALHAS.find((f) => f.id === (process.argv[2] ?? 'disco-cheio'))
if (!falha) { console.error(`Fases: ${FALHAS.map((f) => f.id).join(', ')}`); process.exit(1) }

const p = new Plantao(falha)
let tarefa: Tarefa | null = null
const tela: Saida = {
  texto: (s) => process.stdout.write(s),
  quadro: (s) => process.stdout.write(s === '\f' ? '\x1b[2J\x1b[H' : `\x1b[2J\x1b[H${s}`),
}
const rl = createInterface({
  input: process.stdin, output: process.stdout,
  completer: (l: string) => { const r = p.srv.completar(l); return [r.itens.map((i) => i.texto + (i.aberto ? '' : ' ')), l.slice(r.inicio)] },
})
const pronto = () => { rl.setPrompt(p.srv.prompt()); rl.prompt() }

for (const m of falha.chamado) console.log(`[${m.de}] ${m.texto}`)
console.log('\nServidor simulado: nada aqui toca a sua máquina. `ajuda`, `dica`, `encerrar`.\n')
pronto()
const relogio = setInterval(() => p.avancar(1), 1000)
rl.on('SIGINT', () => { if (tarefa && !tarefa.fim) p.srv.cancelar(tarefa); console.log('^C'); pronto() })
rl.on('close', () => { clearInterval(relogio); process.exit(0) })
rl.on('line', (l) => {
  if (tarefa?.pergunta && !tarefa.fim) { p.srv.responder(tarefa, l); return }
  if (l.trim() === 'dica') { p.pedirDica(); for (const d of p.dica()?.passos ?? []) console.log(`- ${d.texto}${d.comando ? `\n    ${d.comando}` : ''}`); pronto(); return }
  if (l.trim() === 'encerrar') {
    if (!p.podeEncerrar()) { console.log(p.objetivos().map((o) => `${o.ok ? '[x]' : '[ ]'} ${o.texto}`).join('\n')); pronto(); return }
    const r = p.encerrar()
    console.log(`\n${{ resolvido: 'Resolvido de vez.', voltou: r.prova?.ensaio?.ok === false ? `${falha.ensaio!.titulo}.` : `O site caiu de novo depois de ${duracao((r.prova?.voltou?.t ?? 0) - (r.prova?.inicio ?? 0))}.`, perda: 'Houve perda de dados.' }[r.desfecho]}`)
    console.log(r.criterios.map((c) => `${c.ok ? '[x]' : '[ ]'} ${c.texto}`).join('\n'), `\n\n${falha.causa}`)
    rl.close(); return
  }
  tarefa = p.srv.iniciar(l, tela)
  p.conferirDanos()
  if (tarefa.fim) pronto(); else { const a = tarefa.aoFim; tarefa.aoFim = () => { a?.(); pronto() } }
})
