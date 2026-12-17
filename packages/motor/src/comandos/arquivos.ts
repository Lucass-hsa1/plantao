import * as fs from '../arquivos.ts'
import type { No } from '../tipos.ts'
import { MB } from '../tipos.ts'
import type { Contexto } from '../shell/interprete.ts'
import type { Passos } from '../servidor.ts'
import { FIM_DO_DUMP, curinga, dataLs, humano, lerTamanho, tabela } from '../util.ts'
import { type DefComando, juntarLinhas, ler, linhas } from './comum.ts'

const FALTA = 'No such file or directory'
/** Varrer estas pastas não acaba nunca: são portas para o kernel, não arquivos. */
const SEM_FIM = ['/', '/proc', '/sys']

/** Abre os arquivos pedidos, ou a entrada do cano. Avisa dos que faltam. */
function abrir(c: Contexto, nomes: string[]): { nome: string; texto: string; tamanho: number }[] {
  if (!nomes.length) return c.entrada === null ? [] : [{ nome: '-', texto: c.entrada, tamanho: c.entrada.length }]
  const r: { nome: string; texto: string; tamanho: number }[] = []
  for (const n of nomes) {
    const no = c.srv.no(c.srv.resolver(c.sessao, n), c.sessao)
    if (!no) c.err(`${c.nome}: ${n}: ${FALTA}\n`)
    else if (no.tipo === 'dir') c.err(`${c.nome}: ${n}: Is a directory\n`)
    else if ((no.conteudo === undefined && !no.registroDe) || /\.gz$|\/(base|global)\//.test(n)) { r.push({ nome: n, texto: '', tamanho: no.tamanho }); c.err(`plantão: ${n} é binário (${humano(no.tamanho)}), não há texto para mostrar\n`) }
    else r.push({ nome: n, texto: c.srv.lerArquivo(no), tamanho: no.tamanho })
  }
  return r
}

function dono(c: Contexto, n: No): string { return c.sessao.conteiner ? 'root' : n.dono }
function modo(n: No): string { return n.tipo === 'dir' ? 'drwxr-xr-x' : n.executavel ? '-rwxr-xr-x' : '-rw-r--r--' }

function ls(c: Contexto): number {
  const o = ler(c.args, [], { conhecidas: 'lahS1tRrdiF' })
  if (o.estranha) { c.err(`ls: invalid option -- '${o.estranha}'\n`); return 2 }
  const alvos = o.resto.length ? o.resto : ['.']
  let cod = 0
  const mostra = (itens: [string, No][], total: boolean) => {
    if (o.tem('-S')) itens.sort((a, b) => b[1].tipo === 'dir' ? (a[1].tipo === 'dir' ? 0 : -1) : (a[1].tipo === 'dir' ? 1 : b[1].tamanho - a[1].tamanho))
    if (o.tem('-t')) itens.sort((a, b) => b[1].mtime - a[1].mtime)
    if (o.tem('-r')) itens.reverse()
    if (!o.tem('-l')) { c.out(c.tty && !o.tem('-1') ? (itens.length ? `${itens.map((x) => x[0]).join('  ')}\n` : '') : juntarLinhas(itens.map((x) => x[0]))); return }
    const tam = (n: No) => { const b = n.tipo === 'dir' ? 4096 : n.tamanho; return o.tem('-h') ? humano(b) : String(b) }
    if (total) { const b = itens.reduce((s, [, n]) => s + (n.tipo === 'dir' ? 4096 : Math.ceil(n.tamanho / 4096) * 4096), 0); c.out(`total ${o.tem('-h') ? humano(b) : Math.ceil(b / 1024)}\n`) }
    c.out(tabela(itens.map(([k, n]) => [modo(n), n.tipo === 'dir' ? '2' : '1', dono(c, n), dono(c, n), tam(n), dataLs(n.mtime), k]), 1, [1, 4]))
  }
  const arqs: [string, No][] = []
  const dirs: [string, No & { tipo: 'dir' }][] = []
  for (const a of alvos) {
    const n = c.srv.no(c.srv.resolver(c.sessao, a), c.sessao)
    if (!n) { c.err(`ls: cannot access '${a}': ${FALTA}\n`); cod = 2 } else if (n.tipo === 'dir' && !o.tem('-d')) dirs.push([a, n])
    else arqs.push([a, n])
  }
  if (arqs.length) mostra(arqs, false)
  dirs.forEach(([a, d], i) => {
    if (dirs.length + arqs.length > 1) c.out(`${i || arqs.length ? '\n' : ''}${a}:\n`)
    const it = Object.entries(d.filhos).filter(([k]) => o.tem('-a') || !k.startsWith('.')).sort((x, y) => (x[0] < y[0] ? -1 : 1))
    mostra(it, true)
  })
  return cod
}

function cat(c: Contexto): number {
  const n = ler(c.args).resto
  const a = abrir(c, n)
  for (const x of a) {
    c.out(x.texto)
    if (x.tamanho > 4 * MB && c.tty) c.err(`plantão: o arquivo tem ${humano(x.tamanho)}; num servidor de verdade isto inundaria a tela. Mostrei só o fim. Prefira \`tail\`.\n`)
  }
  return n.length && a.length < n.length ? 1 : 0
}

function* tail(c: Contexto): Passos {
  const fim = c.nome === 'tail'
  const o = ler(c.args, ['-n', '-c', '--lines'])
  const q = o.valor('-#', '-n', '--lines') ?? '10'
  const num = Math.abs(Number(q.replace('+', ''))) || 0
  const a = abrir(c, o.resto)
  for (const [i, x] of a.entries()) {
    const l = linhas(x.texto)
    if (a.length > 1) c.out(`${i ? '\n' : ''}==> ${x.nome} <==\n`)
    c.out(juntarLinhas(fim ? (q.startsWith('+') ? l.slice(num - 1) : num ? l.slice(-num) : []) : l.slice(0, num)))
  }
  if (fim && o.tem('-f', '-F') && c.tty && o.resto.length) {
    c.ocupar(0.01, 0.5)
    const vistos = new Map(a.map((x) => [x.nome, x.texto]))
    for (;;) {
      yield 1
      for (const n of o.resto) {
        const no = c.srv.no(c.srv.resolver(c.sessao, n), c.sessao)
        if (no?.tipo !== 'arq') continue
        const t = c.srv.lerArquivo(no)
        const v = vistos.get(n) ?? ''
        if (t === v) continue
        const ult = linhas(v).at(-1)
        const l = linhas(t)
        const p = ult === undefined ? -1 : l.lastIndexOf(ult)
        c.out(juntarLinhas(l.slice(p + 1)))
        vistos.set(n, t)
      }
    }
  }
  return a.length || !o.resto.length ? 0 : 1
}

/** Expressão básica do grep → JavaScript. Em `-E` os símbolos já valem sozinhos. */
export function expressao(p: string, estendida: boolean, fixa: boolean, semCaixa: boolean, palavra = false): RegExp {
  let r = p
  if (fixa) r = p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  else if (!estendida) r = p.replace(/\\([|+?(){}])|([|+?(){}])/g, (_, a: string, b: string) => a ?? `\\${b}`).replace(/\$(?!$)/g, '\\$').replace(/(?<!^|\[)\^/g, '\\^').replace(/^\*/, '\\*')
  r = r.replace(/\[:digit:\]/g, '0-9').replace(/\[:space:\]/g, '\\s').replace(/\[:alpha:\]/g, 'A-Za-z')
  return new RegExp(palavra ? `\\b(?:${r})\\b` : r, semCaixa ? 'i' : '')
}

function* grep(c: Contexto): Passos {
  const o = ler(c.args, ['-e', '-m', '-A', '-B', '-C', '--exclude-dir', '--include', '--exclude'])
  const resto = [...o.resto]
  const p = o.valor('-e') ?? resto.shift()
  if (p === undefined) { c.err('Usage: grep [OPTION]... PATTERNS [FILE]...\n'); return 2 }
  const fundo = o.tem('-r', '-R', '--recursive')
  let re: RegExp
  try { re = expressao(p, o.tem('-E') || c.nome === 'egrep', o.tem('-F'), o.tem('-i'), o.tem('-w')) } catch { c.err('grep: Invalid regular expression\n'); return 2 }
  const alvos = resto.length ? resto : fundo ? ['.'] : []
  const foraDe = o.valores('--exclude-dir').map(curinga)

  if (fundo) {
    for (const a of alvos) {
      const real = fs.normalizar(a, c.sessao.cwd)
      const entra = SEM_FIM.filter((x) => x !== '/').some((x) => (real === '/' ? !foraDe.some((r) => r.test(x.slice(1))) : real === x))
      if (!SEM_FIM.includes(real) || !entra) continue
      // Entrou em /proc e /sys: lê portas do kernel que nunca dizem "acabou".
      const pr = c.ocupar(1, 0.94, 3)
      const onde = c.sessao.conteiner ? `dentro de ${c.srv.estado.conteineres.find((x) => x.id === c.sessao.conteiner)?.def.nome}` : 'no servidor'
      pr.evento = c.srv.evento('ruim', `processo:${pr.pid}`, `um grep entrou em /proc ${onde} e não acaba mais (pid ${pr.pid})`, [c.srv.causa])
      for (;;) yield 1
    }
  }
  const textos: { nome: string; texto: string }[] = []
  if (fundo) {
    for (const a of alvos) {
      const real = c.srv.resolver(c.sessao, a)
      const n = c.srv.no(real, c.sessao)
      if (!n) { c.err(`grep: ${a}: ${FALTA}\n`); continue }
      for (const [k, x] of fs.percorrer(n, real)) {
        if (x.tipo !== 'arq' || (x.conteudo === undefined && !x.registroDe)) continue
        const rel = k.slice(real.length).replace(/^\//, '')
        if (rel.split('/').slice(0, -1).some((d) => foraDe.some((r) => r.test(d)))) continue
        if (o.valor('--include') && !curinga(o.valor('--include')!).test(fs.nomeDe(k))) continue
        textos.push({ nome: rel ? `${a.replace(/\/$/, '')}/${rel}` : a, texto: c.srv.lerArquivo(x) })
      }
    }
  } else textos.push(...abrir(c, alvos))

  const rotula = (fundo || textos.length > 1) && !o.tem('-h')
  const max = Number(o.valor('-m') ?? Infinity)
  const antes = Number(o.valor('-B', '-C') ?? 0)
  const depois = Number(o.valor('-A', '-C') ?? 0)
  let achou = false
  for (const t of textos) {
    const l = linhas(t.texto)
    const bate = l.map((x, i) => (re.test(x) !== o.tem('-v') ? i : -1)).filter((i) => i >= 0).slice(0, max)
    if (bate.length) achou = true
    if (o.tem('-q')) continue
    if (o.tem('-l')) { if (bate.length) c.out(`${t.nome}\n`); continue }
    if (o.tem('-c')) { c.out(`${rotula ? `${t.nome}:` : ''}${bate.length}\n`); continue }
    const mostra = new Set<number>()
    for (const i of bate) for (let j = Math.max(0, i - antes); j <= Math.min(l.length - 1, i + depois); j++) mostra.add(j)
    for (const i of mostra) {
      const pre = `${rotula ? `${t.nome}:` : ''}${o.tem('-n') ? `${i + 1}:` : ''}`
      if (o.tem('-o')) { for (const m of l[i]!.matchAll(new RegExp(re, `${re.flags}g`))) c.out(`${pre}${m[0]}\n`) } else c.out(`${pre}${l[i]}\n`)
    }
  }
  return achou ? 0 : 1
}

function* du(c: Contexto): Passos {
  const o = ler(c.args, ['-d', '--max-depth', '--exclude'])
  const fundo = o.tem('-s') ? 0 : Number(o.valor('-d', '--max-depth') ?? Infinity)
  const tam = (b: number) => (o.tem('-h') ? humano(b) : o.tem('-m') ? String(Math.ceil(b / MB)) : String(Math.ceil(b / 1024)))
  const alvos = o.resto.length ? o.resto : ['.']
  let cod = 0
  let soma = 0
  const r: string[][] = []
  const anda = (n: No, nome: string, nivel: number): number => {
    let t = n.tipo === 'arq' ? n.tamanho : 4096
    if (n.tipo === 'dir') for (const k of Object.keys(n.filhos).sort()) t += anda(n.filhos[k]!, fs.juntar(nome, k), nivel + 1)
    if (nivel <= fundo && (n.tipo === 'dir' || o.tem('-a') || nivel === 0)) r.push([tam(t), nome])
    return t
  }
  let grande = false
  for (const a of alvos) {
    const real = c.srv.resolver(c.sessao, a)
    const n = c.srv.no(real, c.sessao)
    if (!n) { c.err(`du: cannot access '${a}': ${FALTA}\n`); cod = 1; continue }
    if (fs.tamanhoDe(n) > 5000 * MB) grande = true
    soma += anda(n, a.length > 1 ? a.replace(/\/$/, '') : a, 0)
  }
  // Somar muitos arquivos demora: a espera faz parte.
  if (grande) { c.ocupar(0.4, 0.7); yield 2 }
  for (const l of r) c.out(`${l.join('\t')}\n`)
  if (o.tem('-c')) c.out(`${tam(soma)}\ttotal\n`)
  return cod
}

function df(c: Contexto): number {
  const o = ler(c.args)
  const m = c.srv.estado.maquina
  const disp = c.sessao.conteiner ? 'overlay' : '/dev/sda1'
  if (o.tem('-i')) {
    let n = 182_311
    for (const _ of fs.percorrer(c.srv.estado.raiz, '/')) n++
    const tot = Math.round(m.discoBytes / 16384)
    c.out(tabela([['Filesystem', 'Inodes', 'IUsed', 'IFree', 'IUse%', 'Mounted on'], [disp, o.tem('-h') ? humano(tot) : String(tot), o.tem('-h') ? humano(n) : String(n), o.tem('-h') ? humano(tot - n) : String(tot - n), `${Math.ceil((100 * n) / tot)}%`, '/']], 1, [1, 2, 3, 4]))
    return 0
  }
  const h = (b: number) => (o.tem('-h') ? humano(b) : o.tem('-m') ? String(Math.ceil(b / MB)) : String(Math.ceil(b / 1024)))
  const u = c.srv.discoUsado
  const ram = m.memMb * MB
  const l = [['Filesystem', o.tem('-h') ? 'Size' : o.tem('-m') ? '1M-blocks' : '1K-blocks', 'Used', o.tem('-h') ? 'Avail' : 'Available', 'Use%', 'Mounted on']]
  const raiz = [disp, h(m.discoBytes), h(u), h(c.srv.livre), `${Math.min(100, Math.ceil((100 * u) / m.discoBytes))}%`, '/']
  if (o.resto.length || c.sessao.conteiner) l.push(raiz)
  else l.push(['tmpfs', h(ram / 10), h(1.3 * MB), h(ram / 10 - 1.3 * MB), '1%', '/run'], raiz, ['tmpfs', h(ram / 2), h(0), h(ram / 2), '0%', '/dev/shm'])
  c.out(tabela(l, 1, [1, 2, 3, 4]))
  return 0
}

function rm(c: Contexto): number {
  const o = ler(c.args)
  const forca = o.tem('-f', '--force')
  const fundo = o.tem('-r', '-R', '--recursive')
  if (!o.resto.length) { if (!forca) c.err('rm: missing operand\n'); return forca ? 0 : 1 }
  let cod = 0
  for (const a of o.resto) {
    const real = c.srv.resolver(c.sessao, a)
    if (fs.normalizar(a, c.sessao.cwd) === '/' && !o.tem('--no-preserve-root')) { c.err("rm: it is dangerous to operate recursively on '/'\nrm: use --no-preserve-root to override this failsafe\n"); cod = 1; continue }
    const n = c.srv.no(real, c.sessao)
    if (!n) { if (!forca) { c.err(`rm: cannot remove '${a}': ${FALTA}\n`); cod = 1 } continue }
    if (n.tipo === 'dir' && !fundo) { c.err(`rm: cannot remove '${a}': Is a directory\n`); cod = 1; continue }
    if (real.startsWith('/proc') || real === '/sys') { c.err(`rm: cannot remove '${a}': Operation not permitted\n`); cod = 1; continue }
    c.srv.apagar(real)
  }
  return cod
}

function mvcp(c: Contexto): number {
  const o = ler(c.args)
  if (o.resto.length < 2) { c.err(`${c.nome}: missing ${o.resto.length ? `destination file operand after '${o.resto[0]}'` : 'file operand'}\n`); return 1 }
  const destino = o.resto.pop()!
  const dReal = c.srv.resolver(c.sessao, destino)
  const dNo = c.srv.no(dReal, c.sessao)
  if (o.resto.length > 1 && dNo?.tipo !== 'dir') { c.err(`${c.nome}: target '${destino}' is not a directory\n`); return 1 }
  let cod = 0
  for (const a of o.resto) {
    const real = c.srv.resolver(c.sessao, a)
    const n = c.srv.no(real, c.sessao)
    if (!n) { c.err(`${c.nome}: cannot stat '${a}': ${FALTA}\n`); cod = 1; continue }
    if (n.tipo === 'dir' && c.nome === 'cp' && !o.tem('-r', '-R', '-a')) { c.err(`cp: -r not specified; omitting directory '${a}'\n`); cod = 1; continue }
    const para = dNo?.tipo === 'dir' ? fs.juntar(dReal, fs.nomeDe(real)) : dReal
    const pai = c.srv.no(fs.paiDe(para))
    if (pai?.tipo !== 'dir') { c.err(`${c.nome}: cannot ${c.nome === 'mv' ? `move '${a}' to` : 'create regular file'} '${destino}': ${FALTA}\n`); cod = 1; continue }
    if (para === real || para.startsWith(`${real}/`)) { c.err(`${c.nome}: '${a}' and '${destino}' are the same file\n`); cod = 1; continue }
    if (c.nome === 'cp') {
      const copia = structuredClone(n)
      if (fs.tamanhoDe(copia) > c.srv.livre) { c.err(`cp: error writing '${destino}': No space left on device\n`); cod = 1; continue }
      if (copia.tipo === 'arq') { copia.mtime = c.srv.estado.agora; if (copia.registroDe) { copia.conteudo = c.srv.lerArquivo(n as typeof copia); delete copia.registroDe } }
      pai.filhos[fs.nomeDe(para)] = copia
      c.srv.mexeram(para, `recebeu uma cópia de ${fs.nomeDe(real) === fs.nomeDe(para) ? real : fs.nomeDe(real)}`, real)
    } else {
      fs.tirar(c.srv.estado.raiz, real)
      pai.filhos[fs.nomeDe(para)] = n
      if (c.srv.fato(`arquivo:${real}`)) c.srv.evento('neutro', `arquivo:${real}`, `${real} foi movido para ${para}`, [c.srv.causa])
      c.srv.mexeram(para, `recebeu ${fs.nomeDe(real)}`, real)
    }
    c.srv.medirDisco()
  }
  return cod
}

function truncate(c: Contexto): number {
  const o = ler(c.args, ['-s', '--size'])
  const t = lerTamanho(o.valor('-s', '--size') ?? '')
  if (t === null) { c.err("truncate: you must specify either '--size' or '--reference'\n"); return 1 }
  if (!o.resto.length) { c.err('truncate: missing file operand\n'); return 1 }
  for (const a of o.resto) {
    const real = c.srv.resolver(c.sessao, a)
    const n = c.srv.no(real, c.sessao)
    if (n?.tipo === 'dir') { c.err(`truncate: cannot open '${a}' for writing: Is a directory\n`); return 1 }
    if (!n) { if (c.srv.no(fs.paiDe(real))?.tipo !== 'dir') { c.err(`truncate: cannot open '${a}' for writing: ${FALTA}\n`); return 1 } c.srv.gravar(real, ''); continue }
    if (t === 0) c.srv.gravar(real, '')
    else if (t < n.tamanho) { n.tamanho = t; if (n.conteudo) n.conteudo = n.conteudo.slice(0, t) }
    // Aumentar cria um arquivo esparso: o tamanho aparente sobe, o disco não muda.
  }
  c.srv.medirDisco()
  return 0
}

function* find(c: Contexto): Passos {
  const a = [...c.args]
  const bases: string[] = []
  while (a.length && !a[0]!.startsWith('-') && a[0] !== '!') bases.push(a.shift()!)
  if (!bases.length) bases.push('.')
  let max = Infinity
  let apaga = false
  let exec: string[] | null = null
  let junto = false
  let podaProc = false
  const filtros: ((nome: string, n: No, real: string) => boolean)[] = []
  while (a.length) {
    const p = a.shift()!
    if (p === '-name' || p === '-iname') { const r = curinga(a.shift() ?? ''); const re = p === '-iname' ? new RegExp(r, 'i') : r; filtros.push((x) => re.test(x)) } else if (p === '-path') { const r = new RegExp((a.shift() ?? '').replace(/[.]/g, '\\.').replace(/\*/g, '.*')); filtros.push((_x, _n, real) => r.test(real)) } else if (p === '-type') { const t = a.shift() === 'd' ? 'dir' : 'arq'; filtros.push((_x, n) => n.tipo === t) } else if (p === '-maxdepth') max = Number(a.shift())
    else if (p === '-xdev' || p === '-mount') podaProc = true
    else if (p === '-size') {
      const m = /^([+-]?)(\d+)([ckMG]?)$/.exec(a.shift() ?? '')
      if (!m) { c.err('find: Invalid argument to -size\n'); return 1 }
      const un = { c: 1, k: 1024, M: MB, G: 1024 * MB, '': 512 }[m[3] as 'c']!
      filtros.push((_x, n) => { if (n.tipo !== 'arq') return false; const b = Math.ceil(n.tamanho / un); return m[1] === '+' ? b > Number(m[2]) : m[1] === '-' ? b < Number(m[2]) : b === Number(m[2]) })
    } else if (p === '-mtime' || p === '-mmin') {
      const v = a.shift() ?? ''
      const un = p === '-mtime' ? 86400 : 60
      filtros.push((_x, n) => { const d = Math.floor((c.srv.estado.agora - n.mtime) / un); const k = Math.abs(Number(v)); return v.startsWith('+') ? d > k : v.startsWith('-') ? d < k : d === k })
    } else if (p === '-delete') apaga = true
    else if (p === '-print') { /* é o padrão */ } else if (p === '-exec') { exec = []; while (a.length && a[0] !== ';' && a[0] !== '+') exec.push(a.shift()!); junto = a.shift() === '+' } else { c.err(`find: unknown predicate \`${p}'\n`); return 1 }
  }
  const achados: [string, string][] = []
  let cod = 0
  for (const b of bases) {
    const real = c.srv.resolver(c.sessao, b)
    const n = c.srv.no(real, c.sessao)
    if (!n) { c.err(`find: '${b}': ${FALTA}\n`); cod = 1; continue }
    if (fs.normalizar(b, c.sessao.cwd) === '/' && !podaProc) { c.ocupar(0.8, 0.6); yield 2 }
    for (const [k, x] of fs.percorrer(n, real)) {
      const rel = k === real ? '' : k.slice(real === '/' ? 1 : real.length + 1)
      if ((rel ? rel.split('/').length : 0) > max) continue
      if (filtros.every((f) => f(fs.nomeDe(k) || '/', x, k))) achados.push([rel ? fs.juntar(b.replace(/(.)\/$/, '$1'), rel) : b, k])
    }
  }
  if (exec) {
    const ex: string[] = exec
    for (const g of junto ? [achados.map((x) => x[0])] : achados.map((x) => [x[0]])) if (g.length) cod ||= yield* c.rodar(ex.flatMap((x) => (x === '{}' ? g : [x])))
  } else if (apaga) for (const [, k] of achados.reverse()) { const n = c.srv.no(k); if (n && (n.tipo === 'arq' || !Object.keys(n.filhos).length)) c.srv.apagar(k) } else c.out(juntarLinhas(achados.map((x) => x[0])))
  return cod
}

function sed(c: Contexto): number {
  const o = ler(c.args, ['-e'])
  const resto = [...o.resto]
  const prog = o.valor('-e') ?? resto.shift()
  const m = /^(?:(\d+|\$)(?:,(\d+|\$))?|\/((?:[^/\\]|\\.)*)\/)?\s*(?:([dp])|s(.)(.*))$/s.exec(prog ?? '')
  if (!m) { c.err('plantão: este sed só conhece `s/a/b/g`, `Nd`, `Np` e `/texto/d`\n'); return 1 }
  let troca: ((l: string) => string) | null = null
  if (m[5]) {
    const sep = m[5]
    const ps = m[6]!.split(new RegExp(`(?<!\\\\)${sep.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`))
    if (ps.length !== 3) { c.err("sed: -e expression #1: unterminated `s' command\n"); return 1 }
    const re = new RegExp(expressao(ps[0]!.replaceAll(`\\${sep}`, sep), o.tem('-E', '-r'), false, ps[2]!.includes('i') || ps[2]!.includes('I')), `${ps[2]!.toLowerCase().includes('i') ? 'i' : ''}${ps[2]!.includes('g') ? 'g' : ''}`)
    const por = ps[1]!.replaceAll(`\\${sep}`, sep).replace(/\$/g, '$$$$').replace(/\\(\d)/g, '$$$1').replace(/(?<!\\)&/g, '$$&').replaceAll('\\&', '&')
    troca = (l) => l.replace(re, por)
  }
  const faz = (t: string) => {
    const l = linhas(t)
    const lim = (x?: string) => (x === '$' ? l.length : Number(x))
    const r: string[] = []
    l.forEach((x, i) => {
      const n = i + 1
      const no = m[3] !== undefined ? expressao(m[3], false, false, false).test(x) : m[1] ? (m[2] ? n >= lim(m[1]) && n <= lim(m[2]) : n === lim(m[1])) : true
      const y = no && troca ? troca(x) : x
      if (!(m[4] === 'd' && no) && !o.tem('-n')) r.push(y)
      if (m[4] === 'p' && no) r.push(y)
    })
    return juntarLinhas(r)
  }
  if (!o.tem('-i')) { for (const x of abrir(c, resto)) c.out(faz(x.texto)); return 0 }
  for (const x of abrir(c, resto)) c.srv.gravar(c.srv.resolver(c.sessao, x.nome), faz(x.texto))
  return 0
}

/** Só o pedaço do awk que se usa no plantão: filtro simples e `print` de colunas. */
function awk(c: Contexto): number {
  const o = ler(c.args, ['-F', '-v'])
  const [prog = '', ...arqs] = o.resto
  const m = /^\s*([^{]*?)\s*(?:\{\s*print\s*([^}]*)\})?\s*$/.exec(prog)
  if (!m || (!m[1] && m[2] === undefined)) { c.err('plantão: este awk só conhece `filtro {print $1, $2}`\n'); return 1 }
  const sep = o.valor('-F')
  const campo = (f: string[], l: string, nr: number, e: string): string => {
    const s = e.trim()
    if (s === '$0') return l
    if (s === '$NF') return f.at(-1) ?? ''
    if (s === 'NR') return String(nr)
    if (s === 'NF') return String(f.length)
    const d = /^\$(\d+)$/.exec(s)
    return d ? (f[Number(d[1]) - 1] ?? '') : s.replace(/^"|"$/g, '')
  }
  const passa = (f: string[], l: string, nr: number): boolean => {
    if (!m[1]) return true
    const re = /^(\S+\s*~\s*)?\/(.*)\/$/.exec(m[1])
    if (re) return new RegExp(re[2]!).test(re[1] ? campo(f, l, nr, re[1].replace('~', '')) : l)
    const cmp = /^(\S+?)\s*(==|!=|>=|<=|>|<)\s*(.+)$/.exec(m[1])
    if (!cmp) return false
    const [a, b] = [campo(f, l, nr, cmp[1]!), campo(f, l, nr, cmp[3]!)]
    const num = !Number.isNaN(parseFloat(a)) && !Number.isNaN(Number(b))
    const [x, y] = num ? [parseFloat(a), Number(b)] : [a, b]
    return { '==': x === y, '!=': x !== y, '>': x > y, '<': x < y, '>=': x >= y, '<=': x <= y }[cmp[2]!]!
  }
  for (const x of abrir(c, arqs)) linhas(x.texto).forEach((l, i) => {
    const f = sep ? l.split(sep) : l.trim().split(/\s+/)
    if (passa(f, l, i + 1)) c.out(`${(m[2] || '$0').split(',').map((e) => (e.match(/"[^"]*"|\S+/g) ?? []).map((y) => campo(f, l, i + 1, y)).join('')).join(' ')}\n`)
  })
  return 0
}

function sort(c: Contexto): number {
  const o = ler(c.args, ['-k', '-t'])
  const k = parseInt(o.valor('-k') ?? '0')
  const un: Record<string, number> = { K: 1, M: 2, G: 3, T: 4 }
  const chave = (l: string) => (k ? (o.valor('-t') ? l.split(o.valor('-t')!) : l.trim().split(/\s+/)).slice(k - 1).join(' ') : l.trimStart())
  const num = (l: string) => { const m = /^(-?[\d.]+)\s*([KMGT]?)/i.exec(chave(l)); return m ? Number(m[1]) * (o.tem('-h') ? 1024 ** (un[m[2]!.toUpperCase()] ?? 0) : 1) : 0 }
  const modoNum = o.tem('-n', '-h', '-g') || /n|h/.test(o.valor('-k') ?? '')
  let l = abrir(c, o.resto).flatMap((x) => linhas(x.texto))
  l = l.sort((a, b) => (modoNum ? num(a) - num(b) : chave(a) < chave(b) ? -1 : chave(a) > chave(b) ? 1 : 0))
  if (o.tem('-r') || /r/.test(o.valor('-k') ?? '')) l.reverse()
  if (o.tem('-u')) l = [...new Set(l)]
  c.out(juntarLinhas(l))
  return 0
}

function* xargs(c: Contexto): Passos {
  const o = ler(c.args, ['-n', '-I', '-P', '-d'], { param: true })
  const itens = (c.entrada ?? '').split(o.tem('-I') ? '\n' : /\s+/).filter(Boolean)
  const cmd = o.resto.length ? o.resto : ['echo']
  if (!itens.length) return o.tem('-r', '--no-run-if-empty') || o.tem('-I') ? 0 : yield* c.rodar(cmd, '')
  const troca = o.valor('-I')
  const n = troca ? 1 : Number(o.valor('-n') ?? itens.length)
  let cod = 0
  for (let i = 0; i < itens.length; i += n) {
    const g = itens.slice(i, i + n)
    const r = yield* c.rodar(troca ? cmd.map((x) => x.replaceAll(troca, g[0]!)) : [...cmd, ...g], '')
    if (r) cod = 123
  }
  return cod
}

/** `zcat`, `gunzip -c`, `gzip -t` e `gzip -l`: ler um .gz sem tirar do lugar. */
function* abrirGz(c: Contexto, o: ReturnType<typeof ler>): Passos {
  let cod = 0
  if (c.nome === 'gunzip' && !o.tem('-c', '-t')) { c.err('plantão: use `gunzip -c` ou `zcat`, que não mexem no original\n'); return 1 }
  if (o.tem('-l')) c.out('         compressed        uncompressed  ratio uncompressed_name\n')
  for (const x of o.resto) {
    const n = c.srv.no(c.srv.resolver(c.sessao, x), c.sessao)
    if (n?.tipo !== 'arq') { c.err(`gzip: ${x}: ${n ? 'Is a directory' : FALTA}\n`); cod = 1; continue }
    if (!x.endsWith('.gz')) { c.err(`gzip: ${x}: not in gzip format\n`); cod = 1; continue }
    const texto = n.conteudo ?? ''
    const dentro = n.tamanho <= 20 ? 0 : Math.round(n.tamanho / 0.22)
    if (o.tem('-l')) { c.out(`${String(n.tamanho).padStart(19)} ${String(dentro).padStart(19)} ${dentro ? ' 78.0%' : '  0.0%'} ${x.slice(0, -3)}\n`); continue }
    if (n.tamanho > 50 * MB) { c.ocupar(0.9, 0.1); yield o.tem('-t') ? 3 : c.tty ? 1 : 6 }
    if (!o.tem('-t')) { c.out(texto); c.volume(dentro); if (c.tty && dentro > MB) c.err(`plantão: são ${humano(dentro)} de texto; mostrei só o começo e o fim\n`) }
    if (texto && !texto.includes(FIM_DO_DUMP) && texto.startsWith('--\n-- PostgreSQL')) { c.err(`\ngzip: ${x}: unexpected end of file\n`); cod = 1 }
  }
  return cod
}

/** `diff` e `cmp`: linha a linha, pela maior sequência em comum. */
function diff(c: Contexto): number {
  const o = ler(c.args)
  if (o.resto.length !== 2) { c.err(`${c.nome}: missing operand\n`); return 2 }
  const [a, b] = abrir(c, o.resto) as ({ nome: string; texto: string } | undefined)[]
  if (!a || !b) return 2
  if (a.texto === b.texto) return 0
  if (c.nome === 'cmp') { if (!o.tem('-s')) { let i = 0; while (a.texto[i] === b.texto[i]) i++; c.out(`${a.nome} ${b.nome} differ: byte ${i + 1}, line ${a.texto.slice(0, i).split('\n').length}\n`) } return 1 }
  const x = linhas(a.texto)
  const y = linhas(b.texto)
  const t = Array.from({ length: x.length + 1 }, () => new Array<number>(y.length + 1).fill(0))
  for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--) t[i]![j] = x[i] === y[j] ? t[i + 1]![j + 1]! + 1 : Math.max(t[i + 1]![j]!, t[i]![j + 1]!)
  const faixa = (p: number, n: number) => (n > 1 ? `${p + 1},${p + n}` : String(p + n))
  for (let i = 0, j = 0; i < x.length || j < y.length;) {
    if (i < x.length && j < y.length && x[i] === y[j]) { i++; j++; continue }
    const i0 = i
    const j0 = j
    while ((i < x.length || j < y.length) && !(i < x.length && j < y.length && x[i] === y[j])) { if (j >= y.length || (i < x.length && t[i + 1]![j]! >= t[i]![j + 1]!)) i++; else j++ }
    const s = i - i0
    const e = j - j0
    c.out(`${faixa(i0, s)}${s && e ? 'c' : s ? 'd' : 'a'}${faixa(j0, e)}\n${x.slice(i0, i).map((l) => `< ${l}\n`).join('')}${s && e ? '---\n' : ''}${y.slice(j0, j).map((l) => `> ${l}\n`).join('')}`)
  }
  return 1
}

const O = { h: { v: '-h', d: 'tamanhos fáceis de ler' } }

export const ARQUIVOS: DefComando[] = [
  { nome: 'df', grupo: 'maquina', resumo: 'quanto disco sobra', opcoes: [O.h, { v: '-i', d: 'quantidade de arquivos, em vez de tamanho' }], faz: df },
  { nome: 'du', grupo: 'arquivos', resumo: 'quanto cada pasta ocupa', args: ['caminho'], opcoes: [{ v: '-sh', d: 'só o total de cada uma, fácil de ler' }, { v: '-h', d: 'tamanhos fáceis de ler' }, { v: '-d 1', d: 'desce só um nível' }], faz: du },
  { nome: 'ls', grupo: 'arquivos', resumo: 'lista uma pasta', args: ['caminho'], opcoes: [{ v: '-lh', d: 'com tamanho e data' }, { v: '-lhS', d: 'do maior para o menor' }, { v: '-a', d: 'mostra os escondidos' }], faz: ls },
  { nome: 'cd', grupo: 'arquivos', resumo: 'entra numa pasta', args: ['caminho'], faz(c) {
    const a = c.args[0] ?? '/root'
    const n = c.srv.no(c.srv.resolver(c.sessao, a), c.sessao)
    if (n?.tipo !== 'dir') { c.err(`bash: cd: ${a}: ${n ? 'Not a directory' : FALTA}\n`); return 1 }
    c.sessao.cwd = fs.normalizar(a.replace(/^~/, '/root'), c.sessao.cwd)
    return 0
  } },
  { nome: 'pwd', grupo: 'arquivos', resumo: 'em que pasta estou', faz(c) { c.out(`${c.sessao.cwd}\n`); return 0 } },
  { nome: 'cat', grupo: 'arquivos', resumo: 'mostra um arquivo inteiro', args: ['caminho'], faz: cat },
  { nome: 'less', grupo: 'arquivos', resumo: 'mostra um arquivo', args: ['caminho'], faz: cat },
  { nome: 'more', grupo: 'outros', resumo: 'mostra um arquivo', args: ['caminho'], faz: cat },
  { nome: 'tail', grupo: 'registros', resumo: 'o fim de um arquivo', args: ['caminho'], opcoes: [{ v: '-n 20', d: 'as últimas 20 linhas' }, { v: '-f', d: 'acompanha ao vivo' }], faz: tail },
  { nome: 'head', grupo: 'registros', resumo: 'o começo de um arquivo', args: ['caminho'], opcoes: [{ v: '-n 20', d: 'as primeiras 20 linhas' }], faz: tail },
  { nome: 'grep', grupo: 'registros', resumo: 'procura um texto', args: ['texto', 'caminho'], opcoes: [{ v: '-i', d: 'ignora maiúsculas' }, { v: '-r', d: 'desce nas pastas' }, { v: '-v', d: 'só o que não tem o texto' }, { v: '-c', d: 'só conta' }], faz: grep },
  { nome: 'egrep', grupo: 'outros', resumo: 'grep -E', args: ['texto', 'caminho'], faz: grep },
  { nome: 'find', grupo: 'arquivos', resumo: 'acha arquivos por nome ou tamanho', args: ['caminho'], opcoes: [{ v: '-size +500M', d: 'maiores que 500 MB' }, { v: '-type f', d: 'só arquivos' }, { v: '-name', d: 'pelo nome', arg: 'texto' }], faz: find },
  { nome: 'rm', grupo: 'agir', mexe: true, resumo: 'apaga, sem lixeira', args: ['caminho'], opcoes: [{ v: '-r', d: 'pastas inteiras' }, { v: '-f', d: 'sem reclamar' }], faz: rm },
  { nome: 'mv', grupo: 'agir', mexe: true, resumo: 'move ou renomeia', args: ['caminho', 'caminho'], faz: mvcp },
  { nome: 'cp', grupo: 'arquivos', resumo: 'copia', args: ['caminho', 'caminho'], opcoes: [{ v: '-r', d: 'pastas inteiras' }], faz: mvcp },
  { nome: 'truncate', grupo: 'agir', mexe: true, resumo: 'encurta um arquivo sem apagar', args: ['caminho'], opcoes: [{ v: '-s 0', d: 'esvazia' }], faz: truncate },
  { nome: 'mkdir', grupo: 'arquivos', resumo: 'cria uma pasta', args: ['caminho'], opcoes: [{ v: '-p', d: 'cria o caminho todo' }], faz(c) {
    const o = ler(c.args)
    for (const a of o.resto) {
      const r = c.srv.resolver(c.sessao, a)
      if (c.srv.no(r)) { if (!o.tem('-p')) { c.err(`mkdir: cannot create directory '${a}': File exists\n`); return 1 } } else if (!o.tem('-p') && !c.srv.no(fs.paiDe(r))) { c.err(`mkdir: cannot create directory '${a}': ${FALTA}\n`); return 1 } else if (c.srv.livre < 4096) { c.err(`mkdir: cannot create directory '${a}': No space left on device\n`); return 1 } else fs.garantirPasta(c.srv.estado, r)
    }
    return 0
  } },
  { nome: 'touch', grupo: 'arquivos', resumo: 'cria um arquivo vazio', args: ['caminho'], faz(c) {
    for (const a of c.args) { const r = c.srv.resolver(c.sessao, a); const n = c.srv.no(r); if (n) n.mtime = c.srv.estado.agora; else if (!c.srv.no(fs.paiDe(r))) { c.err(`touch: cannot touch '${a}': ${FALTA}\n`); return 1 } else if (c.srv.livre < 1) { c.err(`touch: cannot touch '${a}': No space left on device\n`); return 1 } else c.srv.gravar(r, '') }
    return 0
  } },
  { nome: 'chmod', grupo: 'arquivos', resumo: 'muda a permissão', opcoes: [{ v: '-x', d: 'tira a permissão de executar' }, { v: '+x', d: 'permite executar' }], args: ['caminho'], faz(c) {
    const [m = '', ...arqs] = c.args
    const x = /^[ugoa]*\+\w*x/.test(m) ? true : /^[ugoa]*-\w*x/.test(m) ? false : /^0?\d{3}$/.test(m) ? Number(m.at(-3)) % 2 === 1 : null
    for (const a of arqs) { const r = c.srv.resolver(c.sessao, a); const n = c.srv.no(r); if (!n) { c.err(`chmod: cannot access '${a}': ${FALTA}\n`); return 1 } if (n.tipo === 'arq' && x !== null) { n.executavel = x; if (c.srv.fato(`arquivo:${r}`)) c.srv.evento('neutro', `arquivo:${r}`, `${r} mudou de permissão`, [c.srv.causa]) } }
    return arqs.length ? 0 : 1
  } },
  { nome: 'stat', grupo: 'outros', resumo: 'detalhes de um arquivo', args: ['caminho'], faz(c) {
    for (const a of ler(c.args).resto) { const n = c.srv.no(c.srv.resolver(c.sessao, a), c.sessao); if (!n) { c.err(`stat: cannot statx '${a}': ${FALTA}\n`); return 1 } c.out(`  File: ${a}\n  Size: ${n.tipo === 'arq' ? n.tamanho : 4096}\tInode: ${n.inode}\t${n.tipo === 'dir' ? 'directory' : 'regular file'}\nModify: ${dataLs(n.mtime)}\n`) }
    return 0
  } },
  { nome: 'sed', grupo: 'agir', mexe: true, resumo: 'troca texto num arquivo', args: ['texto', 'caminho'], opcoes: [{ v: '-i', d: 'grava no próprio arquivo' }], faz: sed },
  { nome: 'awk', grupo: 'outros', resumo: 'separa colunas', args: ['texto'], faz: awk },
  { nome: 'sort', grupo: 'outros', resumo: 'ordena linhas', opcoes: [{ v: '-h', d: 'entende 10K, 2G' }, { v: '-n', d: 'por número' }, { v: '-r', d: 'ao contrário' }], faz: sort },
  { nome: 'uniq', grupo: 'outros', resumo: 'junta linhas repetidas', opcoes: [{ v: '-c', d: 'conta as repetidas' }], faz(c) {
    const o = ler(c.args)
    const r: [string, number][] = []
    for (const l of abrir(c, o.resto).flatMap((x) => linhas(x.texto))) { const u = r.at(-1); if (u?.[0] === l) u[1]++; else r.push([l, 1]) }
    c.out(juntarLinhas(r.map(([l, n]) => (o.tem('-c') ? `${String(n).padStart(7)} ${l}` : l))))
    return 0
  } },
  { nome: 'wc', grupo: 'outros', resumo: 'conta linhas', args: ['caminho'], opcoes: [{ v: '-l', d: 'só as linhas' }], faz(c) {
    const o = ler(c.args)
    for (const x of abrir(c, o.resto)) { const l = (x.texto.match(/\n/g) ?? []).length; c.out(`${o.tem('-l') ? l : `${l} ${x.texto.split(/\s+/).filter(Boolean).length} ${x.texto.length}`}${x.nome === '-' ? '' : ` ${x.nome}`}\n`) }
    return 0
  } },
  { nome: 'cut', grupo: 'outros', resumo: 'corta colunas', opcoes: [{ v: '-d', d: 'separador', arg: 'texto' }, { v: '-f', d: 'coluna', arg: 'texto' }], faz(c) {
    const o = ler(c.args, ['-d', '-f', '-c'])
    const [a, b] = (o.valor('-f', '-c') ?? '1').split('-').map(Number) as [number, number?]
    const intervalo = (o.valor('-f', '-c') ?? '').includes('-')
    for (const x of abrir(c, o.resto)) for (const l of linhas(x.texto)) {
      const s = o.tem('-c') ? '' : (o.valor('-d') ?? '\t')
      c.out(`${l.split(s).slice(a - 1, intervalo ? b || undefined : a).join(s)}\n`)
    }
    return 0
  } },
  { nome: 'tr', grupo: 'outros', resumo: 'troca caracteres', faz(c) {
    const o = ler(c.args)
    const un = (s = '') => s.replace(/\\0/g, '\0').replace(/\\n/g, '\n').replace(/\\t/g, '\t')
    const [a, b] = [un(o.resto[0]), un(o.resto[1])]
    c.out([...(c.entrada ?? '')].map((x) => { const i = a.indexOf(x); return i < 0 ? x : o.tem('-d') ? '' : (b[i] ?? b.at(-1) ?? '') }).join(''))
    return 0
  } },
  { nome: 'tee', grupo: 'outros', resumo: 'grava e mostra', args: ['caminho'], opcoes: [{ v: '-a', d: 'soma no fim' }], faz(c) {
    const o = ler(c.args)
    c.out(c.entrada ?? '')
    for (const a of o.resto) if (!c.srv.gravar(c.srv.resolver(c.sessao, a), c.entrada ?? '', { somar: o.tem('-a') })) { c.err(`tee: ${a}: No space left on device\n`); return 1 }
    return 0
  } },
  { nome: 'xargs', grupo: 'outros', resumo: 'passa a entrada como argumentos', args: ['comando'], faz: xargs },
  { nome: 'gzip', grupo: 'arquivos', resumo: 'comprime, ou confere um .gz', args: ['caminho'], opcoes: [{ v: '-t', d: 'só confere se está inteiro' }, { v: '-l', d: 'tamanho com e sem compressão' }], *faz(c) {
    const o = ler(c.args)
    if (o.tem('-t', '-l', '-d', '-c') || c.nome !== 'gzip') return yield* abrirGz(c, o)
    const a = ler(c.args).resto
    if (!a.length) { c.out(c.entrada ?? ''); c.volume(20 + Math.round(c.volumeEntrada * 0.22)); return 0 }
    for (const x of a) {
      const r = c.srv.resolver(c.sessao, x)
      const n = c.srv.no(r)
      if (n?.tipo !== 'arq') { c.err(`gzip: ${x}: ${FALTA}\n`); return 1 }
      const t = Math.round(n.tamanho * 0.12)
      if (t > c.srv.livre) { c.err(`gzip: ${x}.gz: No space left on device\n`); return 1 }
      c.ocupar(1, 0.1); yield Math.max(1, Math.min(40, Math.round(n.tamanho / (150 * MB))))
      c.srv.gravar(`${r}.gz`, '', { volume: t })
      c.srv.apagar(r)
    }
    return 0
  } },
  { nome: 'zcat', grupo: 'arquivos', resumo: 'mostra um .gz sem descomprimir no disco', args: ['caminho'], *faz(c) { return yield* abrirGz(c, ler(c.args)) } },
  { nome: 'gunzip', grupo: 'outros', resumo: 'descomprime', args: ['caminho'], *faz(c) { return yield* abrirGz(c, ler(c.args)) } },
  { nome: 'diff', grupo: 'arquivos', resumo: 'o que muda entre dois arquivos', args: ['caminho', 'caminho'], faz: diff },
  { nome: 'cmp', grupo: 'outros', resumo: 'dois arquivos são iguais?', args: ['caminho', 'caminho'], faz: diff },
]
