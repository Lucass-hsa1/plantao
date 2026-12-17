export const esc = (s: unknown): string => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
export const $ = <T extends HTMLElement = HTMLElement>(s: string, r: ParentNode = document): T => r.querySelector<T>(s)!

/**
 * Atualiza um elemento para ficar igual ao HTML dado, mexendo só no que mudou.
 * Assim um botão não some no meio de um toque, e a rolagem e o foco ficam.
 */
export function pintar(el: Element, html: string): void {
  const molde = document.createElement('template')
  molde.innerHTML = html
  filhos(el, molde.content)
}
function filhos(de: Node, para: Node): void {
  const a = [...de.childNodes]
  const b = [...para.childNodes]
  b.forEach((n, i) => {
    const v = a[i]
    if (!v) de.appendChild(n)
    else if (v.nodeType !== n.nodeType || v.nodeName !== n.nodeName) de.replaceChild(n, v)
    else if (v instanceof Element && n instanceof Element) {
      for (const x of [...v.attributes]) if (!n.hasAttribute(x.name) && x.name !== 'open') v.removeAttribute(x.name)
      for (const x of n.attributes) if (v.getAttribute(x.name) !== x.value) v.setAttribute(x.name, x.value)
      filhos(v, n)
    } else if (v.nodeValue !== n.nodeValue) v.nodeValue = n.nodeValue
  })
  for (const x of a.slice(b.length)) de.removeChild(x)
}

/** O pedaço de Markdown que os roteiros usam: títulos, listas, código, ênfase. */
export function markdown(t: string): string {
  const linha = (s: string) => esc(s).replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
  const r: string[] = []
  let lista = ''
  const fecha = () => { if (lista) r.push(`</${lista}>`); lista = '' }
  const ls = t.split('\n')
  for (let i = 0; i < ls.length; i++) {
    const l = ls[i]!
    const tit = /^(#{1,3}) (.*)/.exec(l)
    const item = /^(-|\d+\.) (.*)/.exec(l)
    if (l.startsWith('```')) {
      const c: string[] = []
      while (!ls[++i]!.startsWith('```')) c.push(ls[i]!)
      r.push(`<pre tabindex="0">${esc(c.join('\n'))}</pre>`)
    } else if (tit) { fecha(); r.push(`<h${tit[1]!.length + 1}>${linha(tit[2]!)}</h${tit[1]!.length + 1}>`) } else if (item) {
      const tipo = item[1] === '-' ? 'ul' : 'ol'
      if (lista !== tipo) { fecha(); lista = tipo; r.push(tipo === 'ol' ? `<ol start="${parseInt(item[1]!)}">` : '<ul>') }
      r.push(`<li>${linha(item[2]!)}</li>`)
    } else if (l.trim()) { fecha(); r.push(`<p>${linha(l)}</p>`) } else if (lista === 'ul' && !/^- /.test(ls[i + 1] ?? '')) fecha()
    else if (lista === 'ol') fecha()
  }
  fecha()
  return r.join('')
}
