export function readConfig(values: NodeJS.ProcessEnv) {
  const production = values.NODE_ENV === 'production'
  const port = Number(values.PORT ?? 3000)
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('PORT must be an integer from 1 to 65535')
  }

  if (production && (!values.APP_ORIGIN || !values.DATABASE_PATH)) {
    throw new Error('Production requires APP_ORIGIN and DATABASE_PATH')
  }
  const origin = new URL(values.APP_ORIGIN ?? `http://localhost:${port}`)
  if (
    (origin.protocol !== 'https:' && (production || origin.protocol !== 'http:')) ||
    origin.username || origin.password || origin.pathname !== '/' ||
    origin.search || origin.hash
  ) {
    throw new Error('APP_ORIGIN must be a bare HTTP(S) origin with HTTPS in production')
  }

  const signup = values.PASSWORD_SIGNUP
  if (signup && signup !== 'true' && signup !== 'false') {
    throw new Error('PASSWORD_SIGNUP must be true or false')
  }
  const databasePath = values.DATABASE_PATH ?? './data/designdesk.sqlite'
  if (production && databasePath === ':memory:') {
    throw new Error('Production requires a persistent database path')
  }

  return {
    host: values.HOST ?? '127.0.0.1',
    port,
    origin,
    databasePath,
    passwordSignup: signup ? signup === 'true' : !production,
    signupDomains: new Set((values.SIGNUP_DOMAINS ?? '').toLowerCase().split(',')
      .map(domain => domain.trim()).filter(Boolean)),
  }
}

export type Config = ReturnType<typeof readConfig>
