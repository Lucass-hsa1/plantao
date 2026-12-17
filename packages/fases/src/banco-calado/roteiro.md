# Serviço fora por horas e nenhum alerta

Vale para qualquer sistema com monitoramento. Aqui há dois problemas: o serviço caído e o alerta que não tocou.

## Primeiro, religar

```bash
docker ps -a
docker logs --tail 20 NOME
```

O código de saída diz se caiu ou se foi desligado:

- `Exited (0)` com "received fast shutdown request": alguém pediu. Antes de ligar, confirme que a manutenção acabou.
- Outro código: quebrou. Leia o motivo.

```bash
docker start NOME
```

## Depois, descobrir por que ninguém soube

Siga o caminho do alerta, do começo ao fim:

1. O vigia está agendado? `ls /etc/cron.d`, `systemctl list-timers`
2. Ele rodou? `journalctl -u cron -n 20`
3. Ele tem algum modo de silêncio, e ficou ligado?
4. Rodado à mão, ele acusa o problema?
5. A mensagem chega? Mande um aviso de teste e olhe o telefone.

## O teste que vale

Um alerta só está funcionando se você já o viu tocar. Desligue algo sem importância de propósito e espere:

```bash
docker stop NOME_DE_TESTE
```

## No dia seguinte

- Silêncio com prazo. Em vez de um arquivo que alguém precisa apagar, um que expira:

```bash
find /etc/vigia/silencio -mmin +60 -delete
```

- O vigia manda um sinal de vida para um serviço de fora. Se o sinal parar, o serviço de fora avisa. Assim, a queda do próprio vigia também aparece.
- O alerta mede o que o cliente vê (consegue comprar?), além de conferir se o contêiner existe.
- A manutenção vira um script só: cala, desliga, faz, liga e volta a vigiar, mesmo se falhar no meio (`trap`).
