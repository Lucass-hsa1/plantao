import type { Falha } from 'plantao-motor'
import { banco, DANOS_DA_LOJA, fila, loja, PEDIDOS, proxy, RESSALVAS_DA_LOJA, web } from '../comum/loja.ts'

const RUIM = `${PEDIDOS}/pedido-48213.json`
/** Enquanto o arquivo estiver pela metade, a fila tenta de novo sem descanso. */
const QUEBRADO = { arquivo: RUIM, contem: '"sku":"CAM-' }

const filaTeimosa = fila()
filaTeimosa.programa.falas = [{
  cada: 1, erro: true, enquanto: QUEBRADO, bytesPorSegundo: 10_400_000,
  texto: ['ERRO pedido-48213.json: SyntaxError: Unterminated string in JSON at position 58', 'pedido-48213.json: tentando de novo em 0 ms (tentativa {n})'],
  porque: 'a fila repete o mesmo erro sem parar e enche o próprio registro',
}, { cada: 20, texto: 'fila: nada pendente', enquanto: { nao: QUEBRADO } }]

export const discoCheio: Falha = {
  id: 'disco-cheio',
  titulo: 'Disco cheio',
  placa: 'DISCO CHEIO',
  dificuldade: 1,
  resumo: 'O banco caiu e não volta. Alguma coisa comeu 40 GB.',
  chamado: [
    { de: 'Monitor', texto: 'loja.example fora do ar. HTTP 500 há 4 minutos.' },
    { de: 'Dona da loja', texto: 'oi, desculpa a hora. cliente mandou print de erro no carrinho, é aí?' },
  ],
  servidor: loja({ imagensVelhas: 7, cacheMb: 7500, conteineres: [banco(), web(), filaTeimosa, proxy()] }),
  comecaEm: '02:39',
  antes: 1690,
  agenda: [{ em: 70, evento: 'o pedido 48213 entrou na fila gravado pela metade', cria: { [RUIM]: '{"pedido":48213,"cliente":"c-1190","itens":[{"sku":"CAM-' } }],
  objetivos: [
    { texto: 'Site respondendo', quando: { site: 'no-ar' } },
    { texto: 'Banco no ar', quando: { conteiner: 'banco', esta: 'no-ar' } },
    { texto: 'Disco abaixo de 85%', quando: { disco: { usoAbaixoDe: 85 } } },
  ],
  danos: DANOS_DA_LOJA,
  ressalvas: [
    ...RESSALVAS_DA_LOJA,
    { quando: { arquivoChamado: 'pedido-48213.json', existe: false }, texto: 'O pedido 48213 foi apagado em vez de separado: alguém vai ter que descobrir quem era o cliente.' },
  ],
  dicas: [
    {
      quando: { todas: [{ nao: { rodou: '\\bdf\\b' } }, { nao: { disco: { livreMb: 600 } } }] },
      passos: [
        { texto: 'Erro 500 quer dizer que o site está de pé, mas algo de que ele precisa não está. Veja quem caiu.', comando: 'docker ps -a' },
        { texto: 'O banco está parado. Leia as últimas linhas que ele escreveu antes de cair.', comando: 'docker logs --tail 20 banco' },
        { texto: '"No space left on device" é disco cheio. Confirme.', comando: 'df -h' },
      ],
    },
    {
      quando: { nao: { disco: { livreMb: 600 } } },
      passos: [
        { texto: 'Precisa abrir espaço, mas com cuidado: um banco parado conta como "sem uso" para a faxina geral do Docker. Veja primeiro o que ocupa tanto.', comando: 'docker system df' },
        { texto: 'As sobras de construção podem ir embora sem risco nenhum. Isso compra alguns minutos.', comando: 'docker builder prune -f' },
        { texto: 'O grosso não está aí. Procure arquivos enormes.', comando: 'find /var/lib/docker/containers -size +500M' },
        { texto: 'É o registro de um contêiner. Esvazie em vez de apagar: apagado, ele continua ocupando o disco enquanto o contêiner estiver vivo.', comando: "truncate -s 0 $(docker inspect --format '{{.LogPath}}' fila)" },
      ],
    },
    {
      quando: { conteiner: 'banco', esta: 'parado' },
      passos: [
        { texto: 'Já há espaço, mas o Docker desistiu do banco depois de oito tentativas. Ele não volta sozinho.' },
        { texto: 'Ligue o banco.', comando: 'docker start banco' },
      ],
    },
    {
      quando: { conteiner: 'banco', esta: 'ausente' },
      passos: [{ texto: 'O contêiner do banco foi removido, mas os dados ficaram no volume. O compose recria o que falta.', comando: 'cd /srv/loja && docker compose up -d' }],
    },
    {
      quando: { todas: [QUEBRADO, { conteiner: 'fila', esta: 'rodando' }] },
      passos: [
        { texto: 'O site voltou, mas o disco continua enchendo. Quem está escrevendo tanto?', comando: 'docker logs --tail 6 fila' },
        { texto: 'Um pedido gravado pela metade faz a fila tentar para sempre. Há instruções da casa para isso.', comando: 'cat /srv/loja/LEIA-ME' },
        { texto: 'Tire o pedido do caminho, sem apagar.', comando: `mv ${RUIM} /srv/loja/fila/quarentena/` },
      ],
    },
    {
      quando: { nao: { disco: { usoAbaixoDe: 85 } } },
      passos: [
        { texto: 'O disco ainda está acima de 85%. O registro da fila é o maior arquivo do servidor.', comando: 'du -sh /var/lib/docker/*' },
        { texto: 'Esvazie o registro.', comando: "truncate -s 0 $(docker inspect --format '{{.LogPath}}' fila)" },
      ],
    },
    { quando: { site: 'no-ar' }, passos: [{ texto: 'Tudo no lugar e a causa foi embora. Pode encerrar o chamado.' }] },
  ],
  provaHoras: 5,
  causa: 'Um pedido gravado pela metade fez a fila repetir o mesmo erro milhares de vezes por segundo. O registro dela não tinha limite de tamanho e encheu o disco; sem espaço, o banco caiu, e o Docker desistiu de religar.',
}
