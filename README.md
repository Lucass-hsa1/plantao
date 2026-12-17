# Plantão

São 3 da manhã e o servidor caiu. Você recebe um terminal, quatro gráficos e um relógio. Precisa achar a causa e resolver sem piorar.

**[Jogar agora](https://lucasaraujo-dev.com/plantao/)**, sem cadastro, no computador ou no celular.

É um jogo de navegador. O servidor é simulado: disco, processos, contêineres, cron e rede existem só na memória da página. Nenhum comando sai dali.

![Painel com os sete alarmes](capturas/inicio.png)

## Rodar

Precisa de Node 22 ou mais novo.

```bash
npm install
npm run dev
```

| Comando | O que faz |
| --- | --- |
| `npm run build` | gera a página estática em `apps/jogo/dist` |
| `npm run teste` | roda os testes |
| `npm run tipos` | confere os tipos |
| `npm run terminal -- memoria-no-fim` | joga uma fase no terminal, sem navegador |
| `npm run motor` | gera o motor como pacote em `packages/motor/dist` |

## As fases

| Fase | Dificuldade | O que ela cobra |
| --- | --- | --- |
| Disco cheio | fácil | abrir espaço sem apagar o banco parado |
| Reinício em laço | fácil | consertar a origem, não a cópia |
| Banco calado | médio | perceber que o alerta também quebrou |
| Certificado vencido | médio | separar o que está no disco do que está na memória |
| Memória no fim | médio | não confundir a vítima com o culpado |
| CPU 100% | médio | achar um processo que ninguém matou |
| Cópia que não volta | difícil | conferir a cópia antes de confiar nela |

Cada fase termina com um roteiro que serve para um servidor de verdade. Eles também podem ser lidos direto em `packages/fases/src/*/roteiro.md`.

Quem não conhece Linux pode pedir dicas. Elas dependem do estado do servidor, então continuam valendo se a pessoa tentar outra coisa antes. No celular, os comandos são montados por peças, sem digitar.

![O jogo no celular](capturas/celular.png)

## Por dentro

O botão "Por dentro" mostra o estado real da simulação enquanto se joga: o caminho de um pedido, quem usa a memória e o disco, o que cada comando mudou e a corrente que liga a causa à queda. Cada elo da corrente se abre quando a pessoa olha o lugar certo no terminal.

![Por dentro, na fase da memória](capturas/por-dentro.png)

## Arquitetura

```
packages/motor   o servidor simulado: shell, comandos, processos, contêineres, cron
packages/fases   as sete falhas, descritas como dados, e os roteiros
apps/jogo        a tela
```

A dependência só vai para baixo. O motor não conhece as fases nem o navegador.

```
 linha digitada ──► análise ──► árvore ──► comando (gerador)
                                              │ lê e muda
 relógio, 1 s ──► processos, contêineres, ──► Estado (JSON puro) ──► tela, gráficos,
                  cron, kernel, rede               │                 Por dentro
                                                   └──► eventos com causa ──► corrente
```

Por onde começar a ler:

- `packages/motor/src/servidor.ts`: o relógio e o que acontece a cada segundo.
- `packages/motor/src/shell/`: a análise da linha e a execução.
- `packages/motor/src/plantao.ts`: o turno, as dicas e a prova final.
- `packages/fases/src/reinicio-em-laco/falha.ts`: uma fase inteira.

## Decisões

**A falha acontece de verdade.** A fase não começa com o servidor já quebrado. O motor simula a partir de minutos ou horas antes (2 h 18 min no Banco calado), solta o problema e deixa a queda vir sozinha. Por isso registros, horários e gráficos concordam entre si.

**O fim é uma prova, não uma lista de passos.** Ao encerrar o chamado, o servidor roda cinco horas simuladas sem ninguém. Se a causa ficou, o site cai de novo e o telefone toca. Qualquer conserto que funcione é aceito, inclusive os que ninguém previu. Duas fases têm ainda um ensaio de madrugada, porque nelas o site no ar não prova nada: o banco é derrubado de novo para ver se alguém é avisado, e a cópia das 4h é conferida.

**Todo acontecimento guarda sua causa.** Quando algo muda, o motor grava um evento apontando para os que o provocaram. A corrente do "Por dentro" sai daí, sem texto escrito por fase.

**Comandos são geradores.** Um comando demorado entrega o controle a cada segundo simulado. Assim `sleep`, `top`, `find` e um `while true` convivem com o relógio e com o Ctrl+C, sem threads.

**Um shell só.** O que a pessoa digita, os scripts do servidor e o cron passam pelo mesmo interpretador. Dá para consertar um script com `sed` e o cron das 4h vai rodar a versão consertada.

**Fases são dados.** Uma falha é um objeto sem funções. `validarFalha` recusa uma fase que cita um contêiner inexistente, que já começa resolvida ou que não tem dica para o começo.

**Melhor dizer que não sabe.** Um comando que existe no Linux, mas não aqui, responde isso com todas as letras e sugere outro. O simulador não inventa uma saída.

**Sem framework.** A tela é TypeScript e CSS. O estado já vive no motor, e a página só o desenha.

## Usar o motor sozinho

O motor não tem dependências e não usa nada do navegador. Para usá-lo em outro projeto:

```bash
npm run motor
npm install /caminho/para/plantao/packages/motor/dist
```

```js
import { Plantao, validarFalha, hora } from 'plantao-motor'

console.log(validarFalha(minhaFalha))          // [] quando dá para jogar

const p = new Plantao(minhaFalha)              // a queda já aconteceu
for (const { evento } of p.correnteDaQueda()) console.log(hora(evento.t), evento.texto)

const { saida, codigo } = p.srv.executar('docker logs --tail 5 site')
p.avancar(30)                                  // 30 segundos simulados
console.log(p.encerrar().desfecho)             // 'resolvido', 'voltou' ou 'perda'
```

A mesma semente e os mesmos comandos dão sempre o mesmo resultado.

`packages/motor/exemplos/do-zero.ts` é a menor fase possível, num arquivo só, e roda assim:

```bash
node --experimental-strip-types packages/motor/exemplos/do-zero.ts
```

## Criar uma fase

1. Copie `packages/fases/src/reinicio-em-laco` com outro nome.
2. Em `falha.ts`, descreva o servidor, o que acontece na `agenda` e os `objetivos`. O tipo `Falha`, em `packages/motor/src/tipos.ts`, explica cada campo.
3. Escreva as dicas da mais vaga à mais direta e, por último, o `roteiro.md`.
4. Some a fase à lista em `packages/fases/src/index.ts`.

Os testes pegam a fase nova sozinhos: ela precisa ser válida, ter uma corrente até a origem e chegar ao fim seguindo só as dicas.

## Testes

124 testes, em três grupos:

- **Shell:** aspas, canos, redirecionamento, laços, erros de sintaxe e códigos de saída.
- **Servidor:** disco, arquivo apagado que segue aberto, falta de memória, reinícios e cron.
- **Fases:** para cada uma, o conserto completo, os consertos pela metade e os erros que custam caro.

## Números

Mediana de 5 execuções em Node 22, num servidor virtual com processador Skylake, seguindo as dicas até o fim.

| Fase | Simulado antes de você chegar | Tempo para simular | Prova de 5 h |
| --- | --- | --- | --- |
| Disco cheio | 28 min | 98 ms | 671 ms |
| Reinício em laço | 13 min | 22 ms | 569 ms |
| Banco calado | 2 h 18 min | 181 ms | 608 ms |
| Certificado vencido | 28 min | 42 ms | 515 ms |
| Memória no fim | 24 min | 40 ms | 696 ms |
| CPU 100% | 20 min | 76 ms | 549 ms |
| Cópia que não volta | 15 min | 31 ms | 507 ms |

- **Tamanho:** 216 KB de JavaScript (77 KB com gzip) e 25 KB de CSS (7 KB com gzip).
- **Abertura:** 2,1 s até o painel aparecer, com a rede limitada a 1,6 Mbit/s, 150 ms de atraso e sem gzip. Sem limite, 0,3 s.
- **Estado do servidor:** cerca de 400 KB em JSON depois da noite inteira.

## Limites

- São 88 comandos, com as opções mais usadas de cada um. Não há editor de texto: arquivos se mudam com `sed -i`, `echo` e `mv`.
- O shell cobre o que aparece em scripts de manutenção. Não há funções, vetores nem controle de tarefas (`fg`, `bg`).
- Arquivos grandes têm tamanho, mas não conteúdo.
- CPU, memória e latência seguem um modelo simples, feito para a causa ser encontrável, não para medir desempenho.
- A loja, os nomes e os incidentes são inventados.

## Licença

[MIT](LICENSE), de Lucas Araújo. As fontes B612, Barlow Condensed e Inconsolata usam a SIL Open Font License.
