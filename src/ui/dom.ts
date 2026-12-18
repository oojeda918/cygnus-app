// Constructor seguro de elementos (A5): solo createElement y textContent, nunca HTML armado con texto.
export type Hijo = Node | string | number | null | undefined | false;

export interface Props {
  clase?: string;
  atributos?: Record<string, string>;
  al?: Partial<{ [K in keyof HTMLElementEventMap]: (e: HTMLElementEventMap[K]) => void }>;
}

export function el<K extends keyof HTMLElementTagNameMap>(
  etiqueta: K, props: Props = {}, ...hijos: Hijo[]
): HTMLElementTagNameMap[K] {
  const nodo = document.createElement(etiqueta);
  if (props.clase) nodo.className = props.clase;
  for (const [k, v] of Object.entries(props.atributos ?? {})) nodo.setAttribute(k, v);
  for (const [evento, fn] of Object.entries(props.al ?? {})) {
    if (fn) nodo.addEventListener(evento, fn as EventListener);
  }
  for (const h of hijos) {
    if (h === null || h === undefined || h === false) continue;
    nodo.append(typeof h === 'number' ? String(h) : h);
  }
  return nodo;
}

let contador = 0;
/** id único para enlazar etiquetas y campos */
export const nuevoId = (prefijo: string) => `${prefijo}-${++contador}`;
