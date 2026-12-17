import * as fs from './arquivos.ts'
import type { Opcao, TipoArg, Uso } from './comandos/comum.ts'
import { acharComando, TODOS } from './comandos/registro.ts'
import type { Servidor } from './servidor.ts'
import { humano } from './util.ts'

export interface Sugestao {
  /** O que entra na linha no lugar do pedaço que está sendo digitado. */
  texto: string
  descricao: string
  tipo: 'comando' | 'sub' | 'opcao' | 'valor'
  mexe?: boolean
  /** Ainda cabe continuar colado (pasta): não põe espaço depois. */
  aberto?: boolean
}
export interface Sugestoes {
  /** Onde começa o pedaço que a sugestão substitui. */
  inicio: number
  itens: Sugestao[]
  /** A linha já faz sentido do jeito que está? */
  pronto: boolean
}

/**
 * O mesmo motor serve o Tab do computador e os botões do celular: dada uma linha
 * pela metade, diz o que pode vir agora.
 */
export function completar(srv: Servidor, linha: string): Sugestoes {
  // Só interessa o último comando da linha: depois de um cano, começa tudo de novo.
  const corte = /^(?:.*(?:\||;|&&))?/s.exec(linha)![0].length
  let trecho = linha.slice(corte)
  let base = corte
  const recuo = /^\s*(?:sudo\s+|watch\s+)?/.exec(trecho)![0].length
  base += recuo
  trecho = trecho.slice(recuo)
  const partes = trecho.split(/\s+/)
  const atual = partes.pop()!
  const inicio = base + trecho.length - atual.length
  const filtra = (l: Sugestao[]) => l.filter((x) => x.texto.startsWith(atual) && x.texto !== atual)

  if (!partes.length) {
    return { inicio, pronto: !!acharComando(atual) && !acharComando(atual)!.sub, itens: filtra(TODOS.filter((d) => atual || d.grupo !== 'outros').map((d) => ({ texto: d.nome, descricao: d.resumo, tipo: 'comando', mexe: d.mexe }))) }
  }
  let uso: Uso | undefined = acharComando(partes[0]!)
  if (!uso) return { inicio, itens: [], pronto: true }
  let i = 1
  while (uso.sub && partes[i] && uso.sub[partes[i]!]) uso = uso.sub[partes[i++]!]!
  if (uso.sub && i >= partes.length) return { inicio, pronto: false, itens: filtra(Object.entries(uso.sub).map(([k, v]) => ({ texto: k, descricao: v.resumo, tipo: 'sub', mexe: v.mexe }))) }

  const dados = partes.slice(i)
  const opcoes = uso.opcoes ?? []
  const pede = opcoes.find((o) => o.arg && o.v === dados.at(-1))
  if (pede) return { inicio, pronto: false, itens: filtra(Array.isArray(pede.arg) ? pede.arg.map((v) => ({ texto: v, descricao: '', tipo: 'valor' })) : valores(srv, pede.arg!, atual)) }

  const soltos = semOpcoes(dados, opcoes)
  const args = uso.args ?? []
  const tipo: TipoArg | undefined = args[Math.min(soltos.length, args.length - 1)]
  const cabe = soltos.length < args.length || ['caminho', 'conteiner', 'pid', 'imagem'].includes(args.at(-1) ?? '')
  const itens: Sugestao[] = []
  if (tipo && cabe) {
    let v = valores(srv, tipo, atual)
    if (tipo !== 'caminho') v = v.filter((x) => !soltos.includes(x.texto))
    itens.push(...v)
  }
  const usadas = new Set(dados)
  const ops: Sugestao[] = opcoes.filter((o) => !usadas.has(o.v.split(' ')[0]!)).map((o) => ({ texto: o.v, descricao: o.d, tipo: 'opcao' }))
  // Quem precisa de argumento mostra o argumento primeiro; quem não precisa, as opções.
  const f = filtra(atual.startsWith('-') ? ops : [...itens, ...ops])
  return { inicio, itens: f, pronto: soltos.length + (atual && !atual.startsWith('-') ? 1 : 0) >= (OPCIONAL.has(partes[0]!) ? 0 : args.length) && pronto(partes[0]!, dados, atual) }
}

const OPCIONAL = new Set(['ls', 'du', 'cd', 'find', 'grep'])
const pronto = (nome: string, dados: string[], atual: string) => (nome === 'truncate' ? dados.includes('-s') : nome === 'grep' ? dados.length + (atual ? 1 : 0) > 0 : nome === 'chmod' ? dados.length > 0 : true)

function semOpcoes(dados: string[], opcoes: Opcao[]): string[] {
  const r: string[] = []
  for (let i = 0; i < dados.length; i++) {
    const d = dados[i]!
    if (d.startsWith('-') || d.startsWith('+')) {
      const o = opcoes.find((x) => x.v === d || x.v.startsWith(`${d} `))
      if (o && (o.arg || o.v.includes(' '))) i++
    } else if (!opcoes.some((o) => o.v === d)) r.push(d)
  }
  return r
}

function valores(srv: Servidor, tipo: TipoArg, atual: string): Sugestao[] {
  const e = srv.estado
  const v = (texto: string, descricao = ''): Sugestao => ({ texto, descricao, tipo: 'valor' })
  switch (tipo) {
    case 'conteiner': return e.conteineres.map((c) => v(c.def.nome, { running: 'rodando', exited: 'parado', restarting: 'reiniciando', created: 'criado' }[c.estado]))
    case 'imagem': return e.imagens.map((i) => v(`${i.repositorio}:${i.etiqueta}`, humano(i.tamanho)))
    case 'servico': return e.servicos.map((s) => v(s.nome, s.descricao))
    case 'pid': {
      const s = srv.sessao.conteiner
      return (s ? srv.processosDe(s) : e.processos).filter((p) => p.pid !== 1).sort((a, b) => b.cpuTem - a.cpuTem).slice(0, 24).map((p) => v(String(s ? p.pidInterno : p.pid), `${p.nome}, ${(p.cpuTem * 100).toFixed(0)}% de CPU`))
    }
    case 'processo': return [...new Set([...e.processos].sort((a, b) => b.cpuTem - a.cpuTem).map((p) => p.nome))].filter((n) => !['systemd', 'bash', 'sshd'].includes(n)).map((n) => v(n, `${e.processos.filter((p) => p.nome === n).length} rodando`))
    case 'volume': { const n = srv.no('/var/lib/docker/volumes'); return n?.tipo === 'dir' ? Object.entries(n.filhos).map(([k, x]) => v(k, humano(fs.tamanhoDe(x)))) : [] }
    case 'endereco': return [v('localhost', 'o próprio servidor'), v(`https://${e.maquina.dominio}`, 'pelo endereço público')]
    case 'comando': return TODOS.filter((d) => d.grupo !== 'outros').map((d) => v(d.nome, d.resumo))
    case 'dentro': return [...(e.conteineres.some((c) => c.tls) ? [v('nginx -t', 'o proxy confere a configuração'), v('nginx -s reload', 'o proxy relê certificado e configuração')] : []), v('ps', 'processos lá dentro'), v('ls', 'arquivos'), v('cat', 'mostra um arquivo'), v('df', 'disco'), v('pkill', 'encerra pelo nome'), v('sh', 'abre um terminal lá dentro')]
    case 'texto': return ['erro', 'ERROR', 'fail'].map((x) => v(x, 'texto a procurar'))
    case 'caminho': {
      const corte = atual.lastIndexOf('/') + 1
      const pasta = atual.slice(0, corte)
      const no = srv.no(srv.resolver(srv.sessao, pasta || '.'), srv.sessao)
      const itens = no?.tipo === 'dir'
        ? Object.entries(no.filhos).filter(([k]) => !k.startsWith('.') || atual.slice(corte).startsWith('.')).map(([k, n]) => ({ t: n.tipo === 'dir' ? 0 : n.tamanho, s: { ...v(`${pasta}${k}${n.tipo === 'dir' ? '/' : ''}`, n.tipo === 'dir' ? 'pasta' : humano(n.tamanho)), aberto: n.tipo === 'dir' } })).map((x) => x.s)
        : []
      if (atual) return itens
      const atalhos = ['/', '/etc/cron.d/', '/etc/letsencrypt/', '/srv/', '/usr/local/bin/', '/var/log/', '/var/lib/docker/', '/var/backups/', '/tmp/'].filter((p) => srv.no(srv.resolver(srv.sessao, p), srv.sessao)).map((p) => ({ ...v(p, 'pasta'), aberto: true }))
      return [...itens, ...atalhos]
    }
  }
}
