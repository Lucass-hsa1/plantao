# Memória esgotada: achar o culpado, não a vítima

Vale para qualquer servidor Linux.

## Como reconhecer

- Um contêiner saiu com código 137 e ninguém deu `docker kill`.
- O registro dele termina de repente, sem mensagem de erro.
- O kernel deixou escrito:

```bash
dmesg -T | grep -i 'killed process'
journalctl -k | grep -i oom
```

## Quem morreu raramente é o culpado

Quando a memória acaba, o kernel escolhe um processo para matar, e o tamanho pesa muito na escolha. Um banco de dados costuma ser o maior, então é ele que cai, mesmo quando quem cresceu foi outro.

Repare também em `constraint` na linha do kernel:

- `CONSTRAINT_NONE`: faltou memória na máquina inteira. Procure fora do contêiner que caiu.
- `CONSTRAINT_MEMCG`: o contêiner bateu no próprio limite. O problema é dele.

## Achar quem está segurando

```bash
free -h
docker stats --no-stream
ps aux --sort=-%mem | head
```

Em `free`, a coluna que importa é `available`, não `free`. No `ps`, some os processos do mesmo contêiner: quatro de 1 GB não aparecem no topo, mas são 4 GB.

## Resolver

1. Pare o crescimento: tire do caminho a tarefa que carrega tudo na memória.
2. Reinicie **só** o contêiner que cresceu. Memória já pega não volta sozinha.
3. Ligue de volta quem foi morto. Com `on-failure:N`, o Docker já desistiu.

Se não der para tirar a tarefa, ponha um limite. O contêiner cai sozinho, sem levar os outros:

```bash
docker update --memory 1g --memory-swap 1g NOME
```

## No dia seguinte

- Limite de memória em todo contêiner que processa pedido de usuário.
- O banco mais protegido que o resto: `oom_score_adj: -500` no compose.
- Relatório grande lê em partes e grava em partes.
- Alerta quando `available` ficar abaixo de 15%.
