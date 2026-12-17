/**
 * A menor fase possível, sem nada de `plantao-fases`: um contêiner que lê uma chave
 * num arquivo, e alguém que salva o arquivo vazio.
 *   node --experimental-strip-types packages/motor/exemplos/do-zero.ts
 */
import { pathToFileURL } from 'node:url'
import { hora, Plantao, validarFalha, type Falha } from '../src/index.ts'

const CHAVE = { arquivo: '/srv/site/chave', contem: 'abc' }

export const chaveVazia: Falha = {
  id: 'chave-vazia', titulo: 'Chave vazia', placa: 'SITE FORA', dificuldade: 1,
  resumo: 'O site morre ao subir.',
  chamado: [{ de: 'Monitor', texto: 'site.example fora do ar' }],
  servidor: {
    nome: 'site', dominio: 'site.example', nucleos: 2, memMb: 2048, discoGb: 20,
    arquivos: { '/srv/site/chave': 'abc\n', '/srv/site/chave.anterior': 'abc\n' },
    imagens: [{ nome: 'site:1', mb: 200, diasAtras: 3 }], cacheDeBuildMb: 0,
    conteineres: [{
      nome: 'site', imagem: 'site:1', politica: { nome: 'always' },
      montagens: [{ origem: '/srv/site', destino: '/app/dados' }],
      programa: {
        comando: 'node site.js', nome: 'node', usuario: 'node', cpu: 0.1, memMb: 90, partida: 2,
        aoSubir: ['subindo'], aoFicarPronto: ['no ar'], aoParar: [], falas: [],
        precisa: [{ de: CHAVE, senao: 'morre', registro: ['Error: chave vazia'], porque: 'a chave está vazia' }],
      },
    }],
    compose: { pasta: '/srv/site' }, rota: ['site'],
    servicos: [{ nome: 'docker', descricao: 'Docker', ativo: true, processo: { comando: 'dockerd', nome: 'dockerd', memMb: 90 } }],
  },
  comecaEm: '03:00', antes: 120,
  agenda: [{ em: 60, evento: 'alguém salvou a chave vazia', cria: { '/srv/site/chave': '' } }],
  objetivos: [{ texto: 'Site no ar', quando: { site: 'no-ar' } }],
  danos: [], ressalvas: [], provaHoras: 1, causa: 'A chave foi salva vazia.',
  dicas: [{ quando: { nao: CHAVE }, passos: [{ texto: 'Veja por que ele morre.', comando: 'docker logs --tail 5 site' }, { texto: 'Volte a chave anterior.', comando: 'cp /srv/site/chave.anterior /srv/site/chave' }] }, { quando: { site: 'no-ar' }, passos: [{ texto: 'Pode encerrar.' }] }],
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  console.log('problemas na fase:', validarFalha(chaveVazia))
  const p = new Plantao(chaveVazia)
  for (const { evento } of p.correnteDaQueda()) console.log(hora(evento.t), evento.texto)
  console.log(p.srv.executar('docker logs --tail 2 site').saida)
  p.srv.executar('cp /srv/site/chave.anterior /srv/site/chave && docker restart site')
  p.avancar(30)
  console.log(p.encerrar().desfecho)
}
