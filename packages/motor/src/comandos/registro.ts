import { ARQUIVOS } from './arquivos.ts'
import type { DefComando } from './comum.ts'
import { DOCKER } from './docker.ts'
import { PROCESSOS } from './processos.ts'
import { SERVICOS } from './servicos.ts'
import { SISTEMA } from './sistema.ts'

export const TODOS: DefComando[] = [...PROCESSOS, ...ARQUIVOS, ...DOCKER, ...SISTEMA, ...SERVICOS]
const porNome = new Map(TODOS.map((d) => [d.nome, d]))
porNome.set('bash', porNome.get('sh')!)
porNome.set('ash', porNome.get('sh')!)

export const acharComando = (n: string): DefComando | undefined => porNome.get(n)

/** Imagem de contêiner é enxuta: só isto existe lá dentro. */
export const DENTRO_DO_CONTEINER = new Set([
  'sh', 'bash', 'ash', 'ls', 'cat', 'cd', 'pwd', 'head', 'tail', 'grep', 'find', 'ps', 'top', 'kill', 'pkill', 'pgrep', 'killall', 'df', 'du', 'free', 'uptime', 'echo', 'env', 'id', 'whoami',
  'hostname', 'date', 'rm', 'mv', 'cp', 'mkdir', 'touch', 'wc', 'sort', 'uniq', 'sed', 'awk', 'cut', 'tr', 'xargs', 'tee', 'sleep', 'timeout', 'test', '[', 'true', 'false', ':', 'exit', 'export', 'clear',
  'truncate', 'stat', 'chmod', 'nproc', 'uname', 'curl', 'gzip', 'pg_isready', 'pg_dump', 'psql', 'nginx', 'zcat', 'gunzip', 'cmp', 'diff',
])

/** Programas que só existem dentro de um contêiner (e em qual). */
export const SO_DENTRO: Record<string, string> = { pg_isready: 'banco', pg_dump: 'banco', psql: 'banco', nginx: 'proxy' }

/** Comandos conhecidos que o simulador não imita: melhor dizer isso do que fingir. */
export const DE_VERDADE: Record<string, string> = {
  vi: 'Para mudar um arquivo, use `sed -i`, `echo ... >` ou `mv`.', vim: 'Para mudar um arquivo, use `sed -i`, `echo ... >` ou `mv`.', nano: 'Para mudar um arquivo, use `sed -i`, `echo ... >` ou `mv`.',
  ssh: 'Você já está dentro do servidor.', apt: 'Às três da manhã, melhor não instalar nada.', 'apt-get': 'Às três da manhã, melhor não instalar nada.', iotop: 'Tente `top` ou `docker stats`.',
  vmstat: 'Tente `top` ou `uptime`.', iostat: 'Tente `top` ou `df -h`.', strace: 'Tente `cat /proc/PID/status`.', ncdu: 'Tente `du -h -d 1 /`.', netstat: 'Tente `ss -ltnp`.', tar: 'Não vai precisar dele aqui.', lsblk: 'Há um disco só: `df -h`.', shutdown: 'Desligar não é uma saída.', poweroff: 'Desligar não é uma saída.', service: 'Use `systemctl`.', python3: 'Aqui só há shell.', python: 'Aqui só há shell.', node: 'Aqui só há shell.', perl: 'Aqui só há shell.', wget: 'Use `curl`.', tmux: 'Há um terminal só.', screen: 'Há um terminal só.', renice: 'Tente `kill` ou `docker update --cpus`.', nsenter: 'Use `docker exec`.',
}
