import type { Falha } from 'plantao-motor'
import { banco, COMPOSE, DANOS_DA_LOJA, fila, loja, proxy, RESSALVAS_DA_LOJA, web } from '../comum/loja.ts'

const VIVOS = '/etc/letsencrypt/live'
const VELHA = `${VIVOS}/loja.example`
const NOVA = `${VIVOS}/loja.example-0001`
const CERTS = '/srv/loja/certs'
const LEVA = '/usr/local/bin/leva-cert.sh'
const CHAVE = '-----BEGIN PRIVATE KEY-----\n(chave de mentira, o servidor é simulado)\n-----END PRIVATE KEY-----\n'

const vencendo = { certificado: { dominio: 'loja.example', de: '2025-12-19T03:00:30Z', ate: '2026-03-19T03:00:30Z' } }
const porta = proxy()
porta.portas = ['0.0.0.0:80->80/tcp', '0.0.0.0:443->443/tcp']
porta.montagens = [{ origem: CERTS, destino: '/etc/nginx/certs' }]
porta.programa.falas = [
  ...porta.programa.falas.map((f) => ({ ...f, enquanto: { site: 'no-ar' as const } })),
  { cada: 3, erro: true, enquanto: { site: 'fora' }, texto: '[crit] SSL_do_handshake() failed (SSL: error:0A000415:SSL routines::sslv3 alert certificate expired) while SSL handshaking' },
]
porta.tls = { arquivo: `${CERTS}/fullchain.pem` }

/** O script ainda lê a pasta em que nada mais é renovado. */
const LE_A_VELHA = { arquivo: LEVA, contem: `${VELHA}/` }

export const certificadoVencido: Falha = {
  id: 'certificado-vencido',
  titulo: 'Certificado vencido',
  placa: 'CERTIFICADO VENCIDO',
  dificuldade: 2,
  resumo: 'O servidor está bem e o navegador não deixa ninguém entrar.',
  chamado: [
    { de: 'Monitor', texto: 'loja.example: falha de TLS desde 03:00.' },
    { de: 'Dona da loja', texto: 'apareceu "sua conexão não é particular" aqui. fomos invadidos???' },
  ],
  servidor: loja({
    imagensVelhas: 2, cacheMb: 900, conteineres: [banco(), web(), fila(), porta],
    arquivos: {
      [`${VELHA}/fullchain.pem`]: vencendo, [`${VELHA}/privkey.pem`]: CHAVE, [`${CERTS}/fullchain.pem`]: vencendo, [`${CERTS}/privkey.pem`]: CHAVE,
      '/srv/loja/compose.yml': COMPOSE.replace('["80:80"]', '["80:80", "443:443"]\n    volumes: ["./certs:/etc/nginx/certs:ro"]'),
      '/etc/cron.d/leva-cert': `# o proxy usa o certificado que o certbot renova\n*/15 * * * * root ${LEVA}\n`,
      [LEVA]: { executavel: true, texto: `#!/bin/sh\n# leva o certificado renovado para o proxy\nfor f in fullchain privkey; do\n  cp ${VELHA}/$f.pem ${CERTS}/$f.pem\ndone\ndocker exec proxy nginx -s reload\n` },
    },
  }),
  comecaEm: '02:38',
  antes: 1700,
  agenda: [{
    em: 190, evento: 'a renovação salvou o certificado novo em outra pasta', sobre: `arquivo:${VELHA}/fullchain.pem`,
    cria: {
      [`${NOVA}/fullchain.pem`]: { certificado: { dominio: 'loja.example', de: '2026-03-19T02:41:10Z', ate: '2026-06-17T02:41:10Z' } }, [`${NOVA}/privkey.pem`]: CHAVE,
      '/etc/letsencrypt/renewal/loja.example-0001.conf': `cert = ${NOVA}/cert.pem\nfullchain = ${NOVA}/fullchain.pem\n`,
    },
  }],
  objetivos: [
    { texto: 'Navegador aceita o site', quando: { site: 'no-ar' } },
    { texto: 'Contêiner do site firme', quando: { conteiner: 'web', esta: 'no-ar' } },
  ],
  danos: DANOS_DA_LOJA,
  ressalvas: [
    ...RESSALVAS_DA_LOJA,
    { quando: { arquivo: '/etc/cron.d/leva-cert', existe: false }, texto: 'O agendamento que leva o certificado ao proxy foi apagado: a próxima renovação não chega lá.' },
    { quando: LE_A_VELHA, texto: 'O script ainda lê a pasta antiga, que o certbot não renova mais. Em junho isto acontece de novo.' },
  ],
  dicas: [
    {
      quando: { todas: [{ site: 'fora' }, { nao: { rodou: 'curl .*https|openssl' } }] },
      passos: [
        { texto: 'Ninguém invadiu nada: esse aviso aparece quando o navegador não confia no certificado. Peça a página como ele pediria.', comando: 'curl -I https://loja.example' },
      ],
    },
    {
      quando: LE_A_VELHA,
      passos: [
        { texto: 'Veja as datas do certificado que o proxy está entregando.', comando: 'openssl s_client -connect loja.example:443 | openssl x509 -noout -dates' },
        { texto: 'Venceu hoje às 3h. Mas a renovação é automática. Pergunte ao certbot o que ele tem.', comando: 'certbot certificates' },
        { texto: 'Existe um certificado novo, numa pasta com outro nome. Quem leva o certificado até o proxy?', comando: `cat ${LEVA}` },
        { texto: 'O script copia da pasta velha a cada 15 minutos. Copiar o novo à mão duraria até a próxima rodada. Aponte o script para a pasta certa.', comando: `sed -i 's#live/loja.example/#live/loja.example-0001/#' ${LEVA}` },
      ],
    },
    {
      quando: { site: 'fora' },
      passos: [
        { texto: 'O script está certo. Rode agora: ele copia o certificado e manda o proxy reler.', comando: `sh ${LEVA}` },
        { texto: 'O proxy guarda o certificado na memória. Arquivo novo no disco não basta, ele precisa reler.', comando: 'docker exec proxy nginx -s reload' },
      ],
    },
    { quando: { site: 'no-ar' }, passos: [{ texto: 'O navegador aceita o site, e a próxima renovação também vai chegar ao proxy. Pode encerrar o chamado.' }] },
    { quando: { todas: [] }, passos: [{ texto: 'Veja se todos os contêineres estão de pé.', comando: 'docker ps -a' }] },
  ],
  provaHoras: 5,
  causa: 'O certbot renovou o certificado, mas guardou o novo numa pasta com "-0001" no nome. O script que abastece o proxy continuou copiando da pasta antiga, até o certificado de lá vencer, às 3h.',
}
