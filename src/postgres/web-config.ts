import { readOperationsToken, readWebAddress } from '../web-config.js'
import { postgresConfig } from './connection.js'

export function readPostgresWebConfig(values: NodeJS.ProcessEnv) {
  const production = values.NODE_ENV === 'production' || values.RENDER === 'true'
  const address = readWebAddress(values, production)
  const database = postgresConfig(values.DATABASE_URL)
  const inviteSignup = values.INVITE_SIGNUP_ENABLED
  if (inviteSignup !== undefined && inviteSignup !== 'true' && inviteSignup !== 'false') {
    throw new Error('INVITE_SIGNUP_ENABLED must be true or false')
  }
  return {
    ...address,
    host: values.HOST ?? (values.RENDER === 'true' ? '0.0.0.0' : address.host),
    database,
    inviteSignupEnabled: inviteSignup === 'true',
    operationsToken: readOperationsToken(values.OPERATIONS_TOKEN),
  }
}
