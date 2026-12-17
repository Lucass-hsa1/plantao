# Processador em 100% por um comando que não morreu

Vale para qualquer servidor em que alguém rode `docker exec` por script.

## Como reconhecer

- O site responde 504 ou fica muito lento, mas nenhum contêiner caiu.
- `uptime` mostra carga bem acima do número de núcleos (`nproc`).
- Em `top`, a maior parte do tempo é `sy` (kernel), não `us` (programas).
- Há muitos processos iguais, abertos em horários regulares.

## O que aconteceu

Três coisas se somam:

1. `grep -R texto /` entra em `/proc` e `/sys`. Ali não há arquivos, e sim portas para o kernel. Algumas leituras nunca terminam.
2. O limite estava do lado errado. Em `timeout 10 docker exec web grep ...`, o `timeout` encerra o cliente `docker exec`. Quem roda o `grep` é o Docker, dentro do contêiner, e ele não fica sabendo. O mesmo vale para Ctrl+C sem `-t`.
3. Um agendamento repetiu isso a cada poucos minutos.

## Resolver

1. Veja a linha de comando e o horário de cada um:

```bash
ps -eo pid,etime,pcpu,args --sort=-pcpu | head -n 15
```

2. Descubra de que contêiner é um processo:

```bash
cat /proc/PID/cgroup
docker top NOME
```

3. Encerre só os fantasmas. Não é preciso reiniciar contêiner nenhum:

```bash
pkill -f 'grep -R'
```

4. Procure quem abriu, ou eles voltam:

```bash
journalctl -u cron -n 20
grep -r grep /etc/cron.d
```

Parar o cron inteiro segura o problema, mas leva junto as cópias de segurança da madrugada.

## Fazer a busca do jeito certo

Limite por dentro e só na pasta do programa:

```bash
docker exec NOME timeout 10 grep -R --exclude-dir=node_modules TEXTO /app
```

## No dia seguinte

- Alerta de carga por núcleo, e não só de site fora do ar.
- Limite de processador por contêiner (`docker update --cpus`), para um não derrubar os outros.
- Depois de qualquer varredura, confira se não sobrou nada: `pgrep -af 'grep|find'`.
