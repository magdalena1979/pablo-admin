export class RequestTimeoutError extends Error {
  constructor() {
    super("La consulta tardó demasiado en cargar.")
  }
}

export async function withRequestTimeout<T>(
  parent: AbortSignal,
  milliseconds: number,
  load: (signal: AbortSignal) => PromiseLike<T>,
): Promise<T> {
  const controller = new AbortController()
  const abort = () => controller.abort()
  if (parent.aborted) throw new DOMException("Consulta cancelada.", "AbortError")
  parent.addEventListener("abort", abort)

  let timer: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new RequestTimeoutError())
      abort()
    }, milliseconds)
  })

  try {
    return await Promise.race([deadline, load(controller.signal)])
  } finally {
    clearTimeout(timer)
    parent.removeEventListener("abort", abort)
  }
}
