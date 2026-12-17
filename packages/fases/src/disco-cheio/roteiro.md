# Disco cheio num servidor com Docker

Vale para qualquer servidor com contêineres, não só para o do jogo.

## Como reconhecer

- O site responde 500 e o banco aparece como `Exited` em `docker ps -a`.
- No registro do banco há `No space left on device`.
- `df -h` mostra 100% em `/`.

Se `df -h` mostra espaço e mesmo assim nada grava, confira `df -i`: podem ter acabado os inodes (muitos arquivos pequenos), não os bytes.

## Antes de apagar qualquer coisa

`docker system prune` remove **contêineres parados**. Com o banco caído, ele é um contêiner parado. Os dados ficam no volume, mas você passa a ter um segundo problema. Com `docker volume prune -a`, um volume cujo contêiner foi removido vai embora também, com os dados.

## Abrir espaço, do mais seguro ao menos

1. Sobras de construção. Nada em uso depende delas.

```bash
docker builder prune -f
```

2. O diário do sistema.

```bash
journalctl --vacuum-size=100M
```

3. Registro de contêiner sem limite. Esse costuma ser o grosso.

```bash
find /var/lib/docker/containers -name '*-json.log' -size +500M
truncate -s 0 $(docker inspect --format '{{.LogPath}}' NOME)
```

Use `truncate`, não `rm`. O Docker mantém o arquivo aberto: apagado, ele some da listagem e continua ocupando o disco até o contêiner reiniciar. `lsof +L1` mostra esses casos.

4. Imagens antigas. Guarde ao menos a versão anterior, para poder voltar atrás.

```bash
docker images
docker rmi NOME:VERSAO
```

## Religar

Com `restart: on-failure:N`, o Docker desiste depois de N tentativas. Abrir espaço não traz o banco de volta.

```bash
docker start NOME
docker logs --tail 20 NOME
```

## Achar a causa

Olhe o disco duas vezes, com um minuto de diferença. Se ele encolheu, alguém está escrevendo agora.

```bash
docker logs --tail 20 NOME
```

Mensagem repetida sem pausa quer dizer laço de erro: um item da fila com defeito, uma senha trocada, um serviço que não responde. Tire o item do caminho sem apagar. Ele é a prova, e pode ser o pedido de alguém.

## No dia seguinte

- Limite o registro em `/etc/docker/daemon.json` e recrie os contêineres (a opção só vale para os novos):

```json
{ "log-driver": "json-file", "log-opts": { "max-size": "20m", "max-file": "3" } }
```

- A fila deve esperar cada vez mais entre tentativas e separar sozinha o item que falhou algumas vezes.
- Alerta de disco em 80%, e não só quando o site cai.
- Faxina de imagens e de sobras de construção por limite de espaço, não por calendário.
