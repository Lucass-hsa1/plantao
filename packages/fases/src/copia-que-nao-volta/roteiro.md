# Restaurar um banco quando a cópia pode não prestar

Os exemplos são do PostgreSQL em Docker, mas a ordem vale para qualquer banco.

## Como reconhecer

- O banco não sobe, e o registro fala em `could not locate a valid checkpoint record`, `invalid page` ou `could not read block`.
- Religar não muda nada: os arquivos é que estão estragados.

## Antes de tudo, não apague o banco estragado

Ele pode ter os dados que a cópia não tem. Guarde ao lado:

```bash
docker stop banco
mv PASTA_DE_DADOS PASTA_DE_DADOS-estragada
```

`pg_resetwal` aparece em muita resposta de fórum. Ele descarta gravações e pode piorar o estrago. Só use numa segunda cópia da pasta.

## Conferir a cópia antes de usar

Existir não basta. Confira três coisas:

1. O tamanho, comparado com os dias anteriores. Um `.gz` de 20 bytes é o nada comprimido.

```bash
ls -lh /pasta/das/copias
```

2. Se o arquivo está inteiro:

```bash
gzip -t copia.sql.gz && echo inteira
```

3. Se o banco chegou ao fim ao ser exportado:

```bash
zcat copia.sql.gz | tail -n 3
```

A última linha precisa ser `PostgreSQL database dump complete`.

## Restaurar num banco vazio

```bash
docker start banco
zcat copia.sql.gz | docker exec -i banco psql -v ON_ERROR_STOP=1 -U USUARIO BANCO
docker exec banco psql -U USUARIO BANCO -c 'select count(*), max(criado) from pedidos'
```

A última linha diz até que dia os dados voltaram. Avise quem precisa saber.

## Por que a cópia saiu vazia

Em `pg_dump | gzip > arquivo`, quem decide o resultado é o `gzip`, o último da fila. Se o `pg_dump` falhar, o `gzip` comprime a entrada vazia, sai com sucesso e o arquivo aparece na pasta com a data certa.

```bash
#!/bin/bash
set -euo pipefail
docker exec banco pg_dump -U USUARIO BANCO | gzip > copia.tmp
gzip -t copia.tmp
[ "$(stat -c %s copia.tmp)" -gt 1000000 ]
mv copia.tmp "copia-$(date +%F).sql.gz"
```

Com `pipefail`, a falha do primeiro derruba o script. O arquivo só ganha o nome final depois de conferido.

## No dia seguinte

- Um teste de restauração por semana, automático, num banco descartável. É a única prova de que a cópia serve.
- Alerta quando a cópia do dia faltar ou for bem menor que a de ontem.
- Uma cópia fora do servidor.
- Só apague as antigas depois de confirmar que a nova está boa.
