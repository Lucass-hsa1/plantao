import { describe, expect, it } from 'vitest'
import { Plantao, validarFalha, type Falha } from 'plantao-motor'
import { bancoCalado, certificadoVencido, comandoFantasma, copiaQueNaoVolta, discoCheio, FALHAS, memoriaNoFim, reinicioEmLaco } from '../src/index.ts'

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
    expect(c.length).toBeGreaterThanOrEqual(4)
  })
  it('seguindo só as dicas, qualquer pessoa chega ao fim', () => {
    const p = new Plantao(f)
    for (let i = 0; i < 40; i++) {
      const d = p.dica()!
      if (d.restam) p.pedirDica()
      const u = p.dica()?.passos.at(-1)
      if (u?.comando) { const t = p.srv.iniciar(u.comando, { texto: () => {}, quadro: () => {} }); for (let k = 0; k < 60 && !t.fim; k++) p.avancar(1); if (!t.fim) p.srv.cancelar(t) }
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

describe('reinício em laço', () => {
  const CONSERTA = `sed -i 's/"espera": 30$/"espera": 30,/' /srv/loja/config/oficial.json`
  it('consertar a oficial e esperar o cron basta', () => {
    const p = jogar(reinicioEmLaco, [CONSERTA])
    p.avancar(600)
    expect(p.podeEncerrar()).toBe(true)
    const r = p.encerrar()
    expect(r.desfecho).toBe('resolvido')
    expect(r.ressalvas).toEqual([])
  })
  it('consertar só a cópia do site: o cron estraga de novo', () => {
    const p = jogar(reinicioEmLaco, [CONSERTA.replace('oficial', 'web'), 'docker restart web'])
    expect(p.podeEncerrar()).toBe(true)
    expect(p.encerrar().desfecho).toBe('voltou')
  })
  it('reiniciar sem consertar não adianta', () => {
    const p = jogar(reinicioEmLaco, ['docker restart web'])
    p.avancar(30)
    expect(p.podeEncerrar()).toBe(false)
  })
  it('voltar à versão anterior resolve, mas perde a mudança pedida', () => {
    const r = jogar(reinicioEmLaco, ['cp /srv/loja/config/oficial.json.anterior /srv/loja/config/oficial.json', 'sh /usr/local/bin/aplica-config.sh']).encerrar()
    expect(r.desfecho).toBe('resolvido')
    expect(r.ressalvas[0]).toContain('30 segundos')
  })
})

describe('memória no fim', () => {
  const ESPERA = 'mv /srv/loja/relatorios/pedidos/ano-inteiro.json /srv/loja/relatorios/espera/'
  it('o kernel mata o banco, e a corrente aponta para o relatório', () => {
    const p = new Plantao(memoriaNoFim)
    expect(p.srv.executar('dmesg').saida).toContain('(postgres)')
    expect(p.srv.corrente(p.srv.estado.fatos.site!).map((e) => e.sobre)).toContain('memoria:relatorio')
  })
  it('ligar o banco sem abrir espaço: o kernel mata de novo', () => {
    const p = jogar(memoriaNoFim, ['docker start banco'])
    p.avancar(60)
    expect(p.podeEncerrar()).toBe(false)
  })
  it('só reiniciar o relatório: a memória enche de novo', () => {
    const p = jogar(memoriaNoFim, ['docker restart relatorio', 'docker start banco'])
    expect(p.podeEncerrar()).toBe(true)
    expect(p.encerrar().desfecho).toBe('voltou')
  })
  it('um limite no contêiner também segura a noite', () => {
    const r = jogar(memoriaNoFim, ['docker update --memory 1g relatorio', 'docker start banco']).encerrar()
    expect(r.desfecho).toBe('resolvido')
    expect(r.ressalvas).toHaveLength(1)
  })
  it('tirar o pedido e reiniciar resolve por inteiro', () => {
    expect(jogar(memoriaNoFim, [ESPERA, 'docker restart relatorio', 'docker start banco']).encerrar().criterios.every((c) => c.ok)).toBe(true)
  })
})

describe('certificado vencido', () => {
  const NOVO = 'cp /etc/letsencrypt/live/loja.example-0001/fullchain.pem /srv/loja/certs/'
  it('o curl recusa, e com -k passa', () => {
    const p = new Plantao(certificadoVencido)
    expect(p.srv.executar('curl https://loja.example').codigo).toBe(60)
    expect(p.srv.executar('curl -k https://loja.example').codigo).toBe(0)
  })
  it('arquivo novo sem recarregar o proxy não muda nada', () => {
    const p = jogar(certificadoVencido, [NOVO])
    expect(p.podeEncerrar()).toBe(false)
    p.srv.executar('docker exec proxy nginx -s reload'); p.avancar(4)
    expect(p.podeEncerrar()).toBe(true)
  })
  it('copiar à mão dura até a próxima rodada do script', () => {
    expect(jogar(certificadoVencido, [NOVO, 'docker restart proxy']).encerrar().desfecho).toBe('voltou')
  })
  it('pôr o novo na pasta velha segura, com ressalva', () => {
    const r = jogar(certificadoVencido, ['cp /etc/letsencrypt/live/loja.example-0001/fullchain.pem /etc/letsencrypt/live/loja.example/', 'sh /usr/local/bin/leva-cert.sh']).encerrar()
    expect(r.desfecho).toBe('resolvido')
    expect(r.ressalvas[0]).toContain('Em junho')
  })
})

describe('banco calado', () => {
  it('ligar o banco e esquecer o alerta: a segunda queda passa em silêncio', () => {
    const r = jogar(bancoCalado, ['docker start banco']).encerrar()
    expect(r.desfecho).toBe('voltou')
    expect(r.prova!.ensaio!.ok).toBe(false)
  })
  it('com o alerta de volta, alguém é avisado em minutos', () => {
    const p = jogar(bancoCalado, ['docker start banco', 'rm /etc/vigia/silencio'])
    const r = p.encerrar()
    expect(r.desfecho).toBe('resolvido')
    expect(p.srv.estado.avisos.some((a) => a.texto === 'banco fora do ar')).toBe(true)
  })
  it('o vigia avisa enquanto o banco estiver parado', () => {
    const p = jogar(bancoCalado, ['rm /etc/vigia/silencio'])
    p.avancar(125)
    expect(p.srv.estado.avisos.length).toBeGreaterThanOrEqual(2)
  })
})

describe('cópia que não volta', () => {
  const VOLTA = (d: number) => `/usr/local/bin/restaura-banco.sh /var/backups/loja/banco-2026-03-${d}.sql.gz`
  const ARRUMA = "sed -i 's/loja-banco-1/banco/' /usr/local/bin/copia-banco.sh"
  it.each([18, 16])('restaurar a do dia %i não traz os pedidos', (d) => {
    const p = jogar(copiaQueNaoVolta, [VOLTA(d)])
    expect(p.podeEncerrar()).toBe(false)
    expect(p.danos).toEqual([])
    // Dá para tentar de novo com a boa.
    p.srv.executar(VOLTA(15)); p.avancar(8)
    expect(p.podeEncerrar()).toBe(true)
    expect(p.srv.executar('docker exec banco psql -U loja loja -c "select count(*) from pedidos"').saida).toContain('48088')
  })
  it('restaurar e esquecer a cópia quebrada: às 4h nasce outra vazia', () => {
    const p = jogar(copiaQueNaoVolta, [VOLTA(15)])
    expect(p.encerrar().desfecho).toBe('voltou')
    expect(p.srv.executar('ls -l /var/backups/loja').saida).toMatch(/ 20 .*banco-2026-03-19/)
  })
  it('restaurar e arrumar o script resolve por inteiro', () => {
    const r = jogar(copiaQueNaoVolta, [VOLTA(15), ARRUMA]).encerrar()
    expect(r.criterios.every((c) => c.ok)).toBe(true)
  })
  it('apagar o banco estragado custa um dano', () => {
    const p = jogar(copiaQueNaoVolta, ['docker stop banco', 'rm -r /var/lib/docker/volumes/loja_banco/_data', 'docker start banco', 'sleep 4', 'zcat /var/backups/loja/banco-2026-03-15.sql.gz | docker exec -i banco psql -U loja loja'])
    expect(p.danos.map((d) => d.id)).toEqual(['antigos'])
    expect(p.podeEncerrar()).toBe(true)
  })
  it('apagar as cópias boas encerra com perda', () => {
    expect(jogar(copiaQueNaoVolta, ['rm /var/backups/loja/*.gz']).resultado?.desfecho).toBe('perda')
  })
})
