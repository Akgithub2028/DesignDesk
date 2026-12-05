export function readWebAddress(values: NodeJS.ProcessEnv, production: boolean) {
  const port = Number(values.PORT ?? 3000)
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('PORT must be an integer from 1 to 65535')
  }

  const originError = 'APP_ORIGIN must be a bare HTTP(S) origin with HTTPS in production'
  if (production && !values.APP_ORIGIN) throw new Error(originError)
  let origin: URL
  try {
    origin = new URL(values.APP_ORIGIN ?? `http://localhost:${port}`)
  } catch {
    throw new Error(originError)
  }
  if (
    (origin.protocol !== 'https:' && (production || origin.protocol !== 'http:')) ||
    origin.username || origin.password || origin.pathname !== '/' || origin.search || origin.hash
  ) {
    throw new Error(originError)
  }

  return { host: values.HOST ?? '127.0.0.1', port, origin }
}

export function readOperationsToken(value: string | undefined) {
  if (!value) return undefined
  if (!/^[a-f0-9]{64}$/i.test(value)) {
    throw new Error('OPERATIONS_TOKEN must contain 32 hexadecimal bytes.')
  }
  return Buffer.from(value, 'hex')
}
