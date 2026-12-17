import type { Passos, Servidor } from '../servidor.ts'
import type { Contexto } from '../shell/interprete.ts'
import type { Processo, Sinal } from '../tipos.ts'
import { dataLs, hora, horaCurta, humano, tabela } from '../util.ts'
import { MB } from '../tipos.ts'
import { type DefComando, juntarLinhas, ler } from './comum.ts'

/** O servidor vê tudo; dentro do contêiner só aparecem os dele, com outra numeração. */
function visiveis(c: Contexto): Processo[] {
  const s = c.sessao.conteiner
  return s ? c.srv.processosDe(s) : c.srv.estado.processos
}
const pidDe = (c: Contexto, p: Processo) => (c.sessao.conteiner ? p.pidInterno! : p.pid)
const tempo = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`
const quando = (c: Contexto, p: Processo) => (c.srv.estado.agora - p.inicio > 86400 ? dataLs(p.inicio).slice(0, 6).replace(' ', '') : horaCurta(p.inicio))

const COLUNAS: Record<string, [string, (c: Contexto, p: Processo) => string, boolean]> = {
  pid: ['PID', (c, p) => String(pidDe(c, p)), true],
  ppid: ['PPID', (_, p) => String(p.ppid), true],
  user: ['USER', (_, p) => p.usuario, false],
  '%cpu': ['%CPU', (_, p) => (p.cpuTem * 100).toFixed(1), true],
  '%mem': ['%MEM', (c, p) => ((100 * p.memMb) / c.srv.estado.maquina.memMb).toFixed(1), true],
  rss: ['RSS', (_, p) => String(Math.round(p.memMb * 1024)), true],
  stat: ['STAT', (_, p) => (p.estado === 'S' ? 'Ss' : p.estado), false],
  etime: ['ELAPSED', (c, p) => hora(c.srv.estado.agora - p.inicio).replace(/^00:/, ''), true],
  time: ['TIME', (_, p) => tempo(p.cpuSegundos), true],
  comm: ['COMMAND', (_, p) => p.nome, false],
  args: ['COMMAND', (_, p) => p.comando, false],
}
COLUNAS.pcpu = COLUNAS['%cpu']!; COLUNAS.pmem = COLUNAS['%mem']!; COLUNAS.cmd = ['CMD', COLUNAS.args![1], false]; COLUNAS.command = COLUNAS.args!; COLUNAS.s = ['S', (_, p) => p.estado, false]
COLUNAS.lstart = ['STARTED', quando, false]; COLUNAS.start = ['START', quando, false]

function ps(c: Contexto): number {
  const o = ler(c.args, ['-o', '-p', '-u', '-C', '--sort', '--pid'])
  const bsd = o.resto.join('')
  let l = [...visiveis(c)]
  const pids = o.valor('-p', '--pid')
  if (pids) l = l.filter((p) => pids.split(',').map(Number).includes(pidDe(c, p)))
  if (o.valor('-C')) l = l.filter((p) => p.nome === o.valor('-C'))
  if (!pids && !o.valor('-C') && !o.tem('-e', '-A') && !/[ax]/.test(bsd) && !c.sessao.conteiner) l = l.filter((p) => p.nome === 'bash')
  const ord = o.valor('--sort')
  if (ord) {
    const desc = ord.startsWith('-')
    const k = ord.replace(/^[-+]/, '')
    const v = (p: Processo) => (/cpu/.test(k) ? p.cpuTem : /mem|rss/.test(k) ? p.memMb : /etime|start/.test(k) ? -p.inicio : p.pid)
    l.sort((a, b) => (v(a) - v(b) || (/cpu/.test(k) ? a.cpuQuer - b.cpuQuer : 0)) * (desc ? -1 : 1))
  }
  const fmt = o.valor('-o')
  if (fmt) {
    const cols = fmt.split(',').map((x) => x.trim().replace(/[=:].*$/, ''))
    const ruim = cols.find((x) => !COLUNAS[x])
    if (ruim) { c.err(`error: unknown user-defined format specifier "${ruim}"\n`); return 1 }
    const semTitulo = fmt.includes('=')
    c.out(tabela([...(semTitulo ? [] : [cols.map((x) => COLUNAS[x]![0])]), ...l.map((p) => cols.map((x) => COLUNAS[x]![1](c, p)))], 1, cols.flatMap((x, i) => (COLUNAS[x]![2] ? [i] : []))))
    return 0
  }
  if (/u/.test(bsd)) {
    c.out(tabela([['USER', 'PID', '%CPU', '%MEM', 'RSS', 'STAT', 'START', 'TIME', 'COMMAND'],
      ...l.map((p) => ['user', 'pid', '%cpu', '%mem', 'rss', 'stat', 'start', 'time', 'args'].map((x) => COLUNAS[x]![1](c, p)))], 1, [1, 2, 3, 4, 7]))
  } else if (o.tem('-f')) c.out(tabela([['UID', 'PID', 'PPID', 'C', 'STIME', 'TIME', 'CMD'], ...l.map((p) => [p.usuario, String(pidDe(c, p)), String(p.ppid), String(Math.round(p.cpuTem * 100)), quando(c, p), tempo(p.cpuSegundos), p.comando])], 1, [1, 2, 3]))
  else c.out(tabela([['PID', 'TIME', 'CMD'], ...l.map((p) => [String(pidDe(c, p)), tempo(p.cpuSegundos), p.nome])], 1, [0]))
  return 0
}

export function quadroTop(srv: Servidor, l: Processo[], pid: (p: Processo) => number, linhas = 14): string {
  const e = srv.estado
  const n = e.maquina.nucleos
  const k = (100 * e.processos.reduce((s, p) => s + p.cpuTem * p.cpuKernel, 0)) / n
  const t = (100 * e.processos.reduce((s, p) => s + p.cpuTem, 0)) / n
  const v = (x: number) => x.toFixed(1).padStart(5)
  const m = e.maquina.memMb
  const u = srv.memUsada
  const rodando = e.processos.filter((p) => p.estado === 'R').length
  const topo = [...l].sort((a, b) => b.cpuTem - a.cpuTem || b.cpuQuer - a.cpuQuer || b.memMb - a.memMb).slice(0, linhas)
  return `top - ${hora(e.agora)} up 9 days,  load average: ${e.carga.map((x) => x.toFixed(2)).join(', ')}
Tasks: ${String(e.processos.length).padStart(3)} total, ${String(rodando).padStart(3)} running, ${String(e.processos.length - rodando).padStart(3)} sleeping,   0 stopped,   0 zombie
%Cpu(s):${v(t - k)} us,${v(k)} sy,  0.0 ni,${v(Math.max(0, 100 - t))} id,  0.0 wa
MiB Mem : ${m.toFixed(1)} total, ${((m - u) * 0.4).toFixed(1)} free, ${u.toFixed(1)} used, ${((m - u) * 0.6).toFixed(1)} buff/cache

${tabela([['PID', 'USER', 'S', '%CPU', '%MEM', 'TIME+', 'COMMAND'], ...topo.map((p) => [String(pid(p)), p.usuario, p.estado, (p.cpuTem * 100).toFixed(1), ((100 * p.memMb) / m).toFixed(1), tempo(p.cpuSegundos), p.nome])], 1, [0, 3, 4, 5])}`
}

function* top(c: Contexto): Passos {
  const o = ler(c.args, ['-n', '-d', '-p', '-o'])
  const q = () => quadroTop(c.srv, visiveis(c), (p) => pidDe(c, p))
  if (o.tem('-b') || !c.tty) { c.out(q()); return 0 }
  c.ocupar(0.03, 0.4, 5)
  for (;;) { c.quadro(q()); yield 1 }
}

const SINAIS: Record<string, Sinal> = { 1: 'HUP', 2: 'INT', 3: 'QUIT', 9: 'KILL', 10: 'USR1', 15: 'TERM', 18: 'CONT', 19: 'STOP' }
function sinal(s: string): Sinal | null {
  const n = s.toUpperCase().replace(/^SIG/, '')
  return SINAIS[n] ?? (Object.values(SINAIS).includes(n as Sinal) ? (n as Sinal) : null)
}

function kill(c: Contexto): number {
  const a = [...c.args]
  let s: Sinal = 'TERM'
  if (a[0] === '-l') { c.out(' 1) SIGHUP\t 2) SIGINT\t 3) SIGQUIT\t 9) SIGKILL\t15) SIGTERM\t18) SIGCONT\t19) SIGSTOP\n'); return 0 }
  if (a[0] === '-s') { a.shift(); s = sinal(a.shift() ?? '') ?? 'TERM' } else if (a[0]?.startsWith('-')) {
    const x = sinal(a[0].slice(1))
    if (!x) { c.err(`bash: kill: ${a[0].slice(1)}: invalid signal specification\n`); return 1 }
    s = x; a.shift()
  }
  if (!a.length) { c.err('kill: usage: kill [-s sigspec | -n signum | -sigspec] pid | jobspec ... or kill -l [sigspec]\n'); return 2 }
  let cod = 0
  for (const x of a) {
    if (!/^\d+$/.test(x)) { c.err(`bash: kill: ${x}: arguments must be process or job IDs\n`); cod = 1; continue }
    const p = visiveis(c).find((y) => pidDe(c, y) === Number(x))
    if (!p) { c.err(`bash: kill: (${x}) - No such process\n`); cod = 1; continue }
    c.srv.sinalizar(p, s)
  }
  return cod
}

function casar(c: Contexto): { l: Processo[]; o: ReturnType<typeof ler>; s: Sinal } | null {
  let s: Sinal = 'TERM'
  const args = c.args.filter((a) => { const x = /^-(\d+|[A-Z]{3,})$/.exec(a); const v = x && sinal(x[1]!); if (v) s = v; return !v })
  const o = ler(args, ['-u', '-P', '--signal'])
  if (o.valor('--signal')) s = sinal(o.valor('--signal')!) ?? s
  const p = o.resto[0]
  if (p === undefined) { c.err(`${c.nome}: no matching criteria specified\nTry \`${c.nome} --help' for more information.\n`); return null }
  let re: RegExp
  try { re = new RegExp(o.tem('-x') || c.nome === 'killall' ? `^(?:${p})$` : p, o.tem('-i') ? 'i' : '') } catch { c.err(`${c.nome}: regex error\n`); return null }
  return { o, s, l: visiveis(c).filter((x) => x.pid !== 1 && re.test(o.tem('-f') ? x.comando : x.nome) && (!o.valor('-u') || x.usuario === o.valor('-u'))) }
}

export const PROCESSOS: DefComando[] = [
  { nome: 'ps', grupo: 'maquina', resumo: 'lista os processos', opcoes: [{ v: 'aux', d: 'todos, de todo mundo' }, { v: '--sort=-%cpu', d: 'quem mais usa processador primeiro' }, { v: '--sort=-%mem', d: 'quem mais usa memória primeiro' }], faz: ps },
  { nome: 'top', grupo: 'maquina', resumo: 'processos ao vivo', faz: top },
  { nome: 'htop', grupo: 'outros', resumo: 'processos ao vivo', faz: top },
  { nome: 'kill', grupo: 'agir', mexe: true, resumo: 'encerra um processo pelo número', args: ['pid'], opcoes: [{ v: '-9', d: 'à força, sem chance de se arrumar' }], faz: kill },
  { nome: 'pkill', grupo: 'agir', mexe: true, resumo: 'encerra processos pelo nome', args: ['processo'], opcoes: [{ v: '-f', d: 'compara a linha de comando inteira' }, { v: '-9', d: 'à força' }], faz(c) {
    const r = casar(c)
    if (!r) return 2
    for (const p of r.l) c.srv.sinalizar(p, r.s)
    return r.l.length ? 0 : 1
  } },
  { nome: 'killall', grupo: 'outros', mexe: true, resumo: 'encerra processos pelo nome exato', args: ['processo'], faz(c) {
    const r = casar(c)
    if (!r) return 2
    if (!r.l.length) { c.err(`${r.o.resto[0]}: no process found\n`); return 1 }
    for (const p of r.l) c.srv.sinalizar(p, r.s)
    return 0
  } },
  { nome: 'pgrep', grupo: 'maquina', resumo: 'acha o número de um processo', args: ['processo'], opcoes: [{ v: '-a', d: 'mostra a linha de comando' }, { v: '-c', d: 'só conta' }], faz(c) {
    const r = casar(c)
    if (!r) return 2
    if (r.o.tem('-c')) c.out(`${r.l.length}\n`)
    else c.out(juntarLinhas(r.l.map((p) => `${pidDe(c, p)}${r.o.tem('-a') ? ` ${p.comando}` : r.o.tem('-l') ? ` ${p.nome}` : ''}`)))
    return r.l.length ? 0 : 1
  } },
  { nome: 'pstree', grupo: 'maquina', resumo: 'quem abriu quem', opcoes: [{ v: '-p', d: 'com os números' }], faz(c) {
    const l = c.srv.estado.processos
    const o = ler(c.args)
    const anda = (p: Processo, pre: string, ult: boolean, raiz: boolean) => {
      c.out(`${raiz ? '' : `${pre}${ult ? '└─' : '├─'}`}${p.nome}${o.tem('-p') ? `(${p.pid})` : ''}\n`)
      const f = l.filter((x) => x.ppid === p.pid)
      f.forEach((x, i) => anda(x, raiz ? '' : `${pre}${ult ? '  ' : '│ '}`, i === f.length - 1, false))
    }
    anda(l.find((p) => p.pid === 1)!, '', true, true)
    return 0
  } },
  { nome: 'free', grupo: 'maquina', resumo: 'quanta memória sobra', opcoes: [{ v: '-h', d: 'tamanhos fáceis de ler' }], faz(c) {
    const o = ler(c.args)
    const m = c.srv.estado.maquina.memMb
    const u = c.srv.memUsada
    const f = (x: number) => (o.tem('-h') ? `${humano(x * MB)}i`.replace('0i', '0B') : String(Math.round(o.tem('-m') ? x : x * 1024)))
    c.out(tabela([['', 'total', 'used', 'free', 'shared', 'buff/cache', 'available'], ['Mem:', f(m), f(u), f((m - u) * 0.4), f(12), f((m - u) * 0.6), f(m - u)], ['Swap:', f(0), f(0), f(0)]], 2, [1, 2, 3, 4, 5, 6]))
    return 0
  } },
  { nome: 'uptime', grupo: 'maquina', resumo: 'há quanto tempo está ligado e a carga', faz(c) {
    const e = c.srv.estado
    c.out(` ${hora(e.agora)} up 9 days,  1 user,  load average: ${e.carga.map((x) => x.toFixed(2)).join(', ')}\n`)
    return 0
  } },
  { nome: 'nproc', grupo: 'maquina', resumo: 'quantos núcleos existem', faz(c) { c.out(`${c.srv.estado.maquina.nucleos}\n`); return 0 } },
  { nome: 'lsof', grupo: 'registros', resumo: 'arquivos abertos', opcoes: [{ v: '+L1', d: 'só os apagados que ainda ocupam disco' }], faz(c) {
    const e = c.srv.estado
    const pid = String(e.processos.find((p) => p.nome === 'dockerd')?.pid ?? 0)
    const l = [['COMMAND', 'PID', 'USER', 'FD', 'TYPE', 'DEVICE', 'SIZE/OFF', 'NLINK', 'NODE', 'NAME']]
    e.orfaos.forEach((o, i) => l.push(['dockerd', pid, 'root', `${41 + i}w`, 'REG', '8,1', String(o.tamanho), '0', String(o.inode), `${o.caminho} (deleted)`]))
    if (!c.args.includes('+L1')) for (const k of e.conteineres) { const n = c.srv.no(`/var/lib/docker/containers/${k.id}/${k.id}-json.log`); if (n?.tipo === 'arq' && k.estado === 'running') l.push(['dockerd', pid, 'root', '33w', 'REG', '8,1', String(n.tamanho), '1', String(n.inode), `/var/lib/docker/containers/${k.id}/${k.id}-json.log`]) }
    if (l.length > 1) c.out(tabela(l, 1, [1, 6, 7, 8]))
    return l.length > 1 ? 0 : 1
  } },
]
