import type { Falha } from 'plantao-motor'
import { banco, DANOS_DA_LOJA, fila, loja, proxy, RESSALVAS_DA_LOJA, web } from '../comum/loja.ts'

const PASTA = '/srv/loja/config'
const OFICIAL = `${PASTA}/oficial.json`
const EM_USO = `${PASTA}/web.json`
const APLICA = '/usr/local/bin/aplica-config.sh'

const config = (espera: string) => `{\n  "porta": 3000,\n  "banco": "postgres://banco:5432/loja",\n  "espera": ${espera}\n  "fila": "/app/fila"\n}\n`
const BOA = config('20,')

const site = web()
site.montagens = [{ origem: PASTA, destino: '/app/config' }]
site.programa.precisa.unshift({
  de: { arquivo: EM_USO, json: true }, soNaPartida: true, senao: 'morre', porque: 'não conseguiu ler a própria configuração',
  registro: ['/app/config/web.json:5', '  "fila": "/app/fila"', '  ^', "SyntaxError: Expected ',' or '}' after property value in JSON at position 77 (line 5 column 3)", '    at JSON.parse (<anonymous>)', '    at lerConfig (file:///app/app.js:12:15)', 'Node.js v22.9.0'],
})

export const reinicioEmLaco: Falha = {
  id: 'reinicio-em-laco',
  titulo: 'Reinício em laço',
  placa: 'REINÍCIO EM LAÇO',
  dificuldade: 1,
  resumo: 'O site sobe, morre em segundos e sobe de novo.',
  chamado: [
    { de: 'Monitor', texto: 'loja.example fora do ar. HTTP 502 desde as 3 em ponto.' },
    { de: 'Colega', texto: 'ué, eu só aumentei o tempo de espera de 20 para 30 segundos e fui dormir. nem reiniciei nada' },
  ],
  servidor: loja({
    imagensVelhas: 2, cacheMb: 900, conteineres: [banco(), site, fila(), proxy()],
    arquivos: {
      [EM_USO]: BOA, [OFICIAL]: BOA, [`${OFICIAL}.anterior`]: BOA,
      '/etc/cron.d/aplica-config': `# a configuração oficial manda\n*/10 * * * * root ${APLICA}\n`,
      [APLICA]: { executavel: true, texto: `#!/bin/sh\n# se a configuração oficial mudou, leva para o site e reinicia\nif ! cmp -s ${OFICIAL} ${EM_USO}; then\n  cp ${OFICIAL} ${EM_USO}\n  docker restart web\nfi\n` },
    },
  }),
  comecaEm: '02:50',
  antes: 790,
  agenda: [{ em: 380, evento: 'alguém salvou a configuração oficial sem uma vírgula', cria: { [OFICIAL]: config('30') } }],
  objetivos: [
    { texto: 'Site respondendo', quando: { site: 'no-ar' } },
    { texto: 'Contêiner do site firme', quando: { conteiner: 'web', esta: 'no-ar' } },
  ],
  danos: DANOS_DA_LOJA,
  ressalvas: [
    ...RESSALVAS_DA_LOJA,
    { quando: { arquivo: '/etc/cron.d/aplica-config', existe: false }, texto: 'O agendamento que aplica a configuração foi apagado: a próxima mudança não chega ao site.' },
    { quando: { nao: { arquivo: OFICIAL, json: true } }, texto: 'A configuração oficial continua quebrada.' },
    { quando: { todas: [{ arquivo: OFICIAL, json: true }, { nao: { arquivo: OFICIAL, contem: '"espera": 30' } }] }, texto: 'A mudança que o colega queria, espera de 30 segundos, ficou de fora.' },
  ],
  dicas: [
    {
      quando: { nao: { rodou: 'logs .*web' } },
      passos: [
        { texto: '502 quer dizer que o proxy está de pé, mas não acha o site atrás dele. Veja como estão os contêineres.', comando: 'docker ps -a' },
        { texto: '"Restarting" é um laço: ele sobe, morre, e o Docker tenta de novo. O motivo está no que ele escreve antes de morrer.', comando: 'docker logs --tail 8 web' },
      ],
    },
    {
      quando: { nao: { arquivo: OFICIAL, json: true } },
      passos: [
        { texto: 'O site não consegue ler a configuração. Olhe o fim da linha 4.', comando: `cat ${EM_USO}` },
        { texto: 'Falta uma vírgula. Antes de consertar: esse arquivo é mesmo o original? Veja o que rodou às 3h.', comando: 'journalctl -u cron -n 4' },
        { texto: 'O script copia a configuração oficial por cima da do site a cada 10 minutos. Se você consertar só a cópia, ele estraga de novo.', comando: `cat ${APLICA}` },
        { texto: 'Compare a oficial com a versão anterior.', comando: `diff ${OFICIAL}.anterior ${OFICIAL}` },
        { texto: 'Ponha a vírgula na oficial.', comando: `sed -i 's/"espera": 30$/"espera": 30,/' ${OFICIAL}` },
      ],
    },
    {
      quando: { nao: { arquivo: EM_USO, json: true } },
      passos: [{ texto: 'A oficial está certa. Aplique agora, sem esperar o próximo horário.', comando: `sh ${APLICA}` }],
    },
    { quando: { site: 'no-ar' }, passos: [{ texto: 'O site voltou com a configuração certa, e a oficial também está certa. Pode encerrar o chamado.' }] },
    {
      quando: { conteiner: 'web', esta: 'reiniciando' },
      passos: [{ texto: 'A configuração já está boa. O Docker espera cada vez mais entre as tentativas, até um minuto. Para não esperar, reinicie.', comando: 'docker restart web' }],
    },
    { quando: { todas: [] }, passos: [{ texto: 'Veja se todos os contêineres estão de pé.', comando: 'docker ps -a' }, { texto: 'O compose religa o que falta.', comando: 'cd /srv/loja && docker compose up -d' }] },
  ],
  provaHoras: 5,
  causa: 'A configuração oficial foi salva sem uma vírgula. Nada quebrou na hora, porque o site só lê o arquivo ao subir. Às 3h, um script agendado copiou a oficial para o site e o reiniciou; dali em diante ele morria ao ler a configuração, e o Docker o religava sem parar.',
}
