// Ejecuta fn cuando el navegador está desocupado (Safari no tiene
// requestIdleCallback). Devuelve la función para cancelarlo.
export function alEstarLibre(fn) {
  if (typeof requestIdleCallback === 'function') {
    const id = requestIdleCallback(fn, { timeout: 5000 })
    return () => cancelIdleCallback(id)
  }
  const id = setTimeout(fn, 1500)
  return () => clearTimeout(id)
}
