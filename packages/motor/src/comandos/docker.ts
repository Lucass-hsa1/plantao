import * as fs from '../arquivos.ts'
import { caminhoRegistro, raizConteiner, type Passos, type Saida, type Servidor } from '../servidor.ts'
import { chamar, perguntar, type Contexto } from '../shell/interprete.ts'
import type { Conteiner, Imagem, Politica } from '../tipos.ts'
import { MB } from '../tipos.ts'
import { haQuanto, humanoDocker, tabela } from '../util.ts'
import { type DefComando, juntarLinhas, ler, molde } from './comum.ts'

const VOLUMES = '/var/lib/docker/volumes'
const CACHE = '/var/lib/docker/buildkit/cache.db'
const semConteiner = (c: Contexto, n: string) => { c.err(`Error response from daemon: No such container: ${n}\n`); return 1 }

function situacao(srv: Servidor, k: Conteiner): string {
  const a = srv.estado.agora
  if (k.estado === 'running') return `Up ${haQuanto(a - k.iniciado)}${k.def.temSaude ? ` (${k.saude === 'starting' ? 'health: starting' : k.saude})` : ''}`
  if (k.estado === 'restarting') return `Restarting (${k.saida}) ${haQuanto(a - k.terminado)} ago`
  if (k.estado === 'created') return 'Created'
  return `Exited (${k.saida}) ${haQuanto(a - k.terminado)} ago`
}

function ps(c: Contexto, args: string[], compose = false): number {
  const o = ler(args, ['--format', '--filter', '-f', '-n'])
  let l = [...c.srv.estado.conteineres].reverse()
  if (!o.tem('-a', '--all')) l = l.filter((k) => k.estado === 'running' || k.estado === 'restarting')
  for (const f of [...o.valores('--filter'), ...o.valores('-f')]) {
    const [k, v = ''] = f.split('=') as [string, string?]
    if (k === 'status') l = l.filter((x) => x.estado === v)
    else if (k === 'name') l = l.filter((x) => x.def.nome.includes(v))
    else if (k === 'health') l = l.filter((x) => x.def.temSaude && x.saude === v)
    else if (k === 'ancestor') l = l.filter((x) => x.def.imagem.startsWith(v))
  }
  if (o.tem('-q', '--quiet')) { c.out(juntarLinhas(l.map((k) => k.id.slice(0, 12)))); return 0 }
  const obj = (k: Conteiner) => ({
    ID: k.id.slice(0, 12), Image: c.srv.estado.imagens.some((i) => i.id === k.imagemId) ? k.def.imagem : k.imagemId.slice(0, 12), Command: `"${k.def.programa.comando.length > 18 ? `${k.def.programa.comando.slice(0, 17)}…` : k.def.programa.comando}"`,
    CreatedAt: '', RunningFor: `${haQuanto(c.srv.estado.agora - k.criado)} ago`, Status: situacao(c.srv, k), State: k.estado, Ports: k.estado === 'running' ? (k.def.portas ?? []).join(', ') : '', Names: k.def.nome, Service: k.def.nome, Size: '0B',
  })
  const m = o.valor('--format')
  if (m) {
    const tab = m.startsWith('table ')
    const corpo = l.map((k) => molde(tab ? m.slice(6) : m, obj(k)))
    if (tab) c.out(tabela([m.slice(6).split(/\\t|\t/).map((x) => x.replace(/[{}.\s]/g, '').replace(/([a-z])([A-Z])/g, '$1 $2').toUpperCase()), ...corpo.map((x) => x.split('\t'))], 3))
    else c.out(juntarLinhas(corpo))
    return 0
  }
  const cols = compose ? (['Names', 'Image', 'Service', 'Status', 'Ports'] as const) : (['ID', 'Image', 'Command', 'RunningFor', 'Status', 'Ports', 'Names'] as const)
  const tit: Record<string, string> = { ID: 'CONTAINER ID', Image: 'IMAGE', Command: 'COMMAND', RunningFor: 'CREATED', Status: 'STATUS', Ports: 'PORTS', Names: compose ? 'NAME' : 'NAMES', Service: 'SERVICE' }
  c.out(tabela([cols.map((x) => tit[x]!), ...l.map((k) => cols.map((x) => obj(k)[x]))], 3))
  return 0
}

function* logs(c: Contexto, args: string[]): Passos {
  const o = ler(args, ['--tail', '-n', '--since', '--until'])
  const alvos = o.resto.map((n) => [n, c.srv.conteiner(n)] as const)
  if (!alvos.length) { c.err('"docker logs" requires exactly 1 argument.\n'); return 1 }
  for (const [n, k] of alvos) if (!k) return semConteiner(c, n)
  const k = alvos[0]![1]!
  const q = o.valor('--tail', '-n')
  const lin = (r: { t: number; texto: string }) => `${o.tem('-t', '--timestamps') ? `${new Date(r.t * 1000).toISOString()} ` : ''}${r.texto}\n`
  let regs = k.registros
  const desde = /^(\d+)([smh])$/.exec(o.valor('--since') ?? '')
  if (desde) { const s = Number(desde[1]) * { s: 1, m: 60, h: 3600 }[desde[2] as 's']!; regs = regs.filter((r) => r.t >= c.srv.estado.agora - s) }
  if (q && q !== 'all') regs = Number(q) ? regs.slice(-Number(q)) : []
  for (const r of regs) (r.erro && !c.tty ? c.err : c.out)(lin(r))
  const tam = c.srv.no(caminhoRegistro(k.id))
  if (!q && !desde && c.tty && tam?.tipo === 'arq' && tam.tamanho > 50 * MB) c.err(`plantão: o registro inteiro tem ${humanoDocker(tam.tamanho)}; mostrei só o fim. Num servidor de verdade, use \`--tail 50\`.\n`)
  if (o.tem('-f', '--follow') && c.tty) {
    c.ocupar(0.01, 0.4)
    let visto = k.registros.at(-1)
    while (c.srv.estado.conteineres.includes(k) && k.estado !== 'exited') {
      yield 1
      const i = visto ? k.registros.lastIndexOf(visto) : -1
      for (const r of k.registros.slice(i + 1)) c.out(lin(r))
      visto = k.registros.at(-1)
    }
  }
  return 0
}

function ficha(srv: Servidor, k: Conteiner): Record<string, unknown> {
  const iso = (t: number) => (t ? new Date(t * 1000).toISOString() : '0001-01-01T00:00:00Z')
  const pr = srv.estado.processos.find((p) => p.conteiner === k.id && p.principal)
  return {
    Id: k.id, Created: iso(k.criado), Path: k.def.programa.comando.split(' ')[0], Args: k.def.programa.comando.split(' ').slice(1),
    State: {
      Status: k.estado, Running: k.estado === 'running', Restarting: k.estado === 'restarting', OOMKilled: k.oom, Pid: pr?.pid ?? 0, ExitCode: k.saida,
      StartedAt: iso(k.iniciado), FinishedAt: iso(k.terminado), ...(k.def.temSaude ? { Health: { Status: k.saude, FailingStreak: k.falhasSaude } } : {}),
    },
    Image: `sha256:${k.imagemId}`, LogPath: caminhoRegistro(k.id), Name: `/${k.def.nome}`, RestartCount: k.reinicios,
    HostConfig: {
      LogConfig: { Type: 'json-file', Config: {} }, RestartPolicy: { Name: k.def.politica.nome, MaximumRetryCount: k.def.politica.maximo ?? 0 },
      NanoCpus: (k.def.limiteCpus ?? 0) * 1e9, Memory: (k.def.limiteMemMb ?? 0) * MB,
    },
    Mounts: (k.def.montagens ?? []).map((m) => ({ Type: m.volume ? 'volume' : 'bind', ...(m.volume ? { Name: m.volume } : {}), Source: m.origem, Destination: m.destino, RW: true })),
    Config: { Hostname: k.id.slice(0, 12), Image: k.def.imagem, Cmd: k.def.programa.comando.split(' ') },
  }
}

function inspect(c: Contexto, args: string[]): number {
  const o = ler(args, ['-f', '--format'])
  const r: unknown[] = []
  for (const n of o.resto) {
    const k = c.srv.conteiner(n)
    const i = k ? undefined : c.srv.imagem(n)
    if (k) r.push(ficha(c.srv, k))
    else if (i) r.push({ Id: `sha256:${i.id}`, RepoTags: [`${i.repositorio}:${i.etiqueta}`], Created: new Date(i.criada * 1000).toISOString(), Size: i.tamanho })
    else { c.err(`Error: No such object: ${n}\n`); return 1 }
  }
  const m = o.valor('-f', '--format')
  if (m) {
    if (/\{\{\s*(range|if|with|end)/.test(m)) { c.err('plantão: este `--format` só conhece campos, como `{{.State.Status}}`\n'); return 1 }
    for (const x of r) c.out(`${molde(m, x)}\n`)
  } else c.out(`${JSON.stringify(r, null, 4)}\n`)
  return 0
}

function usadas(srv: Servidor): Set<string> { return new Set(srv.estado.conteineres.map((k) => k.imagemId)) }
function volumes(srv: Servidor): { nome: string; tamanho: number; usado: boolean; anonimo: boolean }[] {
  const n = srv.no(VOLUMES)
  if (n?.tipo !== 'dir') return []
  const emUso = new Set(srv.estado.conteineres.flatMap((k) => (k.def.montagens ?? []).map((m) => m.volume)))
  return Object.entries(n.filhos).map(([nome, x]) => ({ nome, tamanho: fs.tamanhoDe(x), usado: emUso.has(nome), anonimo: /^[0-9a-f]{64}$/.test(nome) }))
}
const tamCache = (srv: Servidor) => { const n = srv.no(CACHE); return n?.tipo === 'arq' ? n.tamanho : 0 }

function apagarImagens(c: Contexto, l: Imagem[]): number {
  let t = 0
  for (const i of l) { c.out(`untagged: ${i.repositorio}:${i.etiqueta}\ndeleted: sha256:${i.id}\n`); t += i.tamanho; c.srv.removerImagem(i) }
  return t
}
function apagarParados(c: Contexto): void {
  const l = c.srv.estado.conteineres.filter((k) => k.estado === 'exited' || k.estado === 'created')
  if (!l.length) return
  c.out('Deleted Containers:\n')
  for (const k of l) { c.out(`${k.id}\n`); c.srv.removerConteiner(k) }
  c.out('\n')
}

/** Confirmação antes de limpar, com o aviso que o Docker mostra de verdade. */
function* confirma(c: Contexto, forca: boolean, aviso: string): Generator<number, boolean, void> {
  if (forca) return true
  const r = yield* perguntar(c, `WARNING! ${aviso}\nAre you sure you want to continue? [y/N] `)
  return /^y(es)?$/i.test(r.trim())
}

function* limpar(c: Contexto, oque: string, args: string[]): Passos {
  const o = ler(args, ['--filter', '--max-used-space', '--keep-storage'])
  const forca = o.tem('-f', '--force')
  const tudo = o.tem('-a', '--all')
  const avisos: Record<string, string> = {
    container: 'This will remove all stopped containers.',
    image: tudo ? 'This will remove all images without at least one container associated to them.' : 'This will remove all dangling images.',
    volume: tudo ? 'This will remove all local volumes not used by at least one container.' : 'This will remove anonymous local volumes not used by at least one container.',
    builder: tudo ? 'This will remove all build cache.' : 'This will remove all dangling build cache.',
    system: `This will remove:\n  - all stopped containers\n  - all networks not used by at least one container\n${o.tem('--volumes') ? '  - all anonymous volumes not used by at least one container\n' : ''}  - ${tudo ? 'all images without at least one container associated to them\n  - all build cache' : 'all dangling images\n  - unused build cache'}\n`,
  }
  if (!avisos[oque]) { c.err(`docker: '${oque} prune' is not a docker command.\n`); return 1 }
  if (!(yield* confirma(c, forca, avisos[oque]!))) return 0
  c.ocupar(0.5, 0.8)
  yield 1
  const antes = c.srv.discoUsado
  if (oque === 'container' || oque === 'system') apagarParados(c)
  if (oque === 'volume' || (oque === 'system' && o.tem('--volumes'))) {
    const l = volumes(c.srv).filter((v) => !v.usado && (v.anonimo || (tudo && oque === 'volume')))
    if (l.length) c.out(`Deleted Volumes:\n${juntarLinhas(l.map((v) => v.nome))}\n`)
    for (const v of l) c.srv.apagar(`${VOLUMES}/${v.nome}`)
  }
  if ((oque === 'image' || oque === 'system') && tudo) {
    const u = usadas(c.srv)
    const l = c.srv.estado.imagens.filter((i) => !u.has(i.id))
    if (l.length) { c.out('Deleted Images:\n'); for (const i of l) { apagarImagens(c, [i]); yield 1 } c.out('\n') }
  }
  if ((oque === 'builder' || oque === 'system') && tamCache(c.srv)) {
    const n = c.srv.no(CACHE) as { tamanho: number }
    c.out(`Deleted build cache objects:\n${c.srv.hex(25)}\n${c.srv.hex(25)}\n\n`)
    yield 2
    n.tamanho = 0
    c.srv.medirDisco()
  }
  const livre = Math.max(0, antes - c.srv.discoUsado)
  c.out(oque === 'builder' ? `Total:\t${humanoDocker(livre)}\n` : `Total reclaimed space: ${humanoDocker(livre)}\n`)
  return 0
}

function* exec(c: Contexto, args: string[]): Passos {
  const o = ler(args, ['-u', '--user', '-e', '--env', '-w', '--workdir'], { param: true })
  const [n, ...cmd] = o.resto
  if (!n || !cmd.length) { c.err('"docker exec" requires at least 2 arguments.\n\nUsage:  docker exec [OPTIONS] CONTAINER COMMAND [ARG...]\n'); return 1 }
  const k = c.srv.conteiner(n)
  if (!k) return semConteiner(c, n)
  if (k.estado !== 'running') { c.err(`Error response from daemon: ${k.estado === 'restarting' ? `Container ${k.id} is restarting, wait until the container is running` : `container ${k.id} is not running`}\n`); return 1 }
  const tty = o.tem('-t', '--tty')
  const s = c.srv.novaSessao({ conteiner: k.id, usuario: o.valor('-u', '--user') ?? 'root' })
  if (o.valor('-w', '--workdir')) s.cwd = o.valor('-w', '--workdir')!
  if (/^(ba|a)?sh$/.test(fs.nomeDe(cmd[0]!)) && cmd.length === 1) {
    if (tty && c.tty) { if (c.srv.terminal.at(-1) === c.sessao) c.srv.terminal.push(s); return 0 }
    return 0
  }
  // O comando vive no Docker, não no terminal: é outra tarefa, e esta só repassa a saída.
  let ligado = true
  const saida: Saida = { texto: (t, e) => { if (ligado) (e ? c.err : c.out)(t) }, quadro: (t) => { if (ligado) c.quadro(t) } }
  const t = c.srv.agendar(cmd.join(' '), chamar(c.srv, cmd, s, { entrada: o.tem('-i', '--interactive') ? c.entrada : null, volumeEntrada: 0, out: saida, err: { texto: (x) => saida.texto(x, true), quadro: saida.quadro }, tty: c.tty, volume: c.volume }), s, saida, c.srv.causa)
  if (o.tem('-d', '--detach')) return 0
  let fechou = t.fim
  if (!fechou) c.ocupar(0.01, 0.3, 22)
  try { while (!t.fim) yield 1; fechou = true } finally {
    ligado = false
    // Sem `-t`, o Ctrl+C mata só o cliente: o que foi aberto lá dentro continua vivo.
    if (!fechou && tty) c.srv.cancelar(t)
  }
  return t.codigo
}

function* ciclo(c: Contexto, acao: string, args: string[]): Passos {
  const o = ler(args, ['-t', '--time', '-s', '--signal'])
  if (!o.resto.length) { c.err(`"docker ${acao}" requires at least 1 argument.\n`); return 1 }
  let cod = 0
  for (const n of o.resto) {
    const k = c.srv.conteiner(n)
    if (!k) { cod = semConteiner(c, n); continue }
    if (acao === 'rm') {
      if ((k.estado === 'running' || k.estado === 'restarting') && !o.tem('-f', '--force')) { c.err(`Error response from daemon: cannot remove container "/${k.def.nome}": container is running: stop the container before removing or force remove\n`); cod = 1; continue }
      c.srv.removerConteiner(k)
    } else if (acao === 'kill') {
      if (k.estado !== 'running') { c.err(`Error response from daemon: cannot kill container: ${n}: container ${k.id} is not running\n`); cod = 1; continue }
      c.srv.parar(k, 137)
    } else {
      if ((acao === 'stop' || acao === 'restart') && k.estado !== 'exited') { c.ocupar(0.01, 0.3, 22); yield 1; c.srv.parar(k, k.def.programa.nome === 'node' ? 143 : 0) }
      if ((acao === 'start' || acao === 'restart') && k.estado !== 'running') { c.srv.ligar(k); if (acao === 'restart') yield 1 }
    }
    c.out(`${n}\n`)
  }
  return cod
}

function quadroStats(c: Contexto, nomes: string[]): string {
  const e = c.srv.estado
  const l = e.conteineres.filter((k) => k.estado === 'running' && (!nomes.length || nomes.includes(k.def.nome) || nomes.some((n) => k.id.startsWith(n))))
  return tabela([['CONTAINER ID', 'NAME', 'CPU %', 'MEM USAGE / LIMIT', 'MEM %', 'PIDS'], ...l.map((k) => {
    const p = c.srv.processosDe(k.id)
    const m = p.reduce((s, x) => s + x.memMb, 0)
    const lim = k.def.limiteMemMb ?? e.maquina.memMb
    return [k.id.slice(0, 12), k.def.nome, `${(100 * p.reduce((s, x) => s + x.cpuTem, 0)).toFixed(2)}%`, `${m.toFixed(1)}MiB / ${lim >= 1024 ? `${(lim / 1024).toFixed(3)}GiB` : `${lim}MiB`}`, `${((100 * m) / lim).toFixed(2)}%`, String(p.length)]
  })], 3)
}

function* compose(c: Contexto, args: string[]): Passos {
  const o = ler(args, ['-f', '--file', '-p', '--project-directory'], { param: true })
  const [acao, ...resto] = o.resto
  const pasta = c.srv.def.compose.pasta
  const arq = o.valor('-f', '--file')
  const real = arq ? c.srv.resolver(c.sessao, arq) : `${fs.normalizar(o.valor('--project-directory') ?? '.', c.sessao.cwd)}/compose.yml`
  if (real !== `${pasta}/compose.yml` || !c.srv.no(real)) { c.err(arq ? `stat ${real}: no such file or directory\n` : 'no configuration file provided: not found\n'); return 14 }
  const r = ler(resto, ['--tail', '-n', '-t'])
  const defs = c.srv.def.conteineres.filter((d) => !r.resto.length || r.resto.includes(d.nome))
  const estranho = r.resto.find((n) => !c.srv.def.conteineres.some((d) => d.nome === n))
  if (acao === 'ps') return ps(c, resto, true)
  if (estranho) { c.err(`no such service: ${estranho}\n`); return 1 }
  if (acao === 'logs') { for (const d of defs) { const k = c.srv.conteiner(d.nome); const q = Number(r.valor('--tail', '-n') ?? 20); if (k) for (const l of k.registros.slice(-q)) c.out(`${d.nome.padEnd(7)}| ${l.texto}\n`) } return 0 }
  if (acao === 'stop' || acao === 'restart' || acao === 'start') return yield* ciclo({ ...c, out: (x) => c.err(x.replace(/^(.+)\n/, ` Container $1  ${{ stop: 'Stopped', restart: 'Started', start: 'Started' }[acao]}\n`)) }, acao, defs.map((d) => d.nome).filter((n) => c.srv.conteiner(n)))
  if (acao === 'down') {
    for (const d of [...defs].reverse()) { const k = c.srv.conteiner(d.nome); if (!k) continue; c.srv.removerConteiner(k); c.err(` Container ${d.nome}  Removed\n`); yield 1 }
    if (r.tem('-v', '--volumes')) for (const v of volumes(c.srv)) if (!v.usado) { c.srv.apagar(`${VOLUMES}/${v.nome}`); c.err(` Volume ${v.nome}  Removed\n`) }
    return 0
  }
  if (acao === 'up') {
    if (!r.tem('-d', '--detach')) { c.err('plantão: sem `-d` o compose prende o terminal. Use `docker compose up -d`.\n'); return 1 }
    for (const d of defs) {
      let k = c.srv.conteiner(d.nome)
      if (k?.estado === 'running' || k?.estado === 'restarting') { c.err(` Container ${d.nome}  Running\n`); continue }
      if (!k) {
        if (!c.srv.imagem(d.imagem)) {
          const molde = c.srv.def.imagens.find((i) => i.nome === d.imagem)
          if (!molde?.publica) { c.err(` ${d.nome} Error pull access denied for ${d.imagem.split(':')[0]}, repository does not exist or may require 'docker login'\n`); return 1 }
          c.err(` ${d.nome} Pulling\n`)
          c.ocupar(0.3, 0.4)
          yield 8
          if (c.srv.livre < molde.mb * MB) { c.err(`failed to register layer: write /usr/lib/x86_64-linux-gnu/libc.so.6: no space left on device\n`); return 1 }
          const [repositorio, etiqueta] = d.imagem.split(':') as [string, string]
          c.srv.criarImagem({ repositorio, etiqueta, tamanho: molde.mb * MB, criada: c.srv.estado.agora - molde.diasAtras * 86400, publica: true })
          c.err(` ${d.nome} Pulled\n`)
        }
        k = c.srv.criarConteiner(d)
        c.err(` Container ${d.nome}  Created\n`)
      }
      c.srv.ligar(k)
      yield 1
      c.err(` Container ${d.nome}  Started\n`)
    }
    return 0
  }
  c.err(acao ? `plantão: \`docker compose ${acao}\` não está neste simulador. Tem: up -d, ps, logs, restart, stop, start, down\n` : 'Usage:  docker compose [OPTIONS] COMMAND\n')
  return 1
}

function imagens(c: Contexto, args: string[]): number {
  const o = ler(args, ['--format', '--filter'])
  const l = [...c.srv.estado.imagens].filter((i) => !o.resto.length || `${i.repositorio}:${i.etiqueta}`.startsWith(o.resto[0]!)).sort((a, b) => b.criada - a.criada)
  if (o.tem('-q')) { c.out(juntarLinhas(l.map((i) => i.id.slice(0, 12)))); return 0 }
  const obj = (i: Imagem) => ({ Repository: i.repositorio, Tag: i.etiqueta, ID: i.id.slice(0, 12), CreatedSince: `${haQuanto(c.srv.estado.agora - i.criada)} ago`, Size: humanoDocker(i.tamanho) })
  const m = o.valor('--format')
  if (m) c.out(juntarLinhas(l.map((i) => molde(m, obj(i)))))
  else c.out(tabela([['REPOSITORY', 'TAG', 'IMAGE ID', 'CREATED', 'SIZE'], ...l.map((i) => Object.values(obj(i)))], 3))
  return 0
}

function rmi(c: Contexto, args: string[]): number {
  let cod = 0
  for (const n of ler(args).resto) {
    const i = c.srv.imagem(n)
    if (!i) { c.err(`Error response from daemon: No such image: ${n}\n`); cod = 1; continue }
    const k = c.srv.estado.conteineres.find((x) => x.imagemId === i.id)
    if (k) { c.err(`Error response from daemon: conflict: unable to remove repository reference "${n}" (must force) - container ${k.id.slice(0, 12)} is using its referenced image ${i.id.slice(0, 12)}\n`); cod = 1; continue }
    apagarImagens(c, [i])
  }
  return cod
}

function systemDf(c: Contexto): number {
  const s = c.srv
  const u = usadas(s)
  const im = s.estado.imagens
  const som = (l: { tamanho: number }[]) => l.reduce((a, i) => a + i.tamanho, 0)
  const livres = som(im.filter((i) => !u.has(i.id)))
  const pct = (a: number, b: number) => `${humanoDocker(a)} (${b ? Math.floor((100 * a) / b) : 0}%)`
  const vivos = s.estado.conteineres.filter((k) => k.estado === 'running')
  const camada = (k: Conteiner) => fs.tamanhoDe(s.no(raizConteiner(k.id)) ?? { tipo: 'dir', filhos: {}, dono: '', mtime: 0, inode: 0 })
  const tc = s.estado.conteineres.reduce((a, k) => a + camada(k), 0)
  const v = volumes(s)
  const vl = som(v.filter((x) => !x.usado))
  c.out(tabela([['TYPE', 'TOTAL', 'ACTIVE', 'SIZE', 'RECLAIMABLE'],
    ['Images', String(im.length), String(im.filter((i) => u.has(i.id)).length), humanoDocker(som(im)), pct(livres, som(im))],
    ['Containers', String(s.estado.conteineres.length), String(vivos.length), humanoDocker(tc), pct(tc - vivos.reduce((a, k) => a + camada(k), 0), tc)],
    ['Local Volumes', String(v.length), String(v.filter((x) => x.usado).length), humanoDocker(som(v)), pct(vl, som(v))],
    ['Build Cache', tamCache(s) ? '214' : '0', '0', humanoDocker(tamCache(s)), humanoDocker(tamCache(s))]], 5))
  return 0
}

function* docker(c: Contexto): Passos {
  const s = c.srv.servico('docker')
  const [sub, ...a] = c.args
  if (sub && !s?.ativo) { c.err('Cannot connect to the Docker daemon at unix:///var/run/docker.sock. Is the docker daemon running?\n'); return 1 }
  switch (sub) {
    case 'ps': return ps(c, a)
    case 'logs': return yield* logs(c, a)
    case 'inspect': return inspect(c, a)
    case 'exec': return yield* exec(c, a)
    case 'start': case 'stop': case 'restart': case 'kill': case 'rm': return yield* ciclo(c, sub, a)
    case 'images': return imagens(c, a)
    case 'rmi': return rmi(c, a)
    case 'stats': {
      const o = ler(a)
      if (o.tem('--no-stream') || !c.tty) { yield 1; c.out(quadroStats(c, o.resto)); return 0 }
      c.ocupar(0.02, 0.4, 20)
      for (;;) { c.quadro(quadroStats(c, o.resto)); yield 1 }
    }
    case 'top': {
      const k = c.srv.conteiner(a[0] ?? '')
      if (!k) return semConteiner(c, a[0] ?? '')
      if (k.estado !== 'running') { c.err(`Error response from daemon: container ${k.id} is not running\n`); return 1 }
      return yield* c.rodar(['ps', '-f', '-p', c.srv.processosDe(k.id).map((p) => p.pid).join(',')])
    }
    case 'update': {
      const o = ler(a, ['--cpus', '--memory', '-m', '--restart'])
      for (const n of o.resto) {
        const k = c.srv.conteiner(n)
        if (!k) return semConteiner(c, n)
        if (o.valor('--cpus')) k.def.limiteCpus = Number(o.valor('--cpus')) || undefined
        const m = /^(\d+)([mg])b?$/i.exec(o.valor('--memory', '-m') ?? '')
        if (m) k.def.limiteMemMb = Number(m[1]) * (m[2]!.toLowerCase() === 'g' ? 1024 : 1)
        const r = o.valor('--restart')
        if (r) { const [nome, max] = r.split(':'); k.def.politica = { nome: nome as Politica['nome'], ...(max ? { maximo: Number(max) } : {}) } }
        c.out(`${n}\n`)
      }
      return 0
    }
    case 'system': if (a[0] === 'df') return systemDf(c); if (a[0] === 'prune') return yield* limpar(c, 'system', a.slice(1)); break
    case 'image': case 'container': case 'volume': case 'builder':
      if (a[0] === 'prune') return yield* limpar(c, sub, a.slice(1))
      if (sub === 'image' && a[0] === 'ls') return imagens(c, a.slice(1))
      if (sub === 'image' && a[0] === 'rm') return rmi(c, a.slice(1))
      if (sub === 'container' && a[0] === 'ls') return ps(c, a.slice(1))
      if (sub === 'volume' && a[0] === 'ls') { c.out(tabela([['DRIVER', 'VOLUME NAME'], ...volumes(c.srv).map((v) => ['local', v.nome])], 4)); return 0 }
      if (sub === 'volume' && a[0] === 'inspect') { const v = volumes(c.srv).find((x) => x.nome === a[1]); if (!v) { c.err(`Error response from daemon: get ${a[1]}: no such volume\n`); return 1 } c.out(`${JSON.stringify([{ Driver: 'local', Mountpoint: `${VOLUMES}/${v.nome}/_data`, Name: v.nome, Scope: 'local' }], null, 4)}\n`); return 0 }
      if (sub === 'volume' && a[0] === 'rm') {
        for (const n of a.slice(1).filter((x) => x !== '-f')) {
          const v = volumes(c.srv).find((x) => x.nome === n)
          if (!v) { c.err(`Error response from daemon: get ${n}: no such volume\n`); return 1 }
          if (v.usado) { c.err(`Error response from daemon: remove ${n}: volume is in use\n`); return 1 }
          c.srv.apagar(`${VOLUMES}/${n}`); c.out(`${n}\n`)
        }
        return 0
      }
      break
    case 'compose': return yield* compose(c, a)
    case 'version': case '--version': case '-v': c.out('Docker version 27.3.1, build ce12230\n'); return 0
    case undefined: c.out('Usage:  docker [OPTIONS] COMMAND\n\nA self-sufficient runtime for containers\n'); return 0
    default:
  }
  c.err(['run', 'build', 'pull', 'push', 'cp', 'network', 'events', 'diff', 'commit', 'attach', 'info', 'pause'].includes(sub) ? `plantão: \`docker ${sub}\` existe de verdade, mas não neste simulador\n` : `docker: '${c.args.join(' ')}' is not a docker command.\nSee 'docker --help'\n`)
  return 1
}

const cont = { args: ['conteiner' as const] }
const PRUNE = [{ v: '-f', d: 'não pede confirmação' }, { v: '-a', d: 'tudo que não está em uso' }]

export const DOCKER: DefComando[] = [
  {
    nome: 'docker', grupo: 'conteineres', resumo: 'contêineres e imagens', faz: docker,
    sub: {
      ps: { resumo: 'quais contêineres existem', opcoes: [{ v: '-a', d: 'inclusive os parados' }] },
      logs: { resumo: 'o que o contêiner escreveu', ...cont, opcoes: [{ v: '--tail 20', d: 'só as últimas 20 linhas' }, { v: '-f', d: 'acompanha ao vivo' }, { v: '-t', d: 'com a hora de cada linha' }] },
      stats: { resumo: 'uso de cada contêiner', opcoes: [{ v: '--no-stream', d: 'uma foto só' }] },
      top: { resumo: 'processos dentro dele', ...cont },
      inspect: { resumo: 'a ficha completa', ...cont, opcoes: [{ v: "--format '{{.LogPath}}'", d: 'onde fica o arquivo de registro' }, { v: "--format '{{.RestartCount}}'", d: 'quantas vezes religou' }] },
      start: { resumo: 'liga um parado', ...cont, mexe: true },
      restart: { resumo: 'desliga e liga', ...cont, mexe: true },
      stop: { resumo: 'desliga', ...cont, mexe: true },
      exec: { resumo: 'roda um comando lá dentro', args: ['conteiner', 'dentro'], opcoes: [{ v: '-it', d: 'com terminal ligado' }], mexe: true },
      images: { resumo: 'imagens guardadas' },
      system: { resumo: 'espaço e faxina', sub: { df: { resumo: 'quanto disco o Docker usa' }, prune: { resumo: 'faxina geral', opcoes: [...PRUNE, { v: '--volumes', d: 'inclusive volumes soltos' }], mexe: true } } },
      builder: { resumo: 'sobras de construção', sub: { prune: { resumo: 'apaga as sobras de construção', opcoes: PRUNE, mexe: true } } },
      image: { resumo: 'imagens', sub: { ls: { resumo: 'lista' }, prune: { resumo: 'apaga imagens sem uso', opcoes: PRUNE, mexe: true } } },
      container: { resumo: 'contêineres', sub: { ls: { resumo: 'lista' }, prune: { resumo: 'apaga os parados', opcoes: [PRUNE[0]!], mexe: true } } },
      volume: { resumo: 'onde os dados moram', sub: { ls: { resumo: 'lista' }, rm: { resumo: 'apaga um volume e os dados dele', args: ['volume'], mexe: true }, prune: { resumo: 'apaga volumes sem uso', opcoes: PRUNE, mexe: true } } },
      compose: { resumo: 'o conjunto todo', sub: { ps: { resumo: 'situação' }, up: { resumo: 'cria e liga o que falta', opcoes: [{ v: '-d', d: 'em segundo plano' }], mexe: true }, restart: { resumo: 'religa', args: ['conteiner'], mexe: true }, down: { resumo: 'desmonta tudo', mexe: true } } },
      rm: { resumo: 'remove um parado', ...cont, opcoes: [{ v: '-f', d: 'mesmo ligado' }], mexe: true },
      rmi: { resumo: 'remove uma imagem', args: ['imagem'], mexe: true },
      update: { resumo: 'muda limites', ...cont, opcoes: [{ v: '--cpus 1', d: 'no máximo um núcleo' }, { v: '--memory 1g', d: 'no máximo 1 GB de memória' }], mexe: true },
      kill: { resumo: 'desliga à força', ...cont, mexe: true },
    },
  },
  { nome: 'docker-compose', grupo: 'outros', resumo: 'docker compose', *faz(c) { return yield* compose(c, c.args) } },
]
