import { data } from './util.ts'

/** Confere uma expressão de cinco campos (`*`, passo com barra, `a-b`, `a,b`) contra um instante. */
export function cronVence(expr: string, t: number): boolean {
  const campos = expr.split(/\s+/)
  if (campos.length !== 5) return false
  const d = data(t)
  const valores = [d.getUTCMinutes(), d.getUTCHours(), d.getUTCDate(), d.getUTCMonth() + 1, d.getUTCDay()]
  const bate = campos.map((c, i) => campoBate(c, valores[i]!, i === 2 || i === 3 ? 1 : 0))
  // Regra do cron: com dia do mês e dia da semana preenchidos, basta um dos dois.
  const dia = campos[2] !== '*' && campos[4] !== '*' ? bate[2]! || bate[4]! : bate[2]! && bate[4]!
  return bate[0]! && bate[1]! && bate[3]! && dia
}

function campoBate(campo: string, v: number, base: number): boolean {
  return campo.split(',').some((parte) => {
    const [faixa, passo] = parte.split('/')
    const n = passo ? Number(passo) : 1
    if (faixa === '*') return (v - base) % n === 0
    const [a, b] = faixa!.split('-').map(Number)
    const fim = b ?? (passo ? Infinity : a!)
    return v >= a! && v <= fim && (v - a!) % n === 0
  })
}
