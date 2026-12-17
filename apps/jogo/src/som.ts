let ctx: AudioContext | null = null
export let ligado = localStorage.getItem('plantao:som') === '1'
export function alternar(): boolean {
  ligado = !ligado
  localStorage.setItem('plantao:som', ligado ? '1' : '0')
  if (ligado) tocar(2)
  return ligado
}
/** Campainha de painel: dois tons curtos. */
export function tocar(vezes = 3): void {
  if (!ligado) return
  ctx ??= new AudioContext()
  void ctx.resume()
  for (let i = 0; i < vezes; i++) for (const [j, f] of [740, 590].entries()) {
    const o = ctx.createOscillator()
    const g = ctx.createGain()
    const t = ctx.currentTime + i * 0.44 + j * 0.19
    o.type = 'triangle'; o.frequency.value = f
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.14, t + 0.012); g.gain.exponentialRampToValueAtTime(0.001, t + 0.18)
    o.connect(g).connect(ctx.destination); o.start(t); o.stop(t + 0.2)
  }
}
