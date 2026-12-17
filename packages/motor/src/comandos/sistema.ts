import { LIMITE_PROXY_MS, type Passos } from '../servidor.ts'
import { posicionais, rodarLinha, type Contexto } from '../shell/interprete.ts'
import { MB } from '../tipos.ts'
import { dataCompleta, dataIso, dataSyslog, dataTls, hora, humano, lerTamanho, tabela } from '../util.ts'
import { type DefComando, type Grupo, juntarLinhas, ler } from './comum.ts'
import { acharComando, TODOS } from './registro.ts'

function* curl(c: Contexto): Passos {
  const o = ler(c.args, ['-o', '-w', '-m', '--max-time', '-H', '-X', '-d', '-u', '--connect-timeout', '--resolve', '-A'])
  const url = o.resto[0]
  if (!url) { c.err("curl: try 'curl --help' or 'curl --manual' for more information\n"); return 2 }
  // Serviço de avisos: o que se manda para lá chega no telefone de quem está de plantão.
  if (/^https?:\/\/avisos\.example(\/|$)/.test(url)) {
    const t = o.valor('-d')
    yield 1
    if (t) c.srv.estado.avisos.push({ t: c.srv.estado.agora, texto: t })
    c.out(t ? 'ok\n' : 'mande o texto com -d\n')
    return 0
  }
  const m = /^(?:(https?):\/\/)?([^/:]+)(?::(\d+))?(\/.*)?$/.exec(url)
  const s = c.srv.estado.site
  const host = m?.[2] ?? ''
  const porta = Number(m?.[3] ?? (m?.[1] === 'https' ? 443 : 80))
  const alvo = host === c.srv.def.dominio ? c.srv.conteiner(c.srv.def.rota[0]!) : ['localhost', '127.0.0.1'].includes(host)
    ? (c.sessao.conteiner ? c.srv.estado.conteineres.find((k) => k.id === c.sessao.conteiner) : c.srv.estado.conteineres.find((k) => k.def.portas?.some((p) => p.includes(`:${porta}->`))))
    : c.sessao.conteiner ? c.srv.conteiner(host) : undefined
  const casa = ['localhost', '127.0.0.1', c.srv.def.dominio].includes(host)
  const fecha = (http: number, seg: number) => { if (o.valor('-w')) c.out(o.valor('-w')!.replace(/\\n/g, '\n').replace(/%\{http_code\}/g, String(http).padStart(3, '0')).replace(/%\{time_total\}/g, seg.toFixed(3))) }
  if (!alvo && !casa) { c.err(`curl: (6) Could not resolve host: ${host}\n`); return 6 }
  if (!alvo || alvo.estado !== 'running' || !alvo.pronto) { if (!o.tem('-s') || o.tem('-S')) c.err(`curl: (7) Failed to connect to ${host} port ${porta} after 0 ms: Couldn't connect to server\n`); fecha(0, 0); return 7 }
  const entrada = alvo.def.nome === c.srv.def.rota[0]
  if (m?.[1] === 'https' && alvo.tls) {
    if (o.tem('-v')) c.err(`* Server certificate:\n*  subject: CN=${alvo.tls.dominio}\n*  start date: ${dataTls(alvo.tls.de)}\n*  expire date: ${dataTls(alvo.tls.ate)}\n`)
    if (c.srv.estado.agora >= alvo.tls.ate && !o.tem('-k', '--insecure')) {
      if (!o.tem('-s') || o.tem('-S')) c.err('curl: (60) SSL certificate problem: certificate has expired\nMore details here: https://curl.se/docs/sslcerts.html\n')
      fecha(0, 0)
      return 60
    }
  }
  const http = entrada ? s.http || 200 : alvo.errando ? 500 : 200
  const seg = Math.min(entrada ? LIMITE_PROXY_MS : 30_000, s.latencia) / 1000
  const max = Number(o.valor('-m', '--max-time') ?? Infinity)
  if (seg >= 1) yield Math.min(max, Math.round(seg))
  if (seg > max) { c.err(`curl: (28) Operation timed out after ${max * 1000} milliseconds with 0 bytes received\n`); fecha(0, max); return 28 }
  const nome = { 200: 'OK', 500: 'Internal Server Error', 502: 'Bad Gateway', 504: 'Gateway Time-out' }[http] ?? ''
  const corpo = http === 200 ? '<!doctype html><title>Loja</title><h1>Bem-vindo</h1>\n' : http === 500 ? '{"erro":"falha interna"}\n' : `<html>\n<head><title>${http} ${nome}</title></head>\n<body><center><h1>${http} ${nome}</h1></center><hr><center>nginx</center></body>\n</html>\n`
  if (o.tem('-I', '-i', '--head')) c.out(`HTTP/1.1 ${http} ${nome}\nServer: nginx\nDate: ${new Date(c.srv.estado.agora * 1000).toUTCString()}\nContent-Type: text/html\n\n`)
  if (!o.tem('-I', '--head') && !o.tem('-o')) c.out(corpo)
  fecha(http, seg)
  return o.tem('-f') && http >= 400 ? 22 : 0
}

function* systemctl(c: Contexto): Passos {
  const o = ler(c.args, ['-n', '-t', '--type'])
  const [acao, ...nomes] = o.resto
  const e = c.srv.estado
  if (!acao || acao === 'list-units' || acao === 'list-timers') {
    const l = o.tem('--failed') ? [] : e.servicos.filter((s) => s.ativo)
    c.out(`${tabela([['UNIT', 'LOAD', 'ACTIVE', 'SUB', 'DESCRIPTION'], ...l.map((s) => [`${s.nome}.service`, 'loaded', 'active', 'running', s.descricao])], 2)}\n${l.length} loaded units listed.\n`)
    return 0
  }
  if (acao === 'daemon-reload') return 0
  let cod = 0
  for (const n of nomes) {
    const s = c.srv.servico(n)
    if (!s) { c.err(`${acao === 'status' ? `Unit ${n}.service could not be found.` : `Failed to ${acao} ${n}.service: Unit ${n}.service not found.`}\n`); cod = acao === 'status' ? 4 : 5; continue }
    const pid = e.processos.find((p) => !p.conteiner && p.nome === s.processo?.nome)?.pid
    if (acao === 'is-active') { c.out(`${s.ativo ? 'active' : 'inactive'}\n`); cod = s.ativo ? 0 : 3 } else if (acao === 'status') {
      c.out(`${s.ativo ? '●' : '○'} ${s.nome}.service - ${s.descricao}\n     Loaded: loaded (/usr/lib/systemd/system/${s.nome}.service; enabled; preset: enabled)\n     Active: ${s.ativo ? 'active (running)' : 'inactive (dead)'}\n${pid ? `   Main PID: ${pid} (${s.processo?.nome})\n` : ''}\n`)
      const unidade = { docker: 'dockerd', cron: 'CRON' }[s.nome] ?? s.nome
      c.out(juntarLinhas(e.diario.filter((d) => d.unidade === unidade).slice(-5).map((d) => `${dataSyslog(d.t)} ${e.maquina.nome} ${d.unidade}: ${d.texto}`)))
      cod = s.ativo ? 0 : 3
    } else if (['start', 'stop', 'restart', 'reload'].includes(acao)) {
      if (acao === 'reload') continue
      if (acao !== 'start' && s.ativo) {
        if (s.nome === 'docker') { yield 2; for (const k of e.conteineres) if (k.estado === 'running' || k.estado === 'restarting') { c.srv.parar(k, 0); k.paradoNaMao = false } }
        c.srv.desligarServico(s)
        if (acao === 'stop') c.srv.evento('neutro', `servico:${s.nome}`, `o serviço ${s.nome} foi parado`, [c.srv.causa])
      }
      if (acao !== 'stop' && !s.ativo) {
        yield 1
        c.srv.ligarServico(s)
        c.srv.evento('neutro', `servico:${s.nome}`, `o serviço ${s.nome} foi ligado`, [c.srv.causa])
        if (s.nome === 'docker') religar(c)
      }
    } else if (acao === 'disable' || acao === 'enable' || acao === 'mask') { c.err(`plantão: \`systemctl ${acao}\` só vale depois de reiniciar; use stop/start\n`); cod = 1 } else { c.err(`Unknown command verb ${acao}.\n`); cod = 1 }
  }
  return cod
}
/** Quando o Docker volta, só religa quem tem política que sobrevive ao serviço. */
function religar(c: Contexto): void {
  for (const k of c.srv.estado.conteineres) if (!k.paradoNaMao && ['always', 'unless-stopped'].includes(k.def.politica.nome) && k.estado === 'exited') c.srv.ligar(k)
}

function* journalctl(c: Contexto): Passos {
  const o = ler(c.args, ['-u', '--unit', '-n', '--lines', '-p', '--since', '--until', '--vacuum-size', '--vacuum-time', '-g'])
  const e = c.srv.estado
  const arq = c.srv.no('/var/log/journal/sistema.journal')
  const tam = arq?.tipo === 'arq' ? arq.tamanho : 0
  if (o.tem('--disk-usage')) { c.out(`Archived and active journals take up ${humano(tam)} in the file system.\n`); return 0 }
  if (o.tem('--vacuum-size', '--vacuum-time')) {
    const alvo = lerTamanho(o.valor('--vacuum-size') ?? '') ?? 64 * MB
    const solta = Math.max(0, tam - alvo)
    if (arq?.tipo === 'arq') arq.tamanho -= solta
    c.srv.medirDisco()
    c.err(`Vacuuming done, freed ${humano(solta)} of archived journals from /var/log/journal.\n`)
    return 0
  }
  const un = o.valor('-u', '--unit')?.replace(/\.service$/, '')
  const nome = un ? ({ docker: 'dockerd', cron: 'CRON' }[un] ?? un) : undefined
  const todas = () => [
    ...(o.tem('-k', '--dmesg') || !nome ? e.kernel.map((k) => ({ t: k.t, unidade: 'kernel', texto: k.texto })) : []),
    ...(o.tem('-k', '--dmesg') ? [] : e.diario.filter((d) => !nome || d.unidade === nome)),
  ].sort((a, b) => a.t - b.t)
  const lin = (d: { t: number; unidade: string; texto: string }) => `${dataSyslog(d.t)} ${e.maquina.nome} ${d.unidade}${d.unidade === 'kernel' ? '' : '[0]'}: ${d.texto}\n`
  const l = todas()
  const n = Number(o.valor('-n', '--lines') ?? (o.tem('-f') ? 10 : o.tem('-e') ? 50 : 200))
  c.out(l.length ? l.slice(-n).map(lin).join('') : '-- No entries --\n')
  if (o.tem('-f') && c.tty) {
    c.ocupar(0.01, 0.3)
    let q = l.length
    for (;;) { yield 1; const m = todas(); for (const d of m.slice(q)) c.out(lin(d)); q = m.length }
  }
  return 0
}

function* timeout(c: Contexto): Passos {
  const o = ler(c.args, ['-s', '-k'], { param: true })
  const [t, ...cmd] = o.resto
  const m = /^(\d+(?:\.\d+)?)([smh]?)$/.exec(t ?? '')
  if (!m || !cmd.length) { c.err("Try 'timeout --help' for more information.\n"); return 125 }
  let resta = Number(m[1]) * { '': 1, s: 1, m: 60, h: 3600 }[m[2] as '']!
  const g = c.rodar(cmd)
  for (let r = g.next(); ; r = g.next()) {
    if (r.done) return r.value
    if (r.value > resta) { yield resta; g.return(124); return 124 }
    resta -= r.value
    yield r.value
    if (resta <= 0) { g.return(124); return 124 }
  }
}

function* watch(c: Contexto): Passos {
  const o = ler(c.args, ['-n'], { param: true })
  if (!o.resto.length) { c.err('Usage: watch [options] command\n'); return 1 }
  const n = Math.max(1, Math.round(Number(o.valor('-n') ?? 2)))
  const linha = o.resto.join(' ')
  c.ocupar(0.02, 0.3)
  for (;;) {
    let buf = ''
    yield* rodarLinha(c.srv, linha, c.sessao, { texto: (s) => { buf += s }, quadro: (s) => { buf = s } }, false)
    c.quadro(`Every ${n}.0s: ${linha}    ${dataCompleta(c.srv.estado.agora)}\n\n${buf}`)
    yield n
  }
}

function teste(c: Contexto): number {
  const a = c.args.filter((x) => x !== ']')
  const n = () => c.srv.no(c.srv.resolver(c.sessao, a[1] ?? ''), c.sessao)
  if (a[0] === '!') return teste({ ...c, args: a.slice(1) }) ? 0 : 1
  const r: Record<string, () => boolean> = { '-f': () => n()?.tipo === 'arq', '-d': () => n()?.tipo === 'dir', '-e': () => !!n(), '-x': () => { const x = n(); return x?.tipo === 'dir' || !!x?.executavel }, '-s': () => { const x = n(); return x?.tipo === 'arq' && x.tamanho > 0 }, '-n': () => !!a[1], '-z': () => !a[1] }
  if (r[a[0]!]) return r[a[0]!]!() ? 0 : 1
  const [x, op, y] = a
  const cmp: Record<string, boolean> = { '=': x === y, '==': x === y, '!=': x !== y, '-eq': Number(x) === Number(y), '-ne': Number(x) !== Number(y), '-gt': Number(x) > Number(y), '-ge': Number(x) >= Number(y), '-lt': Number(x) < Number(y), '-le': Number(x) <= Number(y) }
  return op ? (cmp[op] ? 0 : 1) : x ? 0 : 1
}

const GRUPOS: [Grupo, string][] = [['maquina', 'A máquina'], ['conteineres', 'Os contêineres'], ['registros', 'Os registros'], ['arquivos', 'Os arquivos'], ['agir', 'Agir']]

function* reboot(c: Contexto): Passos {
  const e = c.srv.estado
  c.out('Broadcast message from root@' + e.maquina.nome + ':\n\nThe system will reboot now!\n')
  c.srv.evento('neutro', 'maquina', 'o servidor foi reiniciado', [c.srv.causa])
  for (const k of e.conteineres) if (k.estado === 'running' || k.estado === 'restarting') { c.srv.parar(k, 0); k.paradoNaMao = false }
  for (const p of [...e.processos]) if (p.pid > 1 && !e.servicos.some((s) => s.processo?.nome === p.nome) && !['sshd', 'bash'].includes(p.nome)) c.srv.sumir(p.pid)
  e.orfaos = []
  yield 45
  religar(c)
  c.out('\nplantão: o servidor voltou depois de 45 segundos. Reiniciar não explica nada: o que causou a queda continua no disco.\n')
  return 0
}

export const SISTEMA: DefComando[] = [
  { nome: 'curl', grupo: 'maquina', resumo: 'pede uma página, como um navegador', args: ['endereco'], opcoes: [{ v: '-I', d: 'só o cabeçalho, com o código' }, { v: '-k', d: 'aceita certificado inválido' }], faz: curl },
  { nome: 'systemctl', grupo: 'agir', resumo: 'serviços do sistema', faz: systemctl, sub: { status: { resumo: 'como está', args: ['servico'] }, restart: { resumo: 'religa', args: ['servico'], mexe: true }, start: { resumo: 'liga', args: ['servico'], mexe: true }, stop: { resumo: 'desliga', args: ['servico'], mexe: true } } },
  { nome: 'journalctl', grupo: 'registros', resumo: 'o diário do sistema', opcoes: [{ v: '-u', d: 'só de um serviço', arg: 'servico' }, { v: '-n 20', d: 'as últimas 20 linhas' }, { v: '--disk-usage', d: 'quanto o diário ocupa' }, { v: '--vacuum-size=100M', d: 'encolhe o diário para 100 MB' }], faz: journalctl },
  { nome: 'dmesg', grupo: 'registros', resumo: 'mensagens do kernel', opcoes: [{ v: '-T', d: 'com data e hora' }], faz(c) { const e = c.srv.estado; c.out(juntarLinhas(e.kernel.map((k) => `[${c.args.some((a) => a.includes('T')) ? dataCompleta(k.t) : (k.t - e.inicio + 777600).toFixed(6)}] ${k.texto}`))); return 0 } },
  { nome: 'ss', grupo: 'maquina', resumo: 'portas abertas', opcoes: [{ v: '-ltnp', d: 'quem está escutando' }], faz(c) {
    const e = c.srv.estado
    const l = [['State', 'Recv-Q', 'Send-Q', 'Local Address:Port', 'Peer Address:Port', 'Process']]
    const sshd = e.processos.find((p) => p.nome === 'sshd')
    l.push(['LISTEN', '0', '128', '0.0.0.0:22', '0.0.0.0:*', `users:(("sshd",pid=${sshd?.pid},fd=3))`])
    for (const k of e.conteineres) if (k.estado === 'running') for (const p of k.def.portas ?? []) { const m = /^(.+:\d+)->/.exec(p); if (m) l.push(['LISTEN', '0', '4096', m[1]!, '0.0.0.0:*', 'users:(("docker-proxy",pid=1207,fd=4))']) }
    c.out(tabela(l, 2))
    return 0
  } },
  { nome: 'crontab', grupo: 'registros', resumo: 'tarefas com hora marcada', opcoes: [{ v: '-l', d: 'lista' }], faz(c) { if (c.args.includes('-l')) { c.err('no crontab for root\n'); c.err('plantão: as tarefas deste servidor ficam em /etc/cron.d\n'); return 1 } c.err('plantão: sem editor neste simulador. Os arquivos ficam em /etc/cron.d: dá para usar sed -i, mv, rm ou echo >\n'); return 1 } },
  { nome: 'sleep', grupo: 'outros', resumo: 'espera', *faz(c) { const m = /^(\d+(?:\.\d+)?)([smh]?)$/.exec(c.args[0] ?? ''); if (!m) { c.err('sleep: missing operand\n'); return 1 } const n = Math.ceil(Number(m[1]) * { '': 1, s: 1, m: 60, h: 3600 }[m[2] as '']!); if (n) { c.ocupar(0, 0, 1); yield n } return 0 } },
  { nome: 'timeout', grupo: 'outros', resumo: 'encerra o comando depois de um tempo', args: ['comando'], faz: timeout },
  { nome: 'watch', grupo: 'maquina', resumo: 'repete um comando ao vivo', args: ['comando'], faz: watch },
  { nome: 'date', grupo: 'outros', resumo: 'que horas são', faz(c) { const f = c.args.find((a) => a.startsWith('+')); const t = c.srv.estado.agora; const iso = dataIso(t); c.out(`${f ? f.slice(1).replace('%F', iso.slice(0, 10)).replace('%T', hora(t)).replace('%Y', iso.slice(0, 4)).replace('%m', iso.slice(5, 7)).replace('%d', iso.slice(8, 10)).replace('%H', iso.slice(11, 13)).replace('%M', iso.slice(14, 16)).replace('%s', String(t)) : dataCompleta(t)}\n`); return 0 } },
  { nome: 'echo', grupo: 'outros', resumo: 'escreve um texto', faz(c) { const n = c.args[0] === '-n'; const e = c.args[0] === '-e'; const t = (n || e ? c.args.slice(1) : c.args).join(' '); c.out(`${e ? t.replace(/\\n/g, '\n') : t}${n ? '' : '\n'}`); return 0 } },
  { nome: 'sudo', grupo: 'outros', resumo: 'como administrador', args: ['comando'], *faz(c) { return c.args.length ? yield* c.rodar(c.args) : 1 } },
  { nome: 'sh', grupo: 'agir', resumo: 'roda um script', args: ['caminho'], mexe: true, *faz(c) {
    const o = ler(c.args, ['-c'])
    if (o.valor('-c') !== undefined) return yield* rodarLinha(c.srv, o.valor('-c')!, c.sessao, { texto: (s, e) => (e ? c.err : c.out)(s), quadro: c.quadro }, c.tty)
    if (!o.resto[0]) return 0
    const n = c.srv.no(c.srv.resolver(c.sessao, o.resto[0]), c.sessao)
    if (n?.tipo !== 'arq') { c.err(`sh: 0: cannot open ${o.resto[0]}: No such file\n`); return 2 }
    return yield* rodarLinha(c.srv, c.srv.lerArquivo(n), { ...c.sessao, env: { ...c.sessao.env, ...posicionais(o.resto[0], c.args.slice(c.args.indexOf(o.resto[0]) + 1)) } }, { texto: (s, e) => (e ? c.err : c.out)(s), quadro: c.quadro }, c.tty)
  } },
  { nome: 'exit', grupo: 'outros', resumo: 'sai do contêiner', faz(c) { if (c.srv.terminal.length > 1 && c.srv.terminal.at(-1) === c.sessao) c.srv.terminal.pop(); else if (!c.sessao.conteiner) c.err('plantão: daqui não dá para sair antes de encerrar o chamado\n'); return 0 } },
  { nome: 'whoami', grupo: 'outros', resumo: 'quem sou eu', faz(c) { c.out(`${c.sessao.usuario}\n`); return 0 } },
  { nome: 'id', grupo: 'outros', resumo: 'quem sou eu', faz(c) { c.out('uid=0(root) gid=0(root) groups=0(root)\n'); return 0 } },
  { nome: 'hostname', grupo: 'outros', resumo: 'nome da máquina', faz(c) { c.out(`${c.sessao.conteiner?.slice(0, 12) ?? c.srv.estado.maquina.nome}\n`); return 0 } },
  { nome: 'uname', grupo: 'outros', resumo: 'versão do kernel', faz(c) { const k = c.srv.estado.maquina; c.out(c.args.length ? `Linux ${k.nome} ${k.kernel} #45-Ubuntu SMP x86_64 GNU/Linux\n` : 'Linux\n'); return 0 } },
  { nome: 'env', grupo: 'outros', resumo: 'variáveis de ambiente', faz(c) { c.out(juntarLinhas(Object.entries(c.sessao.env).filter(([k]) => /^[A-Za-z_]/.test(k)).map(([k, v]) => `${k}=${v}`))); return 0 } },
  { nome: 'export', grupo: 'outros', resumo: 'define variável', faz(c) { for (const a of c.args) { const i = a.indexOf('='); if (i > 0) c.sessao.env[a.slice(0, i)] = a.slice(i + 1) } return 0 } },
  { nome: 'history', grupo: 'outros', resumo: 'o que já digitei', faz(c) { c.out(juntarLinhas(c.srv.historico.map((l, i) => `${String(i + 1).padStart(5)}  ${l}`))); return 0 } },
  { nome: 'clear', grupo: 'outros', resumo: 'limpa a tela', faz(c) { c.quadro('\f'); return 0 } },
  { nome: 'true', grupo: 'outros', resumo: 'sempre dá certo', faz: () => 0 },
  { nome: ':', grupo: 'outros', resumo: 'não faz nada', faz: () => 0 },
  { nome: 'false', grupo: 'outros', resumo: 'sempre falha', faz: () => 1 },
  { nome: 'test', grupo: 'outros', resumo: 'confere uma condição', faz: teste },
  { nome: '[', grupo: 'outros', resumo: 'confere uma condição', faz: teste },
  { nome: 'which', grupo: 'outros', resumo: 'onde está um comando', faz(c) { let r = 0; for (const a of c.args) if (acharComando(a)) c.out(`/usr/bin/${a}\n`); else r = 1; return r } },
  { nome: 'ping', grupo: 'outros', resumo: 'testa a rede', args: ['endereco'], *faz(c) { const h = ler(c.args, ['-c']).resto[0] ?? 'localhost'; c.out(`PING ${h} 56(84) bytes of data.\n`); for (let i = 1; i <= 3; i++) { yield 1; c.out(`64 bytes from ${h}: icmp_seq=${i} ttl=64 time=0.0${40 + i} ms\n`) } return 0 } },
  { nome: 'reboot', grupo: 'agir', mexe: true, resumo: 'reinicia o servidor inteiro', faz: reboot },
  { nome: 'man', grupo: 'outros', resumo: 'explica um comando', args: ['comando'], faz(c) {
    const d = acharComando(c.args[0] ?? '')
    if (!d) { c.err(`No manual entry for ${c.args[0] ?? ''}\n`); return 16 }
    c.out(`${d.nome}: ${d.resumo}\n${(d.opcoes ?? []).map((x) => `  ${x.v.padEnd(22)} ${x.d}\n`).join('')}${Object.entries(d.sub ?? {}).map(([k, x]) => `  ${d.nome} ${k.padEnd(14)} ${x.resumo}\n`).join('')}`)
    return 0
  } },
  { nome: 'ajuda', grupo: 'outros', resumo: 'o que dá para fazer aqui', faz(c) {
    for (const [g, t] of GRUPOS) c.out(`${t}\n${TODOS.filter((d) => d.grupo === g).map((d) => `  ${d.nome.padEnd(11)} ${d.resumo}\n`).join('')}\n`)
    c.out('`man comando` explica cada um. Tab completa. Ctrl+C interrompe.\n')
    return 0
  } },
  { nome: 'help', grupo: 'outros', resumo: 'o que dá para fazer aqui', *faz(c) { return yield* c.rodar(['ajuda']) } },
]
