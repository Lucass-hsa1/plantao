import type { Falha } from 'plantao-motor'
import { banco, COMPOSE, DANOS_DA_LOJA, fila, loja, proxy, RESSALVAS_DA_LOJA, web } from '../comum/loja.ts'

const SILENCIO = '/etc/vigia/silencio'
const VIGIA = '/usr/local/bin/vigia.sh'

const teimoso = banco()
teimoso.politica = { nome: 'no' }

const CALADO = { arquivo: SILENCIO, existe: true } as const

export const bancoCalado: Falha = {
  id: 'banco-calado',
  titulo: 'Banco calado',
  placa: 'BANCO CALADO',
  dificuldade: 2,
  resumo: 'O banco está fora há duas horas e nenhum alerta tocou.',
  chamado: [
    { de: 'Dona da loja', texto: 'acordei para beber água e vi que não entra pedido desde a uma da manhã. você sabia?' },
    { de: 'Colega, ontem às 23:40', texto: 'de madrugada vou mexer no banco, coisa rápida. nem precisa acordar' },
  ],
  servidor: loja({
    imagensVelhas: 2, cacheMb: 900, conteineres: [teimoso, web(), fila(), proxy()],
    arquivos: {
      '/srv/loja/compose.yml': COMPOSE.replace('    restart: on-failure:8\n', '    restart: "no"\n'),
      '/etc/cron.d/vigia': `# avisa no telefone se algum contêiner da loja cair\n* * * * * root ${VIGIA}\n`,
      '/etc/vigia/LEIA-ME': 'Para o vigia não tocar durante uma manutenção, crie o arquivo /etc/vigia/silencio.\nApague quando terminar.\n',
      [VIGIA]: { executavel: true, texto: `#!/bin/sh\nif [ ! -f ${SILENCIO} ]; then\n  for c in proxy web fila banco; do\n    docker ps --format '{{.Names}}' | grep -qx $c || curl -s -d "$c fora do ar" https://avisos.example/plantao\n  done\nfi\n` },
    },
  }),
  comecaEm: '00:50',
  antes: 8260,
  agenda: [{ em: 280, evento: 'alguém calou o alerta e desligou o banco para uma manutenção', cria: { [SILENCIO]: 'manutenção do banco, volto já\n' }, para: ['banco'] }],
  objetivos: [
    { texto: 'Site respondendo', quando: { site: 'no-ar' } },
    { texto: 'Banco no ar', quando: { conteiner: 'banco', esta: 'no-ar' } },
  ],
  danos: DANOS_DA_LOJA,
  ressalvas: [
    ...RESSALVAS_DA_LOJA,
    { quando: CALADO, texto: 'O alerta continua em silêncio.' },
    { quando: { arquivo: '/etc/cron.d/vigia', existe: false }, texto: 'O agendamento do vigia foi apagado: ninguém mais confere os contêineres.' },
  ],
  dicas: [
    {
      quando: { conteiner: 'banco', esta: 'parado' },
      passos: [
        { texto: 'Veja quem não está de pé, e desde quando.', comando: 'docker ps -a' },
        { texto: 'O banco saiu com 0: não quebrou, foi desligado. Confirme no que ele escreveu.', comando: 'docker logs --tail 5 banco' },
        { texto: '"Fast shutdown request" é um pedido de alguém. A manutenção acabou e esqueceram de ligar de volta.', comando: 'docker start banco' },
      ],
    },
    {
      quando: CALADO,
      passos: [
        { texto: 'O site voltou. Falta a outra pergunta: por que você soube disso pela dona da loja, e não pelo alerta?' },
        { texto: 'Veja o que roda sozinho neste servidor.', comando: 'ls /etc/cron.d' },
        { texto: 'Há um vigia. Leia o que ele confere.', comando: `cat ${VIGIA}` },
        { texto: 'Ele não faz nada enquanto existir um arquivo de silêncio. Existe?', comando: `cat ${SILENCIO}` },
        { texto: 'Foi criado para a manutenção e ficou. Apague.', comando: `rm ${SILENCIO}` },
      ],
    },
    { quando: { site: 'no-ar' }, passos: [{ texto: 'O banco voltou, e se ele cair de novo alguém vai saber. Pode encerrar o chamado.' }] },
    { quando: { todas: [] }, passos: [{ texto: 'Veja se todos os contêineres estão de pé.', comando: 'docker ps -a' }, { texto: 'O compose religa o que falta.', comando: 'cd /srv/loja && docker compose up -d' }] },
  ],
  provaHoras: 5,
  ensaio: {
    as: '05:10', evento: 'o banco caiu de novo, desta vez sozinho', derruba: 'banco', prazo: 180,
    exige: { alguma: [{ avisou: 'banco' }, { conteiner: 'banco', esta: 'no-ar' }] },
    passou: 'O banco caiu de novo às 05:10, o alerta tocou e alguém ligou de volta.',
    titulo: 'O banco caiu de novo às 05:10 e ninguém soube', texto: 'O site tinha voltado, mas o alerta continuou calado. A segunda queda passou tão em silêncio quanto a primeira.',
  },
  causa: 'Para uma manutenção, alguém calou o alerta e desligou o banco. Depois esqueceu de desfazer as duas coisas. Sem banco, o site respondia erro; sem alerta, ninguém ficou sabendo por duas horas.',
}
