# Certificado vencido com renovação automática

Vale para nginx, Caddy, HAProxy e qualquer programa que guarde o certificado na memória.

## Como reconhecer

- O navegador diz que a conexão não é particular, e o servidor está todo no ar.
- `curl` sai com código 60. Com `-k`, a página vem normal.

```bash
curl -I https://SITE
curl -I -k https://SITE
```

## São três certificados, não um

1. O que o site **entrega**:

```bash
openssl s_client -connect SITE:443 -servername SITE </dev/null | openssl x509 -noout -dates
```

2. O que está no **disco**, onde o proxy lê:

```bash
openssl x509 -in /caminho/fullchain.pem -noout -dates
```

3. O que o **certbot** renovou:

```bash
certbot certificates
```

Compare as datas:

- 1 vencido e 2 válido: o proxy não releu. Recarregue.
- 2 vencido e 3 válido: ninguém levou o arquivo até lá, ou levou da pasta errada.
- 3 vencido: a renovação está falhando. Rode `certbot renew --dry-run` e leia o erro.

## A pasta com -0001

Quando a lista de domínios muda, o certbot pode criar um certificado separado, em `live/SITE-0001`, e deixar o antigo como estava. Tudo que apontava para `live/SITE` continua lendo o antigo, até ele vencer.

## Resolver

Aponte o script ou a configuração para a pasta certa, copie e recarregue:

```bash
docker exec proxy nginx -t
docker exec proxy nginx -s reload
```

`reload` não derruba conexão aberta. `restart` derruba.

## No dia seguinte

- Recarregue o proxy pelo próprio certbot: `certbot renew --deploy-hook 'docker exec proxy nginx -s reload'`.
- Alerta de vencimento medido **de fora**, no endereço público, com 14 dias de antecedência. Conferir o arquivo no disco não pega este caso.
- Um nome só para cada certificado: `certbot --cert-name SITE`.
