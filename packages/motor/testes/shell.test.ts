import { describe, expect, it } from 'vitest'
import { loja } from '../../fases/src/comum/loja.ts'
import { analisar, cronVence, ErroDeSintaxe, humano, Servidor } from '../src/index.ts'

const novo = () => new Servidor(loja({ imagensVelhas: 2, cacheMb: 500 }), Date.UTC(2026, 2, 19, 3) / 1000)
const diz = (l: string, s = novo()) => s.executar(l).saida

describe('analisador do shell', () => {
  it.each(['for x in a b', 'echo "aberta', 'ls | ', 'ls && ', 'echo $(ls', '| ls', 'if true; then echo a'])('recusa %s', (l) => expect(() => analisar(l)).toThrow(ErroDeSintaxe))
  it('erro de sintaxe vira saída 2, como no bash', () => expect(novo().executar('ls |').codigo).toBe(2))
  it('aspas simples não expandem, duplas expandem', () => expect(diz(`A=oi; echo '$A' "$A" $A"b"`)).toBe('$A oi oib\n'))
  it('comentário e linha vazia', () => expect(diz('echo a # nada')).toBe('a\n'))
  it('substituição de comando perde a quebra do fim', () => expect(diz('echo "[$(echo a; echo b)]"')).toBe('[a\nb]\n'))
  it('variável sem aspas separa em palavras; com aspas, não', () => expect(diz('A="x  y"; echo $A; echo "$A"')).toBe('x y\nx  y\n'))
  it('&& e || seguem o código de saída', () => expect(diz('false && echo a || echo b; true && echo c')).toBe('b\nc\n'))
  it('laços e condições', () => expect(diz('for c in a b; do if [ $c = a ]; then echo um; else echo outro; fi; done')).toBe('um\noutro\n'))
  it('while para quando a condição falha', () => expect(diz('touch /tmp/x; while [ -f /tmp/x ]; do echo volta; rm /tmp/x; done')).toBe('volta\n'))
  it('curinga entre aspas é literal', () => expect(diz('echo "/etc/*" ; ls /etc/cron.*')).toBe('/etc/*\ncopia-banco\n'))
  it('curinga sem par fica como está', () => expect(diz('echo /nada/*')).toBe('/nada/*\n'))
  it('redireciona, soma e lê', () => expect(diz('echo a > /tmp/f; echo b >> /tmp/f; wc -l < /tmp/f; cat /tmp/f')).toBe('2\na\nb\n'))
  it('2>&1 leva o erro pelo cano; /dev/null some com ele', () => {
    expect(diz('ls /nada 2>&1 | grep -c cannot')).toBe('1\n')
    expect(diz('ls /nada 2>/dev/null; echo $?')).toBe('2\n')
  })
  it('laço infinito sem sleep não trava: cede tempo e o Ctrl+C alcança', () => {
    const s = novo()
    const t = s.iniciar('while true; do true; done', { texto: () => {}, quadro: () => {} })
    s.avancar(5)
    expect(t.fim).toBe(false)
    s.cancelar(t)
    expect(t.codigo).toBe(130)
    expect(s.tarefas).toHaveLength(0)
  })
  it('comando que existe de verdade mas não aqui é dito com todas as letras', () => {
    const r = novo().executar('strace -p 1')
    expect(r.codigo).toBe(127)
    expect(r.saida).toContain('existe no Linux de verdade')
    expect(diz('abracadabra')).toBe('bash: abracadabra: command not found\n')
  })
})

describe('textos', () => {
  it('grep: básico, estendido, invertido, contagem', () => {
    const s = novo()
    s.executar('echo "um\ndois\ntres 33" > /tmp/t')
    expect(diz('grep -E "um|dois" /tmp/t', s)).toBe('um\ndois\n')
    expect(diz('grep "um\\|dois" /tmp/t', s)).toBe('um\ndois\n')
    expect(diz('grep -v um /tmp/t | grep -c .', s)).toBe('2\n')
    expect(diz('grep -o "[0-9]*3" /tmp/t', s)).toBe('33\n')
    expect(s.executar('grep nada /tmp/t').codigo).toBe(1)
  })
  it('sed grava no lugar; awk separa; sort entende tamanho', () => {
    const s = novo()
    s.executar('echo "a/b c" > /tmp/t; sed -i "s#/b#/z#" /tmp/t')
    expect(diz("awk '{print $2, $1}' /tmp/t", s)).toBe('c a/z\n')
    expect(diz('printf 2>/dev/null; echo "2G\n10K\n3M" | sort -hr', s)).toBe('2G\n3M\n10K\n')
  })
  it('xargs, uniq, cut', () => {
    expect(diz('echo "b a b" | xargs -n1 | sort | uniq -c')).toBe('      1 a\n      2 b\n')
    expect(diz('echo a:b:c | cut -d: -f2')).toBe('b\n')
  })
  it('tamanhos arredondam para cima como no coreutils', () => {
    expect([1, 1023, 1024, 1025, 10 * 1024, 1024 ** 3 * 13.2].map(humano)).toEqual(['1', '1023', '1.0K', '1.1K', '10K', '14G'])
  })
})

describe('cron', () => {
  const t = (h: number, m: number, d = 19) => Date.UTC(2026, 2, d, h, m) / 1000
  it.each<[string, number, boolean]>([
    ['*/2 * * * *', t(3, 4), true], ['*/2 * * * *', t(3, 5), false], ['0 4 * * *', t(4, 0), true], ['0 4 * * *', t(5, 0), false],
    ['0,30 1-5 * * *', t(3, 30), true], ['0 4 1 * 4', t(4, 0), true], ['0 4 1 * 5', t(4, 0), false], ['10-50/20 * * * *', t(3, 30), true],
  ])('%s', (e, q, r) => expect(cronVence(e, q)).toBe(r))
})
