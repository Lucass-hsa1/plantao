import * as fs from './arquivos.ts'
import { caminhoRegistro, type Servidor } from './servidor.ts'
import type { Processo } from './tipos.ts'

export interface Fatia { nome: string; bytes: number; detalhe: string; caminho: string }

/** O disco dividido por dono, do maior para o menor. A soma é exatamente o que o `df` mostra. */
export function fotoDisco(s: Servidor): Fatia[] {
  const e = s.estado
  const tam = (c: string) => { const n = s.no(c); return n ? fs.tamanhoDe(n) : 0 }
  const usadas = new Set(e.conteineres.map((c) => c.imagemId))
  const som = (l: { tamanho: number }[]) => l.reduce((a, i) => a + i.tamanho, 0)
  const velhas = e.imagens.filter((i) => !usadas.has(i.id))
  const r: Fatia[] = e.conteineres.map((c) => ({ nome: `Registro de ${c.def.nome}`, bytes: tam(caminhoRegistro(c.id)), detalhe: 'tudo que ele já escreveu na tela', caminho: caminhoRegistro(c.id) }))
  r.push(
    { nome: 'Imagens em uso', bytes: som(e.imagens.filter((i) => usadas.has(i.id))), detalhe: 'os programas que estão rodando', caminho: '/var/lib/docker/overlay2' },
    { nome: 'Imagens sem uso', bytes: som(velhas), detalhe: `${velhas.length} versões antigas`, caminho: '/var/lib/docker/overlay2' },
    { nome: 'Sobras de construção', bytes: tam('/var/lib/docker/buildkit'), detalhe: 'cache de build do Docker', caminho: '/var/lib/docker/buildkit' },
    { nome: 'Dados (volumes)', bytes: tam('/var/lib/docker/volumes'), detalhe: 'o banco mora aqui', caminho: '/var/lib/docker/volumes' },
    { nome: 'Cópias do banco', bytes: tam('/var/backups'), detalhe: '/var/backups', caminho: '/var/backups' },
    { nome: 'Diário do sistema', bytes: tam('/var/log'), detalhe: '/var/log', caminho: '/var/log' },
    { nome: 'Apagados ainda abertos', bytes: som(e.orfaos), detalhe: 'sumiram da pasta, não do disco', caminho: '' },
  )
  r.push({ nome: 'Sistema e o resto', bytes: s.discoUsado - r.reduce((a, f) => a + f.bytes, 0), detalhe: 'Linux, pacotes, arquivos soltos', caminho: '/usr' })
  return r.filter((f) => f.bytes > 1024 * 1024).sort((a, b) => b.bytes - a.bytes)
}

/** A memória dividida por contêiner, do maior para o menor. */
export function fotoMemoria(s: Servidor): { nome: string; mb: number; limite?: number; processos: number }[] {
  return fotoProcessos(s).map((g) => ({ nome: g.nome, mb: g.lista.reduce((a, p) => a + p.memMb, 0), limite: s.conteiner(g.nome)?.def.limiteMemMb, processos: g.lista.length })).sort((a, b) => b.mb - a.mb)
}

/** Processos agrupados por contêiner; o primeiro grupo é o do próprio servidor. */
export function fotoProcessos(s: Servidor): { nome: string; lista: Processo[] }[] {
  const e = s.estado
  return [
    ...e.conteineres.map((c) => ({ nome: c.def.nome, lista: s.processosDe(c.id) })),
    { nome: 'servidor', lista: e.processos.filter((p) => !p.conteiner || p.nome === 'containerd-shim') },
  ]
}
