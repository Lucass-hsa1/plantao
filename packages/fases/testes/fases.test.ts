import { describe, expect, it } from 'vitest'
import { Plantao, validarFalha, type Falha } from 'plantao-motor'
import { comandoFantasma, discoCheio, FALHAS } from '../src/index.ts'

function jogar(f: Falha, linhas: string[], resposta = '') {
  const p = new Plantao(f)
  for (const l of linhas) { p.srv.executar(l, 90, resposta); p.conferirDanos() }
  p.avancar(8)
  return p
}
const TRUNCA = "truncate -s 0 $(docker inspect --format '{{.LogPath}}' fila)"
const SEPARA = 'mv /srv/loja/fila/pendentes/pedido-48213.json /srv/loja/fila/quarentena/'

describe.each(FALHAS)('$id', (f) => {
  it('é válida', () => expect(validarFalha(f)).toEqual([]))
  it('quem assume encontra o site fora, e a corrente de causa chega na origem', () => {
    const p = new Plantao(f)
    expect(p.srv.estado.site.http).not.toBe(200)
    expect(p.foraAntes).toBeGreaterThan(60)
    const c = p.srv.corrente(p.srv.estado.fatos.site!)
    expect(c[0]!.tipo).toBe('origem')
    expect(c.length).toBeGreaterThanOrEqual(5)
  })
  it('seguindo só as dicas, qualquer pessoa chega ao fim', () => {
    const p = new Plantao(f)
    for (let i = 0; i < 40; i++) {
      const d = p.dica()!
      if (d.restam) p.pedirDica()
      const u = p.dica()?.passos.at(-1)
      if (u?.comando) { const t = p.srv.iniciar(u.comando, { texto: () => {}, quadro: () => {} }); p.avancar(4); if (!t.fim) p.srv.cancelar(t) }
      p.avancar(3)
      if (p.podeEncerrar() && p.dica()?.passos.at(-1)?.texto.includes('encerrar')) break
    }
    const r = p.encerrar()
    expect(r.desfecho).toBe('resolvido')
    expect(r.ressalvas).toEqual([])
    expect(r.danos).toEqual([])
  })
})

describe('disco cheio', () => {
  it('conserto completo passa a noite', () => {
    const p = jogar(discoCheio, [SEPARA, TRUNCA, 'docker start banco'])
    expect(p.podeEncerrar()).toBe(true)
    expect(p.encerrar().criterios.every((c) => c.ok)).toBe(true)
  })
  it('só abrir espaço e ligar o banco: o telefone toca de novo', () => {
    const p = jogar(discoCheio, [TRUNCA, 'docker start banco'])
    const r = p.encerrar()
    expect(r.desfecho).toBe('voltou')
    expect(r.prova!.voltou!.corrente.map((e) => e.sobre)).toContain('escrita:fila')
  })
  it('apagar o registro em vez de esvaziar não adianta', () => {
    const p = jogar(discoCheio, [SEPARA, "rm $(docker inspect --format '{{.LogPath}}' fila)"])
    expect(p.srv.vale({ disco: { livreMb: 100 } })).toBe(false)
  })
  it('ligar o banco antes de abrir espaço: cai de novo', () => {
    const p = jogar(discoCheio, ['docker start banco'])
    p.avancar(60)
    expect(p.srv.vale({ conteiner: 'banco', esta: 'no-ar' })).toBe(false)
  })
  it('faxina geral com o banco parado custa um dano, mas tem volta', () => {
    const p = jogar(discoCheio, ['docker system prune -af', SEPARA, TRUNCA, 'cd /srv/loja && docker compose up -d'])
    expect(p.danos.map((d) => d.id)).toEqual(['banco-removido'])
    expect(p.encerrar().desfecho).toBe('resolvido')
  })
  it('apagar o volume encerra o turno com perda', () => {
    const p = jogar(discoCheio, ['docker rm banco', 'docker volume rm loja_banco'])
    expect(p.resultado?.desfecho).toBe('perda')
  })
  it('parar a fila resolve a noite, com ressalva', () => {
    const r = jogar(discoCheio, ['docker stop fila', TRUNCA, 'docker start banco']).encerrar()
    expect(r.desfecho).toBe('resolvido')
    expect(r.ressalvas[0]).toContain('fila ficou parada')
  })
  it('apagar o pedido resolve, com ressalva', () => {
    const r = jogar(discoCheio, ['rm /srv/loja/fila/pendentes/pedido-48213.json', TRUNCA, 'docker start banco']).encerrar()
    expect(r.ressalvas).toHaveLength(1)
  })
})

describe('comando fantasma', () => {
  it.each([
    ['tirando o agendamento', 'rm /etc/cron.d/procura-chave'],
    ['limitando a busca', "sed -i 's# / > # /app > #' /usr/local/bin/procura-chave.sh"],
    ['tirando a permissão do script', 'chmod -x /usr/local/bin/procura-chave.sh'],
    ['pondo o limite por dentro', "sed -i 's#timeout 10 docker exec $c#docker exec $c timeout 10#' /usr/local/bin/procura-chave.sh"],
  ])('%s, passa a noite', (_, conserto) => {
    const p = jogar(comandoFantasma, [conserto, 'pkill grep'])
    expect(p.podeEncerrar()).toBe(true)
    expect(p.encerrar().desfecho).toBe('resolvido')
  })
  it.each([['só matar as buscas', 'pkill grep'], ['só reiniciar os contêineres', 'docker restart web fila banco'], ['reiniciar o servidor', 'reboot']])('%s: volta', (_, l) => {
    const p = jogar(comandoFantasma, [l])
    p.srv.executar('docker start banco'); p.avancar(8)
    expect(p.podeEncerrar()).toBe(true)
    expect(p.encerrar().desfecho).toBe('voltou')
  })
  it('desligar o cron segura, mas custa a cópia das 4h', () => {
    const r = jogar(comandoFantasma, ['systemctl stop cron', 'pkill grep']).encerrar()
    expect(r.desfecho).toBe('resolvido')
    expect(r.ressalvas[0]).toContain('cópia do banco')
  })
  it('repetir a busca à mão cria mais um fantasma', () => {
    const p = new Plantao(comandoFantasma)
    const n = () => p.srv.estado.processos.filter((x) => x.nome === 'grep').length
    const antes = n()
    const t = p.srv.iniciar('docker exec web grep -R CHAVE_ANTIGA /', { texto: () => {}, quadro: () => {} })
    p.avancar(2); p.srv.cancelar(t)
    expect(n()).toBe(antes + 1)
  })
})
