import { dump } from 'plantao-motor'
import type { DefConteiner, DefServidor, SementeArquivo } from 'plantao-motor'

/**
 * Uma loja pequena num servidor só: proxy, site, banco e uma fila de pedidos.
 * É inventada. As fases partem dela e mudam o que precisam.
 */
export const PEDIDOS = '/srv/loja/fila/pendentes'
export const VOLUME_BANCO = '/var/lib/docker/volumes/loja_banco/_data'

export const COMPOSE = `name: loja
services:
  proxy:
    image: nginx:1.27-alpine
    ports: ["80:80"]
    restart: unless-stopped
  web:
    image: loja-web:3.8.2
    command: node servidor.js
    restart: unless-stopped
  fila:
    image: loja-web:3.8.2
    command: node fila.js
    volumes: ["./fila:/app/fila"]
    restart: unless-stopped
  banco:
    image: postgres:16-alpine
    volumes: ["banco:/var/lib/postgresql/data"]
    restart: on-failure:8
volumes:
  banco:
`

export function banco(): DefConteiner {
  return {
    nome: 'banco', imagem: 'postgres:16-alpine', politica: { nome: 'on-failure', maximo: 8 }, portas: ['5432/tcp'],
    montagens: [{ origem: VOLUME_BANCO, destino: '/var/lib/postgresql/data', volume: 'loja_banco' }],
    programa: {
      comando: 'postgres', nome: 'postgres', usuario: '70', cpu: 0.12, memMb: 164, partida: 2,
      filhos: [
        { comando: 'postgres: checkpointer', nome: 'postgres', cpu: 0.01, memMb: 22 },
        { comando: 'postgres: walwriter', nome: 'postgres', cpu: 0.01, memMb: 12 },
        { comando: 'postgres: loja loja 172.18.0.4(51822) idle', nome: 'postgres', cpu: 0.03, memMb: 31 },
      ],
      aoSubir: ['LOG:  starting PostgreSQL 16.4 on x86_64-pc-linux-musl, compiled by gcc (Alpine 13.2.1), 64-bit', 'LOG:  listening on IPv4 address "0.0.0.0", port 5432'],
      aoFicarPronto: ['LOG:  database system is ready to accept connections'],
      aoParar: ['LOG:  received fast shutdown request', 'LOG:  database system is shut down'],
      precisa: [
        { de: { arquivo: `${VOLUME_BANCO}/PG_VERSION`, existe: true }, senao: 'morre', porque: 'a pasta de dados sumiu', registro: ['Error: Database is uninitialized and superuser password is not specified.'] },
        { de: { disco: { livreMb: 16 } }, senao: 'morre', porque: 'não conseguiu gravar no disco', registro: ['PANIC:  could not write to file "pg_wal/xlogtemp.31": No space left on device', 'FATAL:  could not write lock file "postmaster.pid": No space left on device', 'LOG:  database system is shut down'] },
      ],
      falas: [{ cada: 300, texto: 'LOG:  checkpoint complete: wrote 41 buffers (0.3%); 0 WAL file(s) added, 0 removed, 1 recycled' }],
    },
  }
}

export function web(): DefConteiner {
  return {
    nome: 'web', imagem: 'loja-web:3.8.2', politica: { nome: 'unless-stopped' }, portas: ['3000/tcp'], temSaude: true,
    arquivos: { '/app/servidor.js': "import { abrir } from './app.js'\nabrir(3000)\n", '/app/package.json': '{ "name": "loja-web", "version": "3.8.2" }\n' },
    programa: {
      comando: 'node servidor.js', nome: 'node', usuario: 'node', cpu: 0.34, memMb: 212, partida: 4,
      aoSubir: ['> loja-web@3.8.2 start'], aoFicarPronto: ['ouvindo na porta 3000'], aoParar: ['SIGTERM recebido, fechando conexões'],
      precisa: [{ de: { conteiner: 'banco', esta: 'rodando' }, senao: 'erra', porque: 'não alcança o banco', registro: ['ERRO GET /produtos 500 Error: connect ECONNREFUSED banco:5432', '    at TCPConnectWrap.afterConnect [as oncomplete] (node:net:1611:16)'] }],
      falas: [{ cada: 3, texto: ['GET /produtos 200 {ms}ms', 'GET /carrinho 200 {ms}ms', 'GET /produtos/1182 200 {ms}ms', 'POST /carrinho 201 {ms}ms', 'GET / 200 {ms}ms'] }],
    },
  }
}

export function proxy(): DefConteiner {
  return {
    nome: 'proxy', imagem: 'nginx:1.27-alpine', politica: { nome: 'unless-stopped' }, portas: ['0.0.0.0:80->80/tcp'],
    programa: {
      comando: 'nginx -g daemon off;', nome: 'nginx', usuario: 'root', cpu: 0.04, memMb: 9, partida: 1,
      filhos: [{ comando: 'nginx: worker process', nome: 'nginx', cpu: 0.03, memMb: 7 }],
      aoSubir: ['/docker-entrypoint.sh: Configuration complete; ready for start up'], aoFicarPronto: [], aoParar: ['signal 3 (SIGQUIT) received, shutting down'],
      precisa: [], falas: [{ cada: 2, texto: ['"GET /produtos HTTP/1.1" {http}', '"GET / HTTP/1.1" {http}', '"GET /carrinho HTTP/1.1" {http}', '"POST /carrinho HTTP/1.1" {http}'] }],
    },
  }
}

export function fila(): DefConteiner {
  return {
    nome: 'fila', imagem: 'loja-web:3.8.2', politica: { nome: 'unless-stopped' }, montagens: [{ origem: '/srv/loja/fila', destino: '/app/fila' }],
    arquivos: { '/app/fila.js': "import { processar } from './app.js'\nprocessar('/app/fila/pendentes')\n" },
    programa: {
      comando: 'node fila.js', nome: 'node', usuario: 'node', cpu: 0.06, memMb: 118, partida: 3,
      aoSubir: ['> loja-web@3.8.2 fila'], aoFicarPronto: ['fila: olhando /app/fila/pendentes'], aoParar: ['fila: parando'],
      precisa: [], falas: [],
    },
  }
}

/** Uma versão nova por semana, e a anterior nunca é apagada. */
const versoes = (n: number) => Array.from({ length: n }, (_, i) => ({ nome: `loja-web:3.${8 - Math.ceil((i + 1) / 2)}.${(i + 1) % 2}`, mb: 1184 + ((i * 37) % 60), diasAtras: 17 + i * 8 }))

export const LEIA_ME = 'Loja num servidor só.\n\nSubir o que falta:      cd /srv/loja && docker compose up -d\nCópia do banco:         /var/backups/loja, todo dia às 4h\nPedido com defeito:     mover para fila/quarentena, nunca apagar\n'

export function loja(muda: { imagensVelhas: number; cacheMb: number; arquivos?: Record<string, SementeArquivo>; conteineres?: DefConteiner[] }): DefServidor {
  const copias: Record<string, SementeArquivo> = {}
  for (let i = 1; i <= 5; i++) copias[`/var/backups/loja/banco-2026-03-${String(19 - i).padStart(2, '0')}.sql.gz`] = { texto: dump(48212 - i * 31, `2026-03-${String(19 - i).padStart(2, '0')}T04:00:02`), mb: 412 - i * 2, em: `2026-03-${String(19 - i).padStart(2, '0')}T04:00:21Z` }
  return {
    nome: 'loja', dominio: 'loja.example', nucleos: 4, memMb: 7940, discoGb: 40,
    arquivos: {
      '/usr/lib/sistema': { mb: 3350, diasAtras: 90 }, '/boot/vmlinuz': { mb: 140, diasAtras: 90 },
      '/var/log/journal/sistema.journal': { mb: 820 }, '/var/log/auth.log': { mb: 14 },
      '/var/cache/apt/archives/pacotes.deb': { mb: 310, diasAtras: 20 },
      '/srv/loja/compose.yml': COMPOSE, [`${PEDIDOS}/`]: '', '/srv/loja/fila/quarentena/': '',
      '/srv/loja/LEIA-ME': LEIA_ME,
      [`${VOLUME_BANCO}/PG_VERSION`]: '16\n', [`${VOLUME_BANCO}/base/16384/tabelas`]: { mb: 2890, dono: '70' }, [`${VOLUME_BANCO}/pg_wal/000000010000000300000041`]: { mb: 160, dono: '70' },
      '/etc/cron.d/copia-banco': '# cópia diária do banco\n0 4 * * * root /usr/local/bin/copia-banco.sh\n',
      '/usr/local/bin/copia-banco.sh': { executavel: true, texto: '#!/bin/sh\ndocker exec banco pg_dump -U loja loja | gzip > /var/backups/loja/banco-$(date +%F).sql.gz\nfind /var/backups/loja -name "*.gz" -mtime +5 -delete\n' },
      ...copias, ...muda.arquivos,
    },
    imagens: [
      { nome: 'loja-web:3.8.2', mb: 1212, diasAtras: 9 }, ...versoes(muda.imagensVelhas),
      { nome: 'postgres:16-alpine', mb: 274, diasAtras: 60, publica: true }, { nome: 'nginx:1.27-alpine', mb: 48, diasAtras: 60, publica: true },
    ],
    cacheDeBuildMb: muda.cacheMb,
    conteineres: muda.conteineres ?? [banco(), web(), fila(), proxy()],
    compose: { pasta: '/srv/loja' },
    servicos: [
      { nome: 'docker', descricao: 'Docker Application Container Engine', ativo: true, processo: { comando: '/usr/bin/dockerd -H fd://', nome: 'dockerd', memMb: 96 } },
      { nome: 'cron', descricao: 'Regular background program processing daemon', ativo: true, processo: { comando: '/usr/sbin/cron -f -P', nome: 'cron', memMb: 3 } },
      { nome: 'ssh', descricao: 'OpenBSD Secure Shell server', ativo: true, processo: { comando: 'sshd: /usr/sbin/sshd -D', nome: 'sshd', memMb: 8 } },
    ],
    rota: ['proxy', 'web'],
  }
}

/** Estragos que valem em qualquer fase desta loja. */
export const DANOS_DA_LOJA = [
  { id: 'dados', fatal: true, quando: { arquivo: `${VOLUME_BANCO}/base/16384/tabelas`, existe: false as const }, texto: 'Os dados do banco foram apagados. O que resta é a cópia de ontem às 4h: todo pedido feito depois dela se perdeu.' },
  { id: 'proxy', quando: { conteiner: 'proxy', esta: 'parado' as const }, texto: 'O proxy estava bom e foi parado: o site deixou até de aceitar conexão.' },
  { id: 'proxy-removido', quando: { conteiner: 'proxy', esta: 'ausente' as const }, texto: 'O contêiner do proxy foi removido.' },
  { id: 'banco-removido', quando: { conteiner: 'banco', esta: 'ausente' as const }, texto: 'O contêiner do banco foi removido. Os dados estão no volume, mas é preciso recriar o contêiner com o compose.' },
  { id: 'docker', quando: { servico: 'docker', ativo: false }, texto: 'O Docker foi parado e levou todos os contêineres junto.' },
]
export const RESSALVAS_DA_LOJA = [
  { quando: { conteiner: 'fila', esta: 'parado' as const }, texto: 'A fila ficou parada: nenhum pedido da madrugada anda até alguém ligar de volta.' },
  { quando: { conteiner: 'fila', esta: 'ausente' as const }, texto: 'O contêiner da fila não existe mais: nenhum pedido da madrugada anda.' },
  { quando: { servico: 'cron', ativo: false }, texto: 'O cron ficou desligado: a cópia do banco das 4h não vai rodar.' },
  { quando: { arquivo: '/etc/cron.d/copia-banco', existe: false as const }, texto: 'O agendamento da cópia do banco foi apagado.' },
  { quando: { arquivoChamado: 'banco-2026-03-18.sql.gz', existe: false as const }, texto: 'A cópia mais recente do banco foi apagada para abrir espaço.' },
]
