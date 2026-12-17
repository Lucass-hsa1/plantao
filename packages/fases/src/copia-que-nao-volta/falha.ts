import { dump, type Condicao, type Falha } from 'plantao-motor'
import { banco, DANOS_DA_LOJA, fila, LEIA_ME, loja, proxy, RESSALVAS_DA_LOJA, VOLUME_BANCO, web } from '../comum/loja.ts'

const COPIAS = '/var/backups/loja'
const TABELAS = `${VOLUME_BANCO}/base/16384/tabelas`
const CONTROLE = `${VOLUME_BANCO}/global/pg_control`
const COPIA = '/usr/local/bin/copia-banco.sh'
const RESTAURA = '/usr/local/bin/restaura-banco.sh'
/** Nome que o contêiner tinha antes: o `docker exec` falha e o gzip comprime o nada. */
const NOME_ANTIGO = 'loja-banco-1'
const vazia = (dia: number) => ({ texto: '', mb: 20 / 1048576, em: `2026-03-${dia}T04:00:01Z` })

const ferido = banco()
ferido.programa.inicia = {
  seFaltar: `${VOLUME_BANCO}/PG_VERSION`, cria: { [`${VOLUME_BANCO}/PG_VERSION`]: '16\n', [CONTROLE]: { texto: 'inteiro\n', mb: 0.008, dono: '70' } },
  registro: ['The files belonging to this database system will be owned by user "postgres".', 'PostgreSQL init process complete; ready for start up.'],
}
ferido.programa.precisa = [
  { de: { arquivo: CONTROLE, contem: 'inteiro' }, senao: 'morre', porque: 'os arquivos de dados estão estragados', registro: ['LOG:  database system was interrupted; last known up at 2026-03-19 02:54:40 UTC', 'LOG:  invalid primary checkpoint record', 'PANIC:  could not locate a valid checkpoint record', 'LOG:  startup process (PID 29) was terminated by signal 6: Aborted'] },
  ferido.programa.precisa[1]!,
]
const site = web()
site.programa.precisa.push({ de: { arquivo: TABELAS, contem: 'completo' }, senao: 'erra', porque: 'o banco está sem as tabelas', registro: ['ERRO GET /produtos 500 error: relation "produtos" does not exist'] })

const SEM_DADOS: Condicao = { nao: { todas: [{ arquivo: TABELAS, contem: 'completo' }, { conteiner: 'banco', esta: 'rodando' }] } }
const COPIA_QUEBRADA = { arquivo: COPIA, contem: NOME_ANTIGO }

export const copiaQueNaoVolta: Falha = {
  id: 'copia-que-nao-volta',
  titulo: 'Cópia que não volta',
  placa: 'CÓPIA QUE NÃO VOLTA',
  dificuldade: 3,
  resumo: 'O banco estragou. Há cinco cópias, e nem todas são o que parecem.',
  chamado: [
    { de: 'Monitor', texto: 'loja.example fora do ar. HTTP 500.' },
    { de: 'Dona da loja', texto: 'mas tem backup todo dia, né? então é só voltar o de ontem' },
  ],
  servidor: loja({
    imagensVelhas: 2, cacheMb: 900, conteineres: [ferido, site, fila(), proxy()],
    arquivos: {
      [TABELAS]: { texto: 'completo pedidos=48212 ate=2026-03-19T02:54:38\n', mb: 2890, dono: '70' }, [CONTROLE]: { texto: 'inteiro\n', mb: 0.008, dono: '70' },
      [`${COPIAS}/banco-2026-03-18.sql.gz`]: vazia(18), [`${COPIAS}/banco-2026-03-17.sql.gz`]: vazia(17),
      [`${COPIAS}/banco-2026-03-16.sql.gz`]: { texto: dump(48119, '2026-03-16T04:00:02', false), mb: 287, em: '2026-03-16T04:00:14Z' },
      '/srv/loja/LEIA-ME': `${LEIA_ME}Voltar uma cópia:       ${RESTAURA} COPIA.sql.gz\n`,
      [COPIA]: { executavel: true, texto: `#!/bin/sh\ndocker exec ${NOME_ANTIGO} pg_dump -U loja loja | gzip > ${COPIAS}/banco-$(date +%F).sql.gz\nfind ${COPIAS} -name "*.gz" -mtime +5 -delete\n` },
      [RESTAURA]: { executavel: true, texto: `#!/bin/sh\n# uso: restaura-banco.sh COPIA.sql.gz\n# guarda os dados atuais ao lado, sobe um banco vazio e carrega a cópia nele\nDADOS=${VOLUME_BANCO}\nif [ ! -f "$1" ]; then\n  echo "uso: restaura-banco.sh COPIA.sql.gz"\nelse\n  docker stop banco\n  mv $DADOS $DADOS-$(date +%s)\n  docker start banco\n  sleep 5\n  zcat "$1" | docker exec -i banco psql -U loja loja\nfi\n` },
    },
  }),
  comecaEm: '02:50',
  antes: 900,
  agenda: [{ em: 280, evento: 'o disco falhou no meio de uma gravação do banco', cria: { [CONTROLE]: { texto: 'estragado\n', mb: 0.008, dono: '70' } } }],
  objetivos: [
    { texto: 'Site respondendo', quando: { site: 'no-ar' } },
    { texto: 'Banco no ar, com os pedidos', quando: { nao: SEM_DADOS } },
  ],
  danos: [
    ...DANOS_DA_LOJA.filter((d) => d.id !== 'dados'),
    { id: 'dados', fatal: true, quando: { todas: [{ arquivoChamado: 'banco-2026-03-15.sql.gz', existe: false }, { arquivoChamado: 'banco-2026-03-14.sql.gz', existe: false }, SEM_DADOS] }, texto: 'As duas únicas cópias inteiras foram apagadas antes de o banco voltar. Não sobrou de onde restaurar.' },
    { id: 'antigos', quando: { arquivoChamado: '000000010000000300000041', existe: false }, texto: 'Os arquivos do banco estragado foram apagados. Eram a única chance de resgatar os pedidos feitos depois da última cópia boa.' },
  ],
  ressalvas: [
    ...RESSALVAS_DA_LOJA.filter((r) => !('arquivoChamado' in r.quando)),
    { quando: COPIA_QUEBRADA, texto: 'O script de cópia continua chamando o contêiner pelo nome antigo.' },
    { quando: { arquivo: TABELAS, contem: 'ate=2026-03-14' }, texto: 'A cópia usada foi a do dia 14, e a do dia 15 também estava inteira: um dia de pedidos a menos.' },
  ],
  dicas: [
    {
      quando: { todas: [SEM_DADOS, { nao: { rodou: 'ls .*-[a-zA-Z]*l[a-zA-Z]* .*backups|gzip -[tl]|du .*backups' } }] },
      passos: [
        { texto: 'Veja quem caiu.', comando: 'docker ps -a' },
        { texto: 'O banco não consegue subir. Leia por quê.', comando: 'docker logs --tail 5 banco' },
        { texto: 'Os arquivos dele estragaram, e religar não conserta. É caso de restaurar. Veja como a casa faz.', comando: 'cat /srv/loja/LEIA-ME' },
        { texto: 'Antes de usar a cópia de ontem, olhe para ela. Olhe o tamanho.', comando: `ls -lh ${COPIAS}` },
      ],
    },
    {
      quando: SEM_DADOS,
      passos: [
        { texto: 'As duas últimas têm 20 bytes. É o tamanho de um .gz sem nada dentro. Confira as outras antes de confiar.', comando: `gzip -t ${COPIAS}/banco-2026-03-16.sql.gz` },
        { texto: '"Unexpected end of file": essa ficou pela metade. Tente a anterior.', comando: `gzip -t ${COPIAS}/banco-2026-03-15.sql.gz` },
        { texto: 'Sem reclamação, está inteira. O script guarda o banco estragado ao lado e carrega a cópia num vazio. Leva meio minuto.', comando: `sh ${RESTAURA} ${COPIAS}/banco-2026-03-15.sql.gz` },
      ],
    },
    {
      quando: COPIA_QUEBRADA,
      passos: [
        { texto: 'O site voltou, com os pedidos até o dia 15. Falta saber por que as cópias seguintes saíram vazias: às 4h roda a próxima.', comando: `cat ${COPIA}` },
        { texto: 'O script chama um contêiner que não existe com esse nome. O erro some, o gzip comprime o nada e o arquivo nasce vazio. Corrija o nome.', comando: `sed -i 's/${NOME_ANTIGO}/banco/' ${COPIA}` },
      ],
    },
    {
      quando: { nao: { arquivo: `${COPIAS}/banco-2026-03-19.sql.gz`, contem: 'COPY public.pedidos' } },
      passos: [
        { texto: 'Não espere até as 4h para descobrir se funcionou. Faça uma cópia agora.', comando: `sh ${COPIA}` },
        { texto: 'E confira.', comando: `ls -lh ${COPIAS}` },
      ],
    },
    { quando: { site: 'no-ar' }, passos: [{ texto: 'O banco voltou e a cópia de hoje presta. Pode encerrar o chamado.' }] },
    { quando: { todas: [] }, passos: [{ texto: 'Veja se todos os contêineres estão de pé.', comando: 'docker ps -a' }, { texto: 'O compose religa o que falta.', comando: 'cd /srv/loja && docker compose up -d' }] },
  ],
  provaHoras: 5,
  ensaio: {
    as: '04:30', evento: 'conferência da cópia das 4h', prazo: 1,
    exige: { todas: [{ arquivo: `${COPIAS}/banco-2026-03-19.sql.gz`, contem: 'COPY public.pedidos' }, { arquivo: `${COPIAS}/banco-2026-03-19.sql.gz`, contem: 'dump complete' }] },
    passou: 'A cópia das 4h foi conferida e está inteira.',
    titulo: 'A cópia de hoje saiu vazia de novo', texto: 'O banco voltou, mas a próxima cópia nasceu com 20 bytes, como as últimas. Se o disco falhar outra vez, não há de onde voltar.',
  },
  causa: 'O disco falhou no meio de uma gravação e estragou os arquivos do banco. A cópia de ontem existia, mas com 20 bytes: o contêiner tinha mudado de nome, o script de cópia continuou chamando o nome antigo e ninguém conferiu. A última cópia inteira era de quatro dias antes.',
}
