# Contêiner que reinicia sem parar

Vale para qualquer contêiner com política de reinício automático.

## Como reconhecer

- `docker ps` mostra `Restarting (1)`, ou um `Up` que nunca passa de alguns segundos.
- O proxy responde 502: ele está de pé, quem fica atrás dele não.
- O contador de reinícios sobe:

```bash
docker inspect --format '{{.RestartCount}} {{.State.ExitCode}} {{.State.OOMKilled}}' NOME
```

## Descobrir por que ele morre

O motivo quase sempre está nas últimas linhas antes da queda:

```bash
docker logs --tail 30 NOME
```

`docker exec` não funciona num contêiner que está reiniciando. Leia os arquivos pelo lado de fora, na pasta montada.

O código de saída ajuda:

- `1`: o próprio programa desistiu (configuração, dependência, erro no código).
- `137`: levou um `kill -9`. Veja se `OOMKilled` é verdadeiro.
- `127`: o comando de partida não existe na imagem.

## Por que agora, se ninguém mexeu

Muitos programas só leem a configuração ao subir. Um erro salvo à tarde só aparece no próximo reinício, que pode ser de madrugada e automático. Pergunte o que reiniciou o contêiner, e não só o que está errado nele:

```bash
journalctl -u cron --since '1 hour ago'
ls -lt /pasta/da/configuracao
```

## Consertar no lugar certo

Se o arquivo quebrado é gerado ou copiado por um script, conserte a origem. Consertar só a cópia dura até a próxima rodada.

```bash
diff arquivo.anterior arquivo
docker restart NOME
```

O Docker dobra a espera entre as tentativas, até um minuto. Depois do conserto, o `restart` evita essa espera.

## No dia seguinte

- O script que aplica a configuração deve validá-la antes: `jq empty arquivo.json` para JSON, `nginx -t` para o nginx.
- Se a nova não subir, o script volta para a anterior sozinho.
- Alerta para contêiner que reiniciou mais de três vezes em dez minutos.
