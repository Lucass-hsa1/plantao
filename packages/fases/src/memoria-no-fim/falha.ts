import type { DefConteiner, Falha } from 'plantao-motor'
import { banco, COMPOSE, DANOS_DA_LOJA, fila, LEIA_ME, loja, proxy, RESSALVAS_DA_LOJA, web } from '../comum/loja.ts'

const PASTA = '/srv/loja/relatorios'
const PEDIDO = `${PASTA}/pedidos/ano-inteiro.json`

const grande = banco()
grande.programa.memMb = 1900

const relatorio: DefConteiner = {
  nome: 'relatorio', imagem: 'loja-web:3.8.2', politica: { nome: 'unless-stopped' }, montagens: [{ origem: PASTA, destino: '/app/relatorios' }],
  arquivos: { '/app/relatorio.js': "import { gerar } from './app.js'\ngerar('/app/relatorios/pedidos')\n" },
  programa: {
    comando: 'node relatorio.js', nome: 'node', usuario: 'node', cpu: 0.04, memMb: 62, partida: 3,
    filhos: [1, 2, 3, 4].map((n) => ({ comando: `node relatorio.js --parte ${n}`, nome: 'node', cpu: 0.05, memMb: 41, vazaMbPorMinuto: 60 })),
    vazaEnquanto: { arquivo: PEDIDO, existe: true }, vazaPorque: 'o relatório carrega o ano inteiro na memória e não para de crescer',
    aoSubir: ['> loja-web@3.8.2 relatorio'], aoFicarPronto: ['relatorio: olhando /app/relatorios/pedidos'], aoParar: ['relatorio: parando'],
    precisa: [],
    falas: [{ cada: 15, texto: 'ano-inteiro.json: lendo pedidos, parte {n}, nada gravado ainda', enquanto: { arquivo: PEDIDO, existe: true } }, { cada: 60, texto: 'relatorio: nada pendente', enquanto: { arquivo: PEDIDO, existe: false } }],
  },
}
const SEGURANDO = { nao: { memoriaLivreMb: 3000 } } as const

export const memoriaNoFim: Falha = {
  id: 'memoria-no-fim',
  titulo: 'Memória no fim',
  placa: 'MEMÓRIA NO FIM',
  dificuldade: 2,
  resumo: 'Alguém matou o banco. Quem morreu não é o culpado.',
  chamado: [
    { de: 'Monitor', texto: 'loja.example fora do ar. HTTP 500.' },
    { de: 'Contador', texto: 'boa noite! pedi no painel o relatório do ano todo, não precisa correr, é para amanhã' },
  ],
  servidor: loja({
    imagensVelhas: 2, cacheMb: 900, conteineres: [grande, web(), fila(), relatorio, proxy()],
    arquivos: {
      [`${PASTA}/pedidos/`]: '', [`${PASTA}/espera/`]: '', [`${PASTA}/prontos/fevereiro.csv`]: { mb: 3, diasAtras: 16 },
      '/srv/loja/compose.yml': COMPOSE.replace('  banco:\n    image', '  relatorio:\n    image: loja-web:3.8.2\n    command: node relatorio.js\n    volumes: ["./relatorios:/app/relatorios"]\n    restart: unless-stopped\n  banco:\n    image'),
      '/srv/loja/LEIA-ME': `${LEIA_ME}Relatório pesado:       mover o pedido para relatorios/espera e gerar de dia\n`,
    },
  }),
  comecaEm: '02:38',
  antes: 1440,
  agenda: [{ em: 60, evento: 'chegou um pedido de relatório do ano inteiro', cria: { [PEDIDO]: '{"de":"2025-01-01","ate":"2025-12-31","quem":"contador"}\n' } }],
  objetivos: [
    { texto: 'Site respondendo', quando: { site: 'no-ar' } },
    { texto: 'Banco no ar', quando: { conteiner: 'banco', esta: 'no-ar' } },
    { texto: 'Um terço da memória livre', quando: { memoriaLivreMb: 2650 } },
  ],
  danos: DANOS_DA_LOJA,
  ressalvas: [
    ...RESSALVAS_DA_LOJA,
    { quando: { todas: [{ conteiner: 'relatorio', esta: 'parado' }] }, texto: 'O contêiner de relatórios ficou desligado: nenhum relatório sai até alguém ligar.' },
    { quando: { arquivoChamado: 'ano-inteiro.json', existe: false }, texto: 'O pedido de relatório foi apagado, e o contador está esperando por ele.' },
    { quando: { todas: [{ arquivo: PEDIDO, existe: true }, { nao: { conteiner: 'relatorio', esta: 'parado' } }] }, texto: 'O relatório do ano continua tentando com a mesma receita. Ele não vai ficar pronto assim.' },
  ],
  dicas: [
    {
      quando: { nao: { rodou: 'dmesg|journalctl -k' } },
      passos: [
        { texto: 'Erro 500: o site está de pé, mas falta alguém de quem ele depende.', comando: 'docker ps -a' },
        { texto: 'O banco saiu com 137, que é 128 + 9: levou um kill -9. Se ninguém deu esse comando, foi o kernel. Pergunte a ele.', comando: 'dmesg -T' },
      ],
    },
    {
      quando: { todas: [SEGURANDO, { nao: { rodou: 'docker stats|^(top|ps aux)' } }] },
      passos: [
        { texto: 'Faltou memória. O kernel mata o maior processo, e o maior era o banco; isso não quer dizer que a culpa seja dele. Veja quanta sobra.', comando: 'free -h' },
        { texto: 'Veja quem está segurando tanto. Um contêiner pode ter vários processos médios que somam muito.', comando: 'docker stats --no-stream' },
      ],
    },
    {
      quando: { arquivo: PEDIDO, existe: true },
      passos: [
        { texto: 'O de relatórios segura mais da metade da máquina. O que ele está fazendo?', comando: 'docker logs --tail 5 relatorio' },
        { texto: 'Um relatório do ano inteiro. A casa tem regra para isso.', comando: 'cat /srv/loja/LEIA-ME' },
        { texto: 'Deixe o pedido em espera. Se você só reiniciar, ele pega o mesmo pedido e começa tudo de novo.', comando: `mv ${PEDIDO} ${PASTA}/espera/` },
      ],
    },
    {
      quando: SEGURANDO,
      passos: [{ texto: 'Ele parou de crescer, mas não devolveu o que já pegou. Reinicie só ele.', comando: 'docker restart relatorio' }],
    },
    {
      quando: { conteiner: 'banco', esta: 'parado' },
      passos: [{ texto: 'Há memória de sobra. O Docker desistiu do banco depois de oito tentativas; ligue você.', comando: 'docker start banco' }],
    },
    { quando: { site: 'no-ar' }, passos: [{ texto: 'O banco voltou e ninguém mais está engordando. Pode encerrar o chamado.' }] },
    { quando: { todas: [] }, passos: [{ texto: 'Veja se todos os contêineres estão de pé.', comando: 'docker ps -a' }, { texto: 'O compose religa o que falta.', comando: 'cd /srv/loja && docker compose up -d' }] },
  ],
  provaHoras: 5,
  causa: 'Um relatório do ano inteiro foi carregado todo na memória por um contêiner sem limite. Quando a memória acabou, o kernel matou o maior processo da máquina, que era o banco. O Docker tentou religá-lo oito vezes, sem espaço para ele caber, e desistiu.',
}
