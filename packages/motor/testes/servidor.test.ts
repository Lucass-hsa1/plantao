import { describe, expect, it } from 'vitest'
import { loja, VOLUME_BANCO } from '../../fases/src/comum/loja.ts'
import { caminhoRegistro, GB, MB, Plantao, Servidor, validarFalha, type DefServidor } from '../src/index.ts'
import { chaveVazia } from '../exemplos/do-zero.ts'

const novo = (muda?: (d: DefServidor) => void) => { const d = loja({ imagensVelhas: 2, cacheMb: 500 }); muda?.(d); return new Servidor(d, Date.UTC(2026, 2, 19, 3) / 1000) }
const mudo = { texto: () => {}, quadro: () => {} }
const encher = (s: Servidor, bytes = Infinity) => { s.executar('touch /tmp/grande'); s.crescer(s.no('/tmp/grande') as { tamanho: number }, bytes) }
const greps = (s: Servidor) => s.estado.processos.filter((p) => p.nome === 'grep')

describe('disco', () => {
  it('a conta fecha: usado + livre = total, e bate com o df', () => {
    const s = novo()
    expect(s.discoUsado + s.livre).toBe(40 * GB)
    const usado = Number(s.executar('df /').saida.split('\n')[1]!.split(/\s+/)[2])
    expect(usado).toBe(Math.ceil(s.discoUsado / 1024))
  })
  it('a conta guardada nunca se afasta da contagem arquivo por arquivo', () => {
    const s = novo()
    for (const l of ['docker exec -d web grep -R x /', 'cp -r /srv /tmp/srv', 'docker builder prune -f', 'docker restart web', 'rm -r /tmp/srv', 'docker image prune -af', 'journalctl --vacuum-size=100M']) s.executar(l)
    s.avancar(4000)
    const conta = s.discoUsado
    s.medirDisco()
    expect(conta).toBe(s.discoUsado)
  })
  it('apagar o registro de um contêiner vivo não devolve espaço; truncar devolve', () => {
    const s = novo()
    const c = s.conteiner('fila')!
    s.crescer(s.no(caminhoRegistro(c.id)) as { tamanho: number }, 2 * GB)
    const antes = s.discoUsado
    s.executar(`rm ${caminhoRegistro(c.id)}`)
    expect(s.discoUsado).toBe(antes)
    expect(s.executar('lsof +L1').saida).toContain('(deleted)')
    s.executar('docker restart fila')
    expect(antes - s.discoUsado).toBeGreaterThan(1.9 * GB)
  })
  it('gravar com o disco cheio falha e deixa o arquivo vazio', () => {
    const s = novo()
    encher(s)
    expect(s.livre).toBe(0)
    const r = s.executar('echo oi > /tmp/x')
    expect(r.saida).toContain('No space left on device')
    expect(r.codigo).toBe(1)
  })
})

describe('processador', () => {
  it('nunca entrega mais núcleos do que existem e divide por igual', () => {
    const s = novo()
    for (let i = 0; i < 10; i++) s.nascer({ nome: 'x', comando: 'x', cpuQuer: 1, estado: 'R' })
    s.avancar(3)
    const soma = s.estado.processos.reduce((a, p) => a + p.cpuTem, 0)
    expect(soma).toBeLessThanOrEqual(4.0001)
    const x = s.estado.processos.filter((p) => p.nome === 'x').map((p) => p.cpuTem)
    expect(Math.max(...x) - Math.min(...x)).toBeLessThan(0.001)
  })
  it('docker update --cpus segura o contêiner inteiro', () => {
    const s = novo()
    s.executar('docker exec -d web grep -R x /'); s.executar('docker exec -d web grep -R y /')
    s.executar('docker update --cpus 0.5 web')
    s.avancar(1)
    expect(s.processosDe(s.conteiner('web')!.id).reduce((a, p) => a + p.cpuTem, 0)).toBeCloseTo(0.5)
  })
})

describe('docker exec e o comando que não morre', () => {
  it('Ctrl+C sem -t mata o cliente e deixa o processo lá dentro', () => {
    const s = novo()
    const t = s.iniciar('docker exec web grep -R chave /', mudo)
    s.avancar(3)
    expect(s.estado.processos.some((p) => p.comando.startsWith('docker exec'))).toBe(true)
    s.cancelar(t)
    expect(greps(s)).toHaveLength(1)
    expect(s.estado.processos.some((p) => p.comando.startsWith('docker exec'))).toBe(false)
    expect(s.comandos.at(-1)!.efeitos.some((e) => e.texto.includes('para trás'))).toBe(true)
  })
  it('com -it o Ctrl+C chega até ele', () => {
    const s = novo()
    const t = s.iniciar('docker exec -it web grep -R chave /', mudo)
    s.avancar(3); s.cancelar(t)
    expect(greps(s)).toHaveLength(0)
  })
  it('timeout por fora não alcança; timeout por dentro alcança', () => {
    const s = novo()
    expect(s.executar('timeout 5 docker exec web grep -R chave /').codigo).toBe(124)
    expect(greps(s)).toHaveLength(1)
    s.executar('pkill grep')
    s.executar('docker exec web timeout 5 grep -R chave /')
    expect(greps(s)).toHaveLength(0)
  })
  it('a busca limitada à pasta do app termina na hora', () => {
    const s = novo()
    expect(s.executar('docker exec web grep -R abrir /app')).toMatchObject({ codigo: 0, segundos: 0 })
    expect(s.executar('docker exec web grep -R --exclude-dir=proc --exclude-dir=sys abrir /').segundos).toBe(0)
  })
  it('dentro do contêiner só aparecem os processos dele, com numeração própria', () => {
    const s = novo()
    const r = s.executar('docker exec web ps -ef').saida
    expect(r).toContain('node servidor.js')
    expect(r).not.toContain('dockerd')
    expect(r.split('\n')[1]).toMatch(/^node\s+1\s/)
  })
  it('reiniciar o contêiner leva junto o que foi aberto nele', () => {
    const s = novo()
    s.executar('docker exec -d web grep -R x /')
    s.executar('docker restart web')
    expect(greps(s)).toHaveLength(0)
  })
  it('sessão interativa entra e sai', () => {
    const s = novo()
    s.executar('docker exec -it web sh')
    expect(s.executar('hostname').saida.trim()).toBe(s.conteiner('web')!.id.slice(0, 12))
    expect(s.executar('docker ps').codigo).toBe(127)
    s.executar('exit')
    expect(s.executar('hostname').saida).toBe('loja\n')
  })
  it('matar o processo 1 por dentro do próprio contêiner não quebra o simulador', () => {
    const s = novo()
    s.executar('docker exec web kill -9 1')
    s.avancar(8)
    expect(s.vale({ conteiner: 'web', esta: 'no-ar' })).toBe(true)
  })
})

describe('contêineres', () => {
  it('kill no processo principal respeita a política; docker stop não volta', () => {
    const s = novo()
    const pid = s.estado.processos.find((p) => p.comando === 'node servidor.js')!.pid
    s.executar(`kill -9 ${pid}`)
    expect(s.conteiner('web')!.estado).toBe('restarting')
    s.avancar(8)
    expect(s.conteiner('web')!.estado).toBe('running')
    s.executar('docker stop web'); s.avancar(60)
    expect(s.conteiner('web')!.estado).toBe('exited')
    expect(s.estado.site.http).toBe(502)
  })
  it('on-failure desiste no limite', () => {
    const s = novo()
    encher(s); s.avancar(120)
    const c = s.conteiner('banco')!
    expect([c.estado, c.reinicios]).toEqual(['exited', 8])
    expect(s.estado.site.http).toBe(500)
  })
  it('a faxina geral pede confirmação e, aceita, leva o banco parado, mas não o volume', () => {
    const s = novo()
    s.executar('docker stop banco')
    expect(s.executar('docker system prune -a --volumes', 60, 'n').saida).toContain('all stopped containers')
    expect(s.conteiner('banco')).toBeDefined()
    s.executar('docker system prune -a --volumes', 60, 'y')
    expect(s.conteiner('banco')).toBeUndefined()
    expect(s.vale({ arquivo: `${VOLUME_BANCO}/PG_VERSION`, existe: true })).toBe(true)
    expect(s.imagem('postgres:16-alpine')).toBeUndefined()
    const r = s.executar('cd /srv/loja && docker compose up -d')
    expect(r.saida).toContain('Pulling')
    s.avancar(5)
    expect(s.estado.site.http).toBe(200)
  })
  it('imagem construída ali não volta do nada', () => {
    const s = novo()
    s.executar('docker rm -f web fila; docker image prune -af')
    expect(s.executar('docker compose -f /srv/loja/compose.yml up -d').saida).toContain('pull access denied')
  })
  it('não remove volume nem imagem em uso', () => {
    const s = novo()
    expect(s.executar('docker volume rm loja_banco').saida).toContain('volume is in use')
    expect(s.executar('docker rmi nginx:1.27-alpine').saida).toContain('conflict')
  })
  it('limite de memória mata e marca OOMKilled', () => {
    const s = novo((d) => { const w = d.conteineres.find((c) => c.nome === 'web')!; w.limiteMemMb = 230; w.programa.vazaMbPorMinuto = 60 })
    s.avancar(40)
    expect(s.estado.kernel.some((k) => k.texto.includes('Out of memory: Killed process'))).toBe(true)
    expect(s.conteiner('web')!.reinicios).toBeGreaterThan(0)
  })
  it('reiniciar o Docker só religa quem tem política para isso', () => {
    const s = novo()
    s.executar('systemctl restart docker'); s.avancar(10)
    expect(s.conteiner('web')!.estado).toBe('running')
    expect(s.conteiner('banco')!.estado).toBe('exited')
  })
})

describe('a cópia das 4h roda pelo cron de verdade', () => {
  it('cria o arquivo de hoje e apaga o velho', () => {
    const s = novo()
    s.avancar(3660)
    const r = s.executar('ls -lh /var/backups/loja').saida
    expect(r).toContain('banco-2026-03-19.sql.gz')
    const n = s.no('/var/backups/loja/banco-2026-03-19.sql.gz')
    expect(n?.tipo === 'arq' && n.tamanho > 300 * MB).toBe(true)
  })
})

describe('por dentro', () => {
  it('a mesma semente dá o mesmo servidor, segundo a segundo', () => {
    const [a, b] = [novo(), novo()]
    for (const s of [a, b]) { s.executar('docker exec -d web grep -R x /'); s.avancar(200); s.executar('docker restart web') }
    expect(JSON.stringify(a!.estado)).toBe(JSON.stringify(b!.estado))
  })
  it('o estado é dado puro', () => { const s = novo(); s.avancar(5); expect(JSON.parse(JSON.stringify(s.estado)).processos).toEqual(s.estado.processos.map((p) => JSON.parse(JSON.stringify(p)))) })
  it('/proc mostra de que contêiner é o processo', () => {
    const s = novo()
    const p = s.estado.processos.find((x) => x.comando === 'node fila.js')!
    expect(s.executar(`cat /proc/${p.pid}/cgroup`).saida).toContain(s.conteiner('fila')!.id)
  })
  it('liga cada efeito ao comando que o causou', () => {
    const s = novo()
    s.executar('docker stop banco'); s.avancar(4)
    const ev = s.comandos.at(-1)!.evento
    expect(s.consequencias(ev).map((e) => e.sobre)).toEqual(expect.arrayContaining(['conteiner:banco', 'conteiner:web', 'site']))
    expect(s.corrente(s.estado.fatos.site!)[0]!.id).toBe(ev)
  })
})

describe('completar, o motor do Tab e dos botões do celular', () => {
  const t = (l: string) => novo().completar(l).itens.map((i) => i.texto)
  it('comandos, subcomandos, contêineres', () => {
    expect(t('dock')).toContain('docker')
    expect(t('docker st').sort()).toEqual(['start', 'stats', 'stop'])
    expect(t('docker logs ')).toEqual(expect.arrayContaining(['banco', '--tail 20']))
    expect(t('docker logs --tail 20 b')).toEqual(['banco'])
  })
  it('caminhos e depois do cano', () => {
    expect(t('cat /srv/loja/L')).toEqual(['/srv/loja/LEIA-ME'])
    expect(t('ps aux | gr')).toContain('grep')
  })
  it('sabe quando a linha já pode ser enviada', () => {
    const s = novo()
    expect(s.completar('docker logs ').pronto).toBe(false)
    expect(s.completar('docker logs banco').pronto).toBe(true)
    expect(s.completar('df -h').pronto).toBe(true)
  })
  it('tudo que ele sugere como comando existe', () => {
    const s = novo()
    for (const i of s.completar('').itens) expect(s.executar(`which ${i.texto}`).codigo).toBe(0)
  })
})

describe('o motor sem as fases do jogo', () => {
  it('uma falha escrita do zero acontece, é explicada e se resolve', () => {
    expect(validarFalha(chaveVazia)).toEqual([])
    const p = new Plantao(chaveVazia)
    expect(p.correnteDaQueda()[0]!.evento.texto).toBe('alguém salvou a chave vazia')
    p.srv.executar('cp /srv/site/chave.anterior /srv/site/chave && docker restart site')
    p.avancar(30)
    expect(p.encerrar().desfecho).toBe('resolvido')
  })
})
