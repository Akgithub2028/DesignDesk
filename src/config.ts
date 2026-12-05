import { readAgentOAuthClients } from './agent-oauth.js'
import { readAssetHosts } from './asset-import.js'
import { readModelKeyring } from './model-accounts.js'
import { readIntegrationConfig } from './integrations.js'
import { readMetaConfig } from './meta-creatives.js'
import { readSlackConfig } from './slack-delegation.js'
import { isAbsolute } from 'node:path'
import { readBillingConfig } from './workspace-billing.js'

function readMailConfig(values: NodeJS.ProcessEnv, production: boolean) {
  const rawUrl = values.SMTP_URL
  const from = values.EMAIL_FROM
  if (!rawUrl && !from) return undefined
  if (!rawUrl || !from || !/^[a-z0-9._+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(from)) {
    throw new Error('Email delivery requires SMTP_URL and a single EMAIL_FROM address')
  }
  let url: URL
  try {
    url = new URL(rawUrl)
    // Decode here so malformed credentials fail startup with a redacted error.
    decodeURIComponent(url.username)
    decodeURIComponent(url.password)
  } catch {
    throw new Error('SMTP_URL is invalid')
  }
  const cleartext = url.protocol === 'smtp:' && url.hostname === 'localhost' && !production &&
    values.SMTP_LOCAL_PLAINTEXT === 'true'
  if (
    (url.protocol !== 'smtp:' && url.protocol !== 'smtps:') || !url.hostname ||
    (url.pathname && url.pathname !== '/') || url.search || url.hash ||
    (Boolean(url.username) !== Boolean(url.password)) || (cleartext && url.username)
  ) {
    throw new Error('SMTP_URL must be a plain SMTP(S) connection URL')
  }
  return { url, from, cleartext }
}

function readOidcConfig(values: NodeJS.ProcessEnv) {
  const { OIDC_ISSUER: raw, OIDC_CLIENT_ID: clientId, OIDC_CLIENT_SECRET: clientSecret } = values
  if (!raw && !clientId && !clientSecret) return undefined
  let issuer: URL
  try {
    issuer = new URL(raw ?? '')
  } catch {
    throw new Error('OIDC requires a valid HTTPS issuer')
  }
  if (issuer.protocol !== 'https:' || issuer.username || issuer.password || issuer.search || issuer.hash ||
      issuer.pathname.includes('/.well-known/') || !clientId || !clientSecret) {
    throw new Error('OIDC requires an HTTPS issuer, client ID and client secret')
  }
  return { issuer, clientId, clientSecret }
}

export function readConfig(values: NodeJS.ProcessEnv) {
  const production = values.NODE_ENV === 'production'
  if (values.DATABASE_URL?.trim() || values.RENDER === 'true') {
    throw new Error('The web app still requires persistent SQLite storage. Hosted PostgreSQL is available only through the storage preparation command.')
  }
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
  const renderSpool = values.RENDER_SPOOL || undefined
  if (renderSpool && !isAbsolute(renderSpool)) throw new Error('RENDER_SPOOL must be an absolute path')
  const adminEmails = new Set((values.ADMIN_EMAILS ?? '').split(',').map(email => email.trim().toLowerCase()).filter(Boolean))
  if ([...adminEmails].some(email => email.length > 254 || !/^[^\s@]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(email))) {
    throw new Error('ADMIN_EMAILS must contain comma-separated email addresses.')
  }
  const operationsToken = values.OPERATIONS_TOKEN || undefined
  if (operationsToken && !/^[a-f0-9]{64}$/i.test(operationsToken)) {
    throw new Error('OPERATIONS_TOKEN must contain 32 hexadecimal bytes.')
  }
  const webhookHosts = readAssetHosts(values.WEBHOOK_HOSTS, 'WEBHOOK_HOSTS')
  const webhookKey = values.WEBHOOK_KEY || undefined
  if (webhookKey && !/^[a-f0-9]{64}$/i.test(webhookKey)) throw new Error('WEBHOOK_KEY must contain 32 hexadecimal bytes.')
  if (webhookHosts.size && !webhookKey) throw new Error('WEBHOOK_HOSTS requires WEBHOOK_KEY for protected signing keys.')

  const passwordSignup = signup ? signup === 'true' : !production
  const mail = readMailConfig(values, production)
  if (production && passwordSignup && !mail) {
    throw new Error('Production password signup requires SMTP delivery')
  }

  const assetImportProxy = values.ASSET_IMPORT_USE_PROXY === 'true' ? values.https_proxy || values.HTTPS_PROXY : undefined
  if (values.ASSET_IMPORT_USE_PROXY === 'true') {
    let proxy: URL
    try {
      proxy = new URL(assetImportProxy ?? '')
    } catch {
      throw new Error('ASSET_IMPORT_USE_PROXY requires a trusted HTTPS_PROXY.')
    }
    if (!['http:', 'https:'].includes(proxy.protocol) || proxy.pathname !== '/' || proxy.search || proxy.hash) {
      throw new Error('ASSET_IMPORT_USE_PROXY requires a trusted HTTP(S) proxy origin.')
    }
  }

  return {
    mail,
    oidc: readOidcConfig(values),
    integrations: readIntegrationConfig(values),
    meta: readMetaConfig(values),
    slack: readSlackConfig(values),
    stripe: readBillingConfig(values),
    agentOAuthClients: readAgentOAuthClients(values.AGENT_OAUTH_CLIENTS),
    host: values.HOST ?? '127.0.0.1',
    port,
    origin,
    trustProxy: values.TRUST_PROXY === 'true',
    databasePath,
    assetImportHosts: readAssetHosts(values.ASSET_IMPORT_HOSTS),
    assetImportProxy,
    websiteCaptureHosts: readAssetHosts(values.WEBSITE_CAPTURE_HOSTS, 'WEBSITE_CAPTURE_HOSTS'),
    adminEmails,
    operationsToken: operationsToken ? Buffer.from(operationsToken, 'hex') : undefined,
    webhookHosts,
    webhookKey: webhookKey ? Buffer.from(webhookKey, 'hex') : undefined,
    modelKeyring: readModelKeyring(values.MODEL_KEYRING),
    imageTools: values.IMAGE_TOOLS_ENABLED === 'true',
    renderSpool,
    passwordSignup,
    production,
    signupDomains: new Set((values.SIGNUP_DOMAINS ?? '').toLowerCase().split(',')
      .map(domain => domain.trim()).filter(Boolean)),
  }
}

export type Config = ReturnType<typeof readConfig>
