/**
 * O formato do servidor simulado. Tudo aqui é dado puro (dá para virar JSON):
 * o comportamento mora em `servidor.ts` e nos comandos.
 */

export const KB = 1024
export const MB = 1024 * KB
export const GB = 1024 * MB

// ── Sistema de arquivos ─────────────────────────────────────────────────────

export interface Arquivo {
  tipo: 'arq'
  tamanho: number
  /** Texto do arquivo. Sem ele, o arquivo só tem tamanho (imagem, banco, backup). */
  conteudo?: string
  /** Registro de um contêiner: o texto vem das últimas linhas guardadas nele. */
  registroDe?: string
  executavel?: boolean
  dono: string
  mtime: number
  inode: number
}
export interface Pasta {
  tipo: 'dir'
  filhos: Record<string, No>
  dono: string
  mtime: number
  inode: number
}
export type No = Arquivo | Pasta

// ── Processos ───────────────────────────────────────────────────────────────

export type Sinal = 'HUP' | 'INT' | 'KILL' | 'TERM' | 'STOP' | 'CONT' | 'QUIT' | 'USR1'

export interface Processo {
  pid: number
  ppid: number
  usuario: string
  /** Nome curto (o que `pkill` compara sem `-f`). */
  nome: string
  /** Linha de comando inteira. */
  comando: string
  estado: 'R' | 'S' | 'D' | 'T' | 'Z'
  /** Núcleos que ele usaria se estivesse sozinho. */
  cpuQuer: number
  /** Núcleos que conseguiu no último segundo. */
  cpuTem: number
  /** Parte da CPU gasta dentro do kernel (0 a 1). */
  cpuKernel: number
  cpuSegundos: number
  memMb: number
  inicio: number
  conteiner?: string
  pidInterno?: number
  /** Processo número 1 do contêiner: se morre, o contêiner cai. */
  principal?: boolean
  ignoraTerm?: boolean
  /** Evento que registrou o nascimento, usado na corrente de causa. */
  evento?: number
}

/** Arquivo apagado que alguém ainda mantém aberto: some do `ls`, continua no disco. */
export interface Orfao {
  caminho: string
  inode: number
  tamanho: number
  conteiner: string
}

// ── Condições: a linguagem com que as falhas são descritas ──────────────────

export type Condicao =
  | { disco: { livreMb?: number; usoAbaixoDe?: number } }
  | { conteiner: string; esta: 'no-ar' | 'rodando' | 'parado' | 'ausente' | 'reiniciando' }
  | { arquivo: string; existe: boolean }
  | { arquivo: string; contem: string }
  | { arquivo: string; maiorQueMb: number }
  /** Procura pelo nome em qualquer pasta. */
  | { arquivoChamado: string; existe: boolean }
  | { processos: string; noMaximo: number }
  | { servico: string; ativo: boolean }
  | { site: 'no-ar' | 'fora' | 'lento' }
  | { cargaPorNucleoAbaixoDe: number }
  | { memoriaLivreMb: number }
  | { rodou: string }
  | { todas: Condicao[] }
  | { alguma: Condicao[] }
  | { nao: Condicao }

// ── Contêineres ─────────────────────────────────────────────────────────────

export interface Necessidade {
  de: Condicao
  /** `morre` derruba o contêiner; `erra` mantém de pé, mas respondendo erro. */
  senao: 'morre' | 'erra'
  codigo?: number
  registro: string[]
  /** Como a corrente de causa descreve isto. */
  porque: string
}

export interface Fala {
  /** Segundos entre uma linha e outra. */
  cada: number
  /** `{n}` vira um número crescente, `{ms}` a latência atual do site. */
  texto: string | string[]
  erro?: boolean
  enquanto?: Condicao
  /** Quanto isto engorda o arquivo de registro, para laços que escrevem sem parar. */
  bytesPorSegundo?: number
  /** Com `bytesPorSegundo`, como a corrente de causa descreve isto. */
  porque?: string
}

export interface Programa {
  comando: string
  nome: string
  usuario: string
  cpu: number
  cpuKernel?: number
  memMb: number
  vazaMbPorMinuto?: number
  filhos?: { comando: string; nome: string; cpu: number; memMb: number }[]
  /** Segundos entre nascer e começar a atender. */
  partida: number
  aoSubir: string[]
  aoFicarPronto: string[]
  aoParar: string[]
  precisa: Necessidade[]
  falas: Fala[]
}

export interface Politica {
  nome: 'no' | 'always' | 'unless-stopped' | 'on-failure'
  maximo?: number
}

export interface DefConteiner {
  nome: string
  imagem: string
  politica: Politica
  programa: Programa
  portas?: string[]
  /** caminho no servidor → caminho dentro do contêiner */
  montagens?: { origem: string; destino: string; volume?: string }[]
  /** arquivos próprios do contêiner (caminho interno → texto) */
  arquivos?: Record<string, string>
  limiteCpus?: number
  limiteMemMb?: number
  temSaude?: boolean
}

export interface LinhaRegistro { t: number; erro: boolean; texto: string }

export interface Conteiner {
  id: string
  def: DefConteiner
  imagemId: string
  estado: 'created' | 'running' | 'restarting' | 'exited'
  saida: number
  criado: number
  iniciado: number
  terminado: number
  reinicios: number
  pronto: boolean
  errando?: string
  saude: 'starting' | 'healthy' | 'unhealthy'
  falhasSaude: number
  oom: boolean
  /** parado de propósito: política de reinício não se aplica */
  paradoNaMao: boolean
  proximaTentativa?: number
  registros: LinhaRegistro[]
  contadorFala: number
  proximoPid: number
}

export interface Imagem {
  id: string
  repositorio: string
  etiqueta: string
  tamanho: number
  criada: number
  /** Dá para baixar de novo? Imagem construída na máquina, não. */
  publica: boolean
}

export interface Servico {
  nome: string
  descricao: string
  ativo: boolean
  processo?: { comando: string; nome: string; memMb: number }
}

// ── Corrente de causa ───────────────────────────────────────────────────────

export type TipoEvento = 'origem' | 'ruim' | 'aviso' | 'bom' | 'neutro' | 'comando' | 'dano'

export interface Evento {
  id: number
  t: number
  tipo: TipoEvento
  /** Sobre o que é: `disco`, `site`, `conteiner:banco`, `arquivo:/x`... */
  sobre: string
  texto: string
  causas: number[]
}

export interface Medida {
  t: number
  cpuUsuario: number
  cpuKernel: number
  carga: number
  memoria: number
  disco: number
  latencia: number
  http: number
}

export interface Dano { t: number; texto: string; fatal: boolean; id: string }

export interface Estado {
  agora: number
  inicio: number
  maquina: { nome: string; nucleos: number; memMb: number; discoBytes: number; kernel: string; dominio: string }
  raiz: Pasta
  orfaos: Orfao[]
  processos: Processo[]
  conteineres: Conteiner[]
  imagens: Imagem[]
  servicos: Servico[]
  diario: { t: number; unidade: string; texto: string }[]
  kernel: { t: number; texto: string }[]
  eventos: Evento[]
  /** Evento vigente sobre cada coisa. */
  fatos: Record<string, number>
  carga: [number, number, number]
  site: { http: number; latencia: number; desde: number; foraDesde?: number; segundosFora: number; rota: string[] }
  medidas: Medida[]
  sequencia: { pid: number; inode: number; evento: number; aleatorio: number }
}

// ── Definição de uma falha ──────────────────────────────────────────────────

export type SementeArquivo =
  | string
  | { texto: string; executavel?: boolean; dono?: string }
  | { mb: number; dono?: string; diasAtras?: number }

export interface DefServidor {
  nome: string
  dominio: string
  nucleos: number
  memMb: number
  discoGb: number
  arquivos: Record<string, SementeArquivo>
  imagens: { nome: string; mb: number; diasAtras: number; publica?: boolean }[]
  cacheDeBuildMb: number
  /** Na ordem em que sobem. */
  conteineres: DefConteiner[]
  compose: { pasta: string }
  servicos: Servico[]
  /** Caminho de um pedido até a resposta. */
  rota: string[]
  processosExtras?: { comando: string; nome: string; usuario: string; cpu: number; memMb: number }[]
}

export interface Dica {
  /** A primeira dica cuja condição vale é a da vez. */
  quando: Condicao
  /** Do mais vago ao mais direto. */
  passos: { texto: string; comando?: string }[]
}

export interface Falha {
  id: string
  titulo: string
  /** Gravado no painel de alarmes. */
  placa: string
  dificuldade: 1 | 2 | 3
  resumo: string
  /** O que chega no celular de quem está de plantão. */
  chamado: { de: string; texto: string }[]
  servidor: DefServidor
  /** Hora em que a simulação começa, antes da queda. */
  comecaEm: string
  /** Segundos simulados antes de a pessoa assumir. A queda acontece aqui dentro. */
  antes: number
  /** Coisas que acontecem sozinhas, contadas do começo da simulação. */
  agenda: { em: number; cria: Record<string, SementeArquivo>; evento: string }[]
  objetivos: { texto: string; quando: Condicao }[]
  danos: { id: string; quando: Condicao; texto: string; fatal?: boolean }[]
  ressalvas: { quando: Condicao; texto: string }[]
  dicas: Dica[]
  /** Horas que o servidor roda sozinho depois que a pessoa encerra o chamado. */
  provaHoras: number
  causa: string
}
