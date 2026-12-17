import type { Falha } from 'plantao-motor'
import { DANOS_DA_LOJA, fila, banco, loja, proxy, RESSALVAS_DA_LOJA, web } from '../comum/loja.ts'

const AGENDA = '/etc/cron.d/procura-chave'
const SCRIPT = '/usr/local/bin/procura-chave.sh'

const filaCalma = fila()
filaCalma.programa.falas = [{ cada: 20, texto: 'fila: nada pendente' }]

const MUITOS = { nao: { processos: 'grep -R', noMaximo: 6 } } as const

export const comandoFantasma: Falha = {
  id: 'comando-fantasma',
  titulo: 'O comando que não morreu',
  placa: 'CPU 100%',
  dificuldade: 2,
  resumo: 'O processador está no teto e nada que roda ali deveria gastar tanto.',
  chamado: [
    { de: 'Monitor', texto: 'loja.example sem resposta. HTTP 504, tempo acima de 5 s.' },
    { de: 'Colega', texto: 'ontem deixei um script procurando onde a chave antiga ainda aparece. tem limite de 10 segundos, então não deve ser ele' },
  ],
  servidor: loja({
    imagensVelhas: 2, cacheMb: 900, conteineres: [banco(), web(), filaCalma, proxy()],
    arquivos: {
      [SCRIPT]: { executavel: true, texto: '#!/bin/sh\n# procura a chave antiga nos contêineres, no máximo 10 s em cada um\nfor c in web fila banco; do\n  timeout 10 docker exec $c grep -R CHAVE_ANTIGA / > /dev/null 2>&1\ndone\n' },
    },
  }),
  comecaEm: '02:51',
  antes: 1188,
  agenda: [{ em: 40, evento: 'alguém agendou uma busca pela chave antiga a cada 2 minutos', cria: { [AGENDA]: `# achar onde a chave antiga ainda aparece\n*/2 * * * * root ${SCRIPT}\n` } }],
  objetivos: [
    { texto: 'Site respondendo rápido', quando: { site: 'no-ar' } },
    { texto: 'Processador folgado', quando: { cargaPorNucleoAbaixoDe: 0.7 } },
    { texto: 'Banco no ar', quando: { conteiner: 'banco', esta: 'no-ar' } },
  ],
  danos: [
    ...DANOS_DA_LOJA,
    { id: 'web-parado', quando: { conteiner: 'web', esta: 'parado' }, texto: 'O contêiner do site foi parado de vez.' },
  ],
  ressalvas: RESSALVAS_DA_LOJA,
  dicas: [
    {
      quando: { todas: [MUITOS, { nao: { rodou: '^(ps|top|htop|pgrep)|docker (stats|top)' } }] },
      passos: [
        { texto: 'O 504 diz que o site demora demais para responder. Veja se a máquina está sem fôlego.', comando: 'uptime' },
        { texto: 'São 4 núcleos: carga muito acima de 4 é fila de espera. Veja quem está gastando.', comando: 'top' },
      ],
    },
    {
      quando: MUITOS,
      passos: [
        { texto: 'Há dezenas de `grep` e quase todo o tempo é do kernel ("sy"). Veja a linha de comando inteira de um deles.', comando: 'ps aux --sort=-%cpu | head -n 12' },
        { texto: 'Eles varrem a partir de "/", e aí entram em /proc, que nunca acaba. O limite de 10 segundos matou só quem pediu; a busca segue viva dentro dos contêineres.', comando: 'docker top web' },
        { texto: 'Encerre as buscas. Não é preciso reiniciar nada.', comando: 'pkill grep' },
      ],
    },
    {
      quando: { todas: [{ arquivo: AGENDA, existe: true }, { servico: 'cron', ativo: true }] },
      passos: [
        { texto: 'Aliviou, mas alguém abriu essas buscas. Se for automático, elas voltam.', comando: 'journalctl -u cron -n 6' },
        { texto: 'Veja o que está agendado.', comando: 'cat /etc/cron.d/procura-chave' },
        { texto: 'Tire o agendamento do caminho, guardando uma cópia para mostrar ao colega.', comando: `mv ${AGENDA} /root/` },
      ],
    },
    { quando: { site: 'no-ar' }, passos: [{ texto: 'As buscas acabaram e não têm como voltar. Pode encerrar o chamado.' }] },
    { quando: { todas: [] }, passos: [{ texto: 'Veja se todos os contêineres estão de pé.', comando: 'docker ps -a' }, { texto: 'O compose religa o que falta.', comando: 'cd /srv/loja && docker compose up -d' }] },
  ],
  provaHoras: 5,
  causa: 'Um script agendado procurava um texto a partir de "/" dentro de cada contêiner. A busca entrava em /proc e não acabava nunca. O limite de 10 segundos encerrava só o "docker exec" do lado de fora; a cada 2 minutos sobravam mais três buscas vivas, até faltar processador para o site.',
}
