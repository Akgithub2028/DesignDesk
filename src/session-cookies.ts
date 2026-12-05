export const sessionLifetimeMs = 7 * 24 * 60 * 60_000
export const sessionTokenPattern = /^[a-f0-9]{64}$/

export function createSessionCookies(origin: URL) {
  const secure = origin.protocol === 'https:'
  const name = secure ? '__Host-designdesk' : 'designdesk'

  function format(token: string, age: number) {
    return `${name}=${token}; Path=/; Max-Age=${age}; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`
  }

  return {
    token(cookie: string | undefined) {
      const value = cookie?.split(';').map(part => part.trim())
        .find(part => part.startsWith(`${name}=`))?.slice(name.length + 1)
      return value && sessionTokenPattern.test(value) ? value : undefined
    },
    begin: (token: string) => format(token, sessionLifetimeMs / 1000),
    end: () => format('', 0),
  }
}
