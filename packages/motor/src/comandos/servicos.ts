/**
 * Programas de cada serviço: o banco (`psql`, `pg_dump`), o proxy (`nginx`) e
 * os certificados (`openssl`, `certbot`).
 */
import * as fs from '../arquivos.ts'
import type { Passos } from '../servidor.ts'
import type { Contexto } from '../shell/interprete.ts'
import type { Conteiner } from '../tipos.ts'
import { GB } from '../tipos.ts'
import { dataIso, dataTls, dump, escreverCertificado, FIM_DO_DUMP, lerCertificado } from '../util.ts'
import { type DefComando, ler } from './comum.ts'

const TABELAS = '/base/16384/tabelas'
const PEDIDOS = 48212

const meu = (c: Contexto) => c.srv.estado.conteineres.find((x) => x.id === c.sessao.conteiner)
function banco(c: Contexto): Conteiner | null {
  const k = meu(c)
  if (k?.def.programa.nome === 'postgres') return k
  c.err(`sh: ${c.nome}: not found\n`)
  return null
}
const tabelasDe = (k: Conteiner) => `${k.def.montagens![0]!.origem}${TABELAS}`

/** Quantos pedidos há no banco: o arquivo de tabelas guarda isso em texto depois de uma restauração. */
function conteudo(c: Contexto, k: Conteiner): { pedidos: number; ate: string; inteiro: boolean } | null {
  const n = c.srv.no(tabelasDe(k))
  if (n?.tipo !== 'arq') return null
  const m = /^(completo|parcial) pedidos=(\d+) ate=(\S+)/.exec(n.conteudo ?? '')
  return m ? { pedidos: Number(m[2]), ate: m[3]!, inteiro: m[1] === 'completo' } : { pedidos: PEDIDOS, ate: dataIso(c.srv.estado.agora), inteiro: true }
}
const SEM_SOCKET = (c: Contexto) => { c.err(`${c.nome}: error: connection to server on socket "/var/run/postgresql/.s.PGSQL.5432" failed: No such file or directory\n`); return 2 }

function* pgDump(c: Contexto): Passos {
  const k = banco(c)
  if (!k) return 127
  if (!k.pronto) return SEM_SOCKET(c)
  const x = conteudo(c, k)
  const n = c.srv.no(tabelasDe(k))
  c.ocupar(0.6, 0.2, 30)
  yield x ? 20 : 1
  c.out(dump(x?.pedidos ?? null, x?.ate ?? ''))
  c.volume(Math.round((n ? fs.tamanhoDe(n) : 0) * 0.65))
  return 0
}

function* psql(c: Contexto): Passos {
  const k = banco(c)
  if (!k) return 127
  if (!k.pronto) return SEM_SOCKET(c)
  const o = ler(c.args, ['-U', '-d', '-c', '-h'])
  const tab = tabelasDe(k)
  const tem = conteudo(c, k)
  const q = o.valor('-c')
  if (q !== undefined) {
    if (/^\s*(\\dt|\\d)\s*$/.test(q)) { c.out(tem ? ' Schema |   Name   | Type  | Owner\n--------+----------+-------+-------\n public | pedidos  | table | loja\n public | produtos | table | loja\n(2 rows)\n' : 'Did not find any relations.\n'); return 0 }
    const m = /^\s*select\s+(count\(\*\)|max\(\s*(?:id|criado)\s*\))\s+from\s+(pedidos)\s*;?\s*$/i.exec(q)
    if (!m) { c.err('plantão: este psql só conhece `\\dt`, `select count(*) from pedidos` e `select max(criado) from pedidos`, além de carregar uma cópia pela entrada\n'); return 1 }
    if (!tem) { c.err('ERROR:  relation "pedidos" does not exist\nLINE 1: select ... from pedidos\n'); return 1 }
    const conta = m[1]!.toLowerCase().startsWith('count')
    const v = conta || /id/.test(m[1]!) ? String(tem.pedidos) : tem.ate.replace('T', ' ')
    c.out(` ${(conta ? 'count' : 'max').padStart(v.length)} \n${'-'.repeat(v.length + 2)}\n ${v}\n(1 row)\n`)
    return 0
  }
  if (c.entrada === null) { c.err('plantão: sem modo interativo. Use `-c "select count(*) from pedidos"` ou mande uma cópia pela entrada.\n'); return 1 }
  const m = /^(\d+)\tc-\S+\t(\S+)$/m.exec(c.entrada)
  if (!m) return 0
  if (tem) { c.err('ERROR:  relation "produtos" already exists\nERROR:  relation "pedidos" already exists\nplantão: o banco já tem tabelas. Uma cópia só entra limpa num banco vazio.\n'); return 3 }
  const inteiro = c.entrada.includes(FIM_DO_DUMP)
  const bytes = Math.round((inteiro ? 2.8 : 1.1) * GB)
  if (bytes > c.srv.livre) { c.err('ERROR:  could not extend file "base/16384/16402": No space left on device\n'); return 3 }
  c.ocupar(0.7, 0.3, 40)
  yield 15
  c.out(`SET\nCREATE TABLE\nCREATE TABLE\n${inteiro ? `COPY 1182\nCOPY ${m[1]}\n` : ''}`)
  c.srv.gravar(tab, `${inteiro ? 'completo' : 'parcial'} pedidos=${m[1]} ate=${m[2]}\n`, { volume: bytes })
  if (!inteiro) { c.err('ERROR:  unexpected end of COPY data\n'); return 3 }
  return 0
}

function nginx(c: Contexto): number {
  const k = meu(c)
  if (k?.def.programa.nome !== 'nginx') { c.err('sh: nginx: not found\n'); return 127 }
  const o = ler(c.args, ['-s'])
  const n = k.def.tls ? c.srv.no(k.def.tls.arquivo) : null
  const ruim = k.def.tls && !(n?.tipo === 'arq' && lerCertificado(c.srv.lerArquivo(n)))
  if (o.tem('-v', '-V')) { c.err('nginx version: nginx/1.27.2\n'); return 0 }
  if (ruim) { c.err('nginx: [emerg] cannot load certificate "/etc/nginx/certs/fullchain.pem": PEM_read_bio_X509_AUX() failed\n'); if (o.tem('-t')) c.err('nginx: configuration file /etc/nginx/nginx.conf test failed\n'); return 1 }
  if (o.tem('-t')) { c.err('nginx: the configuration file /etc/nginx/nginx.conf syntax is ok\nnginx: configuration file /etc/nginx/nginx.conf test is successful\n'); return 0 }
  if (o.valor('-s') === 'reload') { if (k.def.tls) c.srv.lerTls(k); c.srv.registrar(k, '[notice] 1#1: signal 1 (SIGHUP) received, reconfiguring'); return 0 }
  if (['stop', 'quit'].includes(o.valor('-s') ?? '')) { const p = c.srv.estado.processos.find((x) => x.conteiner === k.id && x.principal); if (p) c.srv.sinalizar(p, 'QUIT'); return 0 }
  c.err('nginx: [emerg] bind() to 0.0.0.0:80 failed (98: Address already in use)\n')
  return 1
}

function openssl(c: Contexto): number {
  const [sub, ...a] = c.args
  if (sub === 's_client') {
    const alvo = a[a.indexOf('-connect') + 1] ?? ''
    const k = c.srv.conteiner(c.srv.def.rota[0]!)
    const host = alvo.split(':')[0]!
    if (!a.includes('-connect') || ![c.srv.def.dominio, 'localhost', '127.0.0.1'].includes(host) || k?.estado !== 'running' || !k.tls) { c.err(`connect:errno=111\n`); return 1 }
    const t = k.tls
    const venceu = c.srv.estado.agora >= t.ate
    c.out(`CONNECTED(00000003)\n---\nCertificate chain\n 0 s:CN = ${t.dominio}\n   v:NotBefore: ${dataTls(t.de)}; NotAfter: ${dataTls(t.ate)}\n---\nServer certificate\n${escreverCertificado(t.dominio, t.de, t.ate)}subject=CN = ${t.dominio}\n---\nVerify return code: ${venceu ? '10 (certificate has expired)' : '0 (ok)'}\n---\n`)
    return 0
  }
  if (sub !== 'x509') { c.err('plantão: deste openssl só há `x509` e `s_client`\n'); return 1 }
  const i = a.indexOf('-in')
  let texto = c.entrada ?? ''
  if (i >= 0) {
    const n = c.srv.no(c.srv.resolver(c.sessao, a[i + 1] ?? ''), c.sessao)
    if (n?.tipo !== 'arq') { c.err(`Could not open file or uri for loading certificate from ${a[i + 1] ?? ''}: No such file or directory\n`); return 1 }
    texto = c.srv.lerArquivo(n)
  }
  const x = lerCertificado(texto)
  if (!x) { c.err('Could not read certificate from <stdin>\nUnable to load certificate\n'); return 1 }
  if (a.includes('-text')) c.out(`Certificate:\n    Data:\n        Issuer: CN = ${x.emissor}\n        Validity\n            Not Before: ${dataTls(x.de)}\n            Not After : ${dataTls(x.ate)}\n        Subject: CN = ${x.dominio}\n`)
  if (a.includes('-subject')) c.out(`subject=CN = ${x.dominio}\n`)
  if (a.includes('-issuer')) c.out(`issuer=CN = ${x.emissor}\n`)
  if (a.includes('-startdate') || a.includes('-dates')) c.out(`notBefore=${dataTls(x.de)}\n`)
  if (a.includes('-enddate') || a.includes('-dates')) c.out(`notAfter=${dataTls(x.ate)}\n`)
  const j = a.indexOf('-checkend')
  if (j >= 0) { const vence = c.srv.estado.agora + Number(a[j + 1] ?? 0) >= x.ate; c.out(`Certificate will ${vence ? '' : 'not '}expire\n`); return vence ? 1 : 0 }
  if (!a.includes('-noout')) c.out(texto)
  return 0
}

function certbot(c: Contexto): number {
  const sub = c.args.find((x) => !x.startsWith('-'))
  const pasta = c.srv.no('/etc/letsencrypt/renewal')
  const nomes = pasta?.tipo === 'dir' ? Object.keys(pasta.filhos).filter((x) => x.endsWith('.conf')).map((x) => x.slice(0, -5)) : []
  const cert = (n: string) => { const f = c.srv.no(`/etc/letsencrypt/live/${n}/fullchain.pem`); return f?.tipo === 'arq' ? lerCertificado(c.srv.lerArquivo(f)) : null }
  const agora = c.srv.estado.agora
  const risco = '- - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - -\n'
  if (sub === 'certificates') {
    c.out(risco + (nomes.length ? 'Found the following certs:\n' : 'No certificates found.\n'))
    for (const n of nomes) { const x = cert(n); if (x) c.out(`  Certificate Name: ${n}\n    Domains: ${x.dominio} www.${x.dominio}\n    Expiry Date: ${dataIso(x.ate).replace('T', ' ')}+00:00 (${x.ate <= agora ? 'INVALID: EXPIRED' : `VALID: ${Math.floor((x.ate - agora) / 86400)} days`})\n    Certificate Path: /etc/letsencrypt/live/${n}/fullchain.pem\n`) }
    c.out(risco)
    return 0
  }
  if (sub === 'renew') { c.out(`${risco}The following certificates are not due for renewal yet:\n${nomes.map((n) => { const x = cert(n); return `  /etc/letsencrypt/live/${n}/fullchain.pem expires on ${x ? dataIso(x.ate).slice(0, 10) : '?'} (skipped)\n` }).join('')}No renewals were attempted.\n${risco}`); return 0 }
  c.err('plantão: deste certbot só há `certificates` e `renew`\n')
  return 1
}

export const SERVICOS: DefComando[] = [
  { nome: 'openssl', grupo: 'registros', resumo: 'lê um certificado', faz: openssl, sub: { x509: { resumo: 'o que está escrito num certificado', opcoes: [{ v: '-noout -dates', d: 'só as datas' }, { v: '-in', d: 'de qual arquivo', arg: 'caminho' }] }, s_client: { resumo: 'o certificado que o site entrega', opcoes: [{ v: '-connect loja.example:443', d: 'endereço do site' }] } } },
  { nome: 'certbot', grupo: 'registros', resumo: 'quem renova os certificados', faz: certbot, sub: { certificates: { resumo: 'lista os que ele cuida' }, renew: { resumo: 'renova os que estão para vencer' } } },
  { nome: 'nginx', grupo: 'outros', resumo: 'o proxy', faz: nginx },
  { nome: 'pg_isready', grupo: 'outros', resumo: 'o banco aceita conexão?', faz(c) { const k = banco(c); if (!k) return 127; c.out(`/var/run/postgresql:5432 - ${k.pronto ? 'accepting connections' : 'rejecting connections'}\n`); return k.pronto ? 0 : 1 } },
  { nome: 'pg_dump', grupo: 'outros', resumo: 'copia o banco', faz: pgDump },
  { nome: 'psql', grupo: 'outros', resumo: 'conversa com o banco', faz: psql },
]
