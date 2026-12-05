import { editMemory, guideMarkdown, memoryHistory, readMemory } from './design-memory.js'
import { createAgentTools, supportsAgentProtocol } from './agent-tools.js'
import { createAgentOAuth } from './agent-oauth.js'
import { createDesignTasks } from './design-tasks.js'
import { agentConnectionsPage, agentConsentPage, automationsPage, captureConnectionsPage, designSkillsPage, designTasksPage, integrationsPage, modelAccountsPage, repositoryImportPage, storybookPage, websiteCapturePage, webhooksPage } from './ui.js'
import { createAutomations } from './automations.js'
import { createIntegrations } from './integrations.js'
import { createMetaCreatives } from './meta-creatives.js'
import { metaCreativePage } from './ui.js'
import { createImageTools } from './image-tools.js'
import { createLinearDelegation, linearWebhookBodyLimit } from './linear-delegation.js'
import { createSlackDelegation, slackBodyLimit } from './slack-delegation.js'
import { createRepositoryImport } from './repository-import.js'
import { createCaptureSync } from './capture-sync.js'
import { createWebhooks } from './webhooks.js'
import type { WebhookSend } from './webhooks.js'
import { previewStorybook, readStorybookPackage, storybookNotes, storybookPackageLimit, syncStorybook } from './storybook.js'
import { editTaskSkill, taskSkills } from './task-context.js'
import { createModelAccounts, modelProvider, providerKey } from './model-accounts.js'
import { createModelProvider } from './model-provider.js'
import { createHostedDesignWorker } from './hosted-design-worker.js'
import { getMedia, issueMediaTicket, listMedia, mediaExtension, mediaUploadLimit, removeMedia, renderMedia, saveMedia, setFrameMedia } from './frame-media.js'
import { createAssetImporter } from './asset-import.js'
import type { DownloadAsset } from './asset-import.js'
import { createWebsiteCapture, websiteCaptureNotes, websiteViewport } from './website-capture.js'
import type { DownloadWebsite } from './website-capture.js'
import { editableSvg, placeImportedDesigns, selectedPdfPages } from './file-import.js'
import { componentDesign, editComponents, readComponents } from './components.js'
import { exportSystem, readSystem, updateSystem } from './design-system.js'
import { applyLibrary, listLibraries, publishLibrary } from './libraries.js'
import { appearanceContext, createExperience } from './experience.js'
import { randomBytes, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { isIP } from 'node:net'
import type { DatabaseSync } from 'node:sqlite'
import { createAccounts } from './accounts.js'
import { createComments, taskComment } from './comments.js'
import { createLiveCanvases, designRevision } from './live-canvas.js'
import { createPresence } from './canvas-presence.js'
import { createCanvases } from './canvases.js'
import type { Config } from './config.js'
import { discoveryPreferences, readDiscovery, saveDiscoveryPreferences } from './discovery.js'
import { createOperations } from './operations.js'
import { createInstanceAdmin } from './instance-admin.js'
import { instanceAdminPage, instanceSettingsPage, supportViewPage } from './ui.js'
import { createInstanceSettings } from './instance-settings.js'
import { json, readBody, readBytes, RequestError, send } from './http.js'
import { createNativeAuth } from './native-auth.js'
import type { Frame } from './frames.js'
import { framePreview } from './frame-preview.js'
import { createFrameImageCache, createImageLinks, frameImageSnapshotKey, layerExport } from './frame-exports.js'
import { createRenderer, pdfDocument } from './renderer.js'
import { frameLayers, locateLayer } from './layers.js'
import { pageLayerDocument } from './pages.js'
import { createGallery } from './gallery.js'
import { readPrototype, updatePrototype } from './prototypes.js'
import { createProfiles } from './profile.js'
import { createOidc } from './oidc.js'
import type { CustomFetch } from 'openid-client'
import { createNotifications } from './notifications.js'
import type { SendDigest } from './notifications.js'
import { createMailer } from './mail.js'
import { canManageWorkspace, createWorkspaces } from './workspaces.js'
import { billingWebhookLimit, createWorkspaceBilling } from './workspace-billing.js'
import type { SendVerificationMail } from './mail.js'
import { identityPage, confirmEmailPage, galleryPage, nativeSignInPage, authPage, canvasPage, dashboard, errorPage, passwordRecoveryPage, passwordResetPage, frameReplayPage, prototypePage, designSystemPage, libraryPage, mediaPage, imageToolsPage, designMemoryPage, shareCreatedPage, sharedCanvasPage, verificationPage, verificationSentPage, workspaceDirectory, workspacePage } from './ui.js'

const mediaUploadScript = readFileSync(new URL('../../public/media-upload.js', import.meta.url), 'utf8')
const taskStatusScript = readFileSync(new URL('../../public/design-tasks.js', import.meta.url), 'utf8')
const stylesheet = readFileSync(new URL('../../public/app.css', import.meta.url), 'utf8')
const viewportScript = readFileSync(new URL('../../public/canvas-viewport.js', import.meta.url), 'utf8')
const frameEditorScript = readFileSync(new URL('../../public/frame-editor.js', import.meta.url), 'utf8')
const prototypeScript = readFileSync(new URL('../../public/prototype.js', import.meta.url), 'utf8')
const layerToolsScript = readFileSync(new URL('../../public/layer-tools.js', import.meta.url), 'utf8')
const liveScript = readFileSync(new URL('../../public/canvas-live.js', import.meta.url), 'utf8')
const commentRoute = /^\/(?:api\/v1\/)?(canvas\/[a-f0-9-]{36}|share\/[a-f0-9]{64})\/comments$/
const eventsRoute = /^\/(canvas\/[a-f0-9-]{36}|share\/[a-f0-9]{64})\/events$/
const presenceRoute = /^\/api\/v1\/canvas\/([a-f0-9-]{36})\/presence$/
const prototypeRoute = /^\/(api\/v1\/)?canvas\/([a-f0-9-]{36})\/prototype$/
const publicationRoute = /^\/(?:api\/v1\/)?canvas\/([a-f0-9-]{36})\/publication$/
const approvalsRoute = /^\/(api\/v1\/)?canvas\/([a-f0-9-]{36})\/approvals$/
const frameRoute = /^\/(?:api\/v1\/)?canvas\/([a-f0-9-]{36})\/frames(?:\/([a-f0-9-]{36})(?:\/(preview|history|replay|handoff|png|image-link))?)?$/
const lifecycleRoute = /^\/(?:api\/v1\/)?canvas\/([a-f0-9-]{36})\/(duplicate|delete|pages)$/
const canvasRoute = /^\/(api\/v1\/)?canvas(?:\/([a-f0-9-]{36}))?$/
const accessRoute = /^\/(api\/v1\/)?canvas\/([a-f0-9-]{36})\/access$/
const shareRoute = /^\/share\/([a-f0-9]{64})$/
const manageShareRoute = /^\/(?:api\/v1\/)?canvas\/([a-f0-9-]{36})\/share$/
const workspaceRoute = /^\/(?:api\/v1\/)?workspace(?:\/([a-f0-9-]{36})(?:\/(members|policy|delete|canvases|billing))?)?$/
const moveRoute = /^\/(?:api\/v1\/)?canvas\/([a-f0-9-]{36})\/move$/
const returnRoute = /^\/(?:canvas\/[a-f0-9-]{36}(?:\/prototype)?|workspace\/[a-f0-9-]{36})$/

const nestedCanvasTargets = ['page', 'frame', 'element'] as const
const canvasIdPattern = /^[a-f0-9-]{36}$/

function returnPath(value: unknown) {
  if (typeof value !== 'string' || value.length > 512) return '/'
  const [path, query] = value.split('?')
  if (!path) return '/'
  if (!query) {
    return path === '/workspace' || path === '/gallery' || path === '/native/signin' ||
      returnRoute.test(path) || shareRoute.test(path) ? path : '/'
  }
  if (path === '/oauth/agent/consent') {
    const request = new URLSearchParams(query).get('request')
    return request && /^[a-zA-Z0-9_-]{43}$/.test(request) ? path + '?request=' + request : '/'
  }
  const source = new URLSearchParams(query)
  const frame = frameRoute.exec(path)
  if (frame?.[3] === 'preview' && path.startsWith('/canvas/')) {
    const revision = source.get('revision')
    return revision && /^\d{1,16}$/.test(revision) && Number.isSafeInteger(Number(revision))
      ? path + '?revision=' + Number(revision) : '/'
  }
  if (!path.startsWith('/canvas/') || !returnRoute.test(path)) return '/'
  const nested = new URLSearchParams()
  for (const target of nestedCanvasTargets) {
    const id = source.get(target)
    if (id && canvasIdPattern.test(id)) nested.set(target, id)
  }
  return nested.size ? `${path}?${nested.toString()}` : path
}

function redirect(response: ServerResponse, location: string) {
  response.setHeader('location', location)
  send(response, 303, 'text/plain', '')
}

function html(response: ServerResponse, text: string, status = 200) {
  send(response, status, 'text/html', text)
}

export function createApp(database: DatabaseSync, config: Config, options: {
  sendVerification?: SendVerificationMail, sendPasswordReset?: SendVerificationMail, sendEmailChange?: SendVerificationMail, now?: () => number, fetchIdentityProvider?: CustomFetch,
  shutdown?: AbortSignal, sendDigest?: SendDigest, downloadAsset?: DownloadAsset, fetchModelProvider?: typeof fetch,
  downloadWebsite?: DownloadWebsite,
  sendWebhook?: WebhookSend,
  fetchIntegrationProvider?: typeof fetch,
  fetchMeta?: typeof fetch,
  fetchSlack?: typeof fetch,
  fetchStripe?: typeof fetch,
  fetchRepository?: typeof fetch,
} = {}) {
  const admin = createInstanceAdmin(database, config.adminEmails, options.now)
  const operations = createOperations(database, config, options.now)
  const billing = createWorkspaceBilling(database, config.stripe, () => config.origin, options.fetchStripe, options.now)
  const nativeAuth = createNativeAuth(database, options.now)
  const identity = createOidc(database, config, options.now, options.fetchIdentityProvider)
  const integrations = createIntegrations(database, config.integrations, () => config.origin, options.fetchIntegrationProvider, options.now)
  const profiles = createProfiles(database, config, options.now)
  const experience = createExperience(database)
  const settings = createInstanceSettings(database, config)
  const accounts = createAccounts(database, config, options.now, () => settings.current().passwordSignup, settings.enrollVerified)
  const mailer = createMailer(config.mail)
  const sendVerification = options.sendVerification ?? mailer
  const sendPasswordReset = options.sendPasswordReset ?? (mailer && ((email, url) => mailer(email, url, 'reset')))
  const sendEmailChange = options.sendEmailChange ?? (mailer && ((email, url) => mailer(email, url, 'change')))
  const secure = config.origin.protocol === 'https:'
  const proofCookieName = `${secure ? '__Host-' : ''}designdesk-proof`
  const oidcCookieName = `${secure ? '__Host-' : ''}designdesk-oidc`
  const emailCookieName = `${secure ? '__Host-' : ''}designdesk-email`
  const resetCookieName = `${secure ? '__Host-' : ''}designdesk-reset`

  function proofCookie(name: string, value: string, lifetime: number) {
    return `${name}=${value}; Path=/; Max-Age=${lifetime}; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`
  }

  function validProof(value: string | undefined) {
    return value && /^[a-f0-9]{64}$/.test(value) ? value : undefined
  }

  function readProof(request: IncomingMessage, name: string) {
    return validProof(request.headers.cookie?.split(';').map(value => value.trim())
      .find(value => value.startsWith(`${name}=`))?.slice(name.length + 1))
  }

  function captureProof(response: ServerResponse, path: string, name: string, raw: string) {
    const proof = validProof(raw)
    response.setHeader('set-cookie', proofCookie(name, proof ?? '', proof ? 1800 : 0))
    response.setHeader('location', path)
    return send(response, 303, 'text/plain', '', 'no-referrer')
  }

  let activeDeliveries = 0
  async function deliver(mail: SendVerificationMail, email: string, path: string, proof: string) {
    const link = new URL(path, config.origin)
    link.searchParams.set('proof', proof)
    activeDeliveries++
    try {
      await mail(email, link)
      return true
    } catch {
      operations.record('mail', 'account_email_delivery_failed')
      return false
    } finally {
      activeDeliveries--
    }
  }

  async function emailProof(id: string, email: string) {
    if (!sendVerification || activeDeliveries >= 4) {
      throw new RequestError(503, 'MAIL_UNAVAILABLE', 'Verification email is temporarily unavailable. Sign in again to retry.')
    }
    const proof = accounts.issueVerification(id)
    if (!proof) return false
    if (!await deliver(sendVerification, email, '/verify-email', proof)) {
      throw new RequestError(503, 'MAIL_UNAVAILABLE', 'Delivery could not be confirmed. Wait a minute, then sign in again to retry.')
    }
    return true
  }
  const canvases = createCanvases(database)
  const captureSync = createCaptureSync(database, canvases, options.now)
  const webhooks = createWebhooks(database, canvases, config, { send: options.sendWebhook, now: options.now, shutdown: options.shutdown })
  const storyPreviews = new Map<string, { actor: string, canvas: string, bundle: ReturnType<typeof readStorybookPackage>, expires: number }>()
  const renderer = createRenderer(config.renderSpool, options.shutdown)
  const meta = createMetaCreatives(database, config.meta, canvases, renderer, {
    fetchMeta: options.fetchMeta, download: options.downloadAsset, proxy: config.assetImportProxy, now: options.now,
  })
  const assetImporter = createAssetImporter(config.assetImportHosts, config.assetImportProxy, options.downloadAsset)
  const website = createWebsiteCapture(config.websiteCaptureHosts, options.downloadWebsite)
  const imageLinks = createImageLinks(database, options.now)
  const liveImages = createFrameImageCache(options.now)

  function imageSnapshot(frame: ReturnType<typeof imageLinks.current>) {
    return framePreview(frame.source, frame.fill, frame.layer_document, undefined,
      renderMedia(database, frame.canvas_id, frame.media_document), true)
  }

  async function renderPng(response: ServerResponse, snapshot: { html: string, width: number, height: number }, signal?: AbortSignal) {
    const cancelled = new AbortController()
    const abort = () => cancelled.abort()
    response.once('close', abort)
    try {
      if (response.destroyed) abort()
      return await renderer.png(snapshot.html, snapshot.width, snapshot.height,
        signal ? AbortSignal.any([signal, cancelled.signal]) : cancelled.signal)
    } finally {
      response.off('close', abort)
    }
  }

  function websitePreview(image: Buffer, url: string, design: { title: string, width: number, height: number }) {
    if (image.length > 2 * 1024 * 1024) {
      throw new RequestError(413, 'PREVIEW_SIZE', 'The page image is too large to preview. Import the page to inspect it.')
    }
    return { url, title: design.title, width: design.width, height: design.height,
      notes: websiteCaptureNotes, png: image.toString('base64') }
  }

  function sendPng(response: ServerResponse, bytes: Buffer, revision: number, filename?: string) {
    response.writeHead(200, {
      ...(filename ? { 'content-disposition': `attachment; filename="${filename}"` } : {}),
      'cache-control': 'private, no-store',
      'content-type': 'image/png',
      'content-length': bytes.length,
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer',
      'cross-origin-resource-policy': filename ? 'same-origin' : 'cross-origin',
      'x-designdesk-frame-revision': revision,
    })
    return response.end(bytes)
  }

  async function exportFramePng(response: ServerResponse, actor: string, canvasId: string,
    frame: ReturnType<typeof canvases.frame>, revision: string | null, layer: string | null, checkSession: () => void) {
    const design = revision === null ? frame : canvases.version(actor, canvasId, frame.id, revision)
    const media = renderMedia(database, canvasId, design.media_document)
    const snapshot = layer === null
      ? { ...design, html: framePreview(design.source, design.fill, design.layer_document, undefined, media, true) }
      : layerExport(design.layer_document, layer, design, media)
    const bytes = await renderPng(response, snapshot)
    checkSession()
    canvases.frame(actor, canvasId, frame.id)
    return sendPng(response, bytes, design.revision, layer === null ? 'designdesk-frame.png' : 'designdesk-layer.png')
  }
  const modelAccounts = createModelAccounts(database, config.modelKeyring)
  const modelApi = createModelProvider(options.fetchModelProvider)
  const imageTools = createImageTools(database, canvases, modelAccounts, modelApi, config.imageTools, options.now)
  const taskQueue = createDesignTasks(database, canvases, options.now, modelAccounts)
  const repositories = createRepositoryImport(database, canvases, taskQueue, config.integrations.key, options.fetchRepository)
  const linear = createLinearDelegation(database, config.integrations, integrations, canvases, taskQueue, () => config.origin, options.now)
  const hostedWorker = createHostedDesignWorker(database, taskQueue, modelAccounts, modelApi, options.now,
    options.shutdown, () => operations.record('model', 'hosted_model_provider_failed'))
  let activeModelChecks = 0
  const agentTools = createAgentTools(database, canvases, taskQueue, options.now)
  const slack = createSlackDelegation(database, config.slack, agentTools, canvases, taskQueue, () => config.origin, options.fetchSlack, options.now)
  const automations = createAutomations(database, canvases, taskQueue, options.now, {
    available: (account, canvas) => slack.list(account).canvas === canvas, post: slack.automation,
  }, meta, options.shutdown, repositories, () => config.origin)
  const agentOAuth = createAgentOAuth(database, canvases, () => config.origin, config.agentOAuthClients, options.now)
  function canReadCanvas(actor: string, id: string) {
    try {
      return Boolean(canvases.getSummary(actor, id))
    } catch (error) {
      if (error instanceof RequestError && error.status === 404) return false
      throw error
    }
  }
  const sendDigest = options.sendDigest ?? (mailer && ((recipient, link, total) => mailer(recipient, link, 'digest', total)))
  const notifications = createNotifications(database, canReadCanvas, config.origin, sendDigest, options.now,
    () => operations.record('mail', 'comment_digest_delivery_uncertain'))
  const comments = createComments(database, canReadCanvas, notifications.enqueue)
  const gallery = createGallery(database)
  const streamCanvas = createLiveCanvases(options.shutdown)
  const presence = createPresence()
  const workspaces = createWorkspaces(database)

  async function handle(request: IncomingMessage, response: ServerResponse, token: string | undefined, account: ReturnType<typeof accounts.find>) {
    const url = new URL(request.url ?? '/', config.origin)
    const path = url.pathname
    const api = path.startsWith('/api/')
    const method = request.method
    const post = method === 'POST'
    const support = admin.support(token)
    if (support) {
      if ((path === '/admin/support' || path === '/api/v1/admin/support') && post && account && token) {
        if (request.headers.origin !== config.origin.origin) throw new RequestError(403, 'ORIGIN_DENIED', 'Exit support from DesignDesk.')
        const fields = await readBody(request)
        if (fields.action !== 'exit') throw new RequestError(403, 'SUPPORT_READ_ONLY', 'Exit support view before making changes.')
        admin.endSupport(account.id, token, support)
        return api ? json(response, 200, { active: false }) : redirect(response, admin.allowed(account.id) ? '/admin' : '/')
      }
      if (method === 'GET' && path === '/assets/app.css') return send(response, 200, 'text/css', stylesheet)
      if (method === 'GET' && (path === '/admin/support' || path === '/api/v1/admin/support' || path === '/admin/support/preview')) {
        admin.requireAdmin(account?.id)
        if (path === '/admin/support/preview') {
          const frame = admin.frame(support.canvas, url.searchParams.get('frame'))
          response.writeHead(200, {
            'content-type': 'text/html; charset=utf-8',
            'cache-control': 'no-store',
            'content-security-policy': "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; base-uri 'none'; form-action 'none'",
            'x-content-type-options': 'nosniff',
            'referrer-policy': 'no-referrer',
          })
          return response.end(framePreview(frame.source, frame.fill, frame.layer_document, undefined,
            renderMedia(database, support.canvas, frame.media_document), true))
        }
        const frames = admin.frames(support.canvas)
        return api ? json(response, 200, { support, frames }) : html(response, supportViewPage(support, frames, url.searchParams.get('frame')))
      }
      throw new RequestError(403, 'SUPPORT_READ_ONLY', 'Exit support view before opening other routes or making changes.')
    }
    const nativePublic = path === '/api/v1/native/challenges' || path === '/api/v1/native/exchange'
    const nativeLogout = path === '/api/v1/native/logout'
    const nativeLibrary = path === '/api/v1/native/canvases'
    const nativeCanvas = /^\/api\/v1\/native\/canvases\/([a-f0-9-]{36})$/.exec(path)?.[1]
    const previewGrant = path === '/api/v1/native/editor-grants'
    const previewExchange = path === '/api/v1/native/editor-exchange'
    const nativeMonitor = /^\/api\/v1\/native\/canvases\/([a-f0-9-]{36})\/tasks\/([a-f0-9-]{36})\/monitor$/.exec(path)
    const nativeContent = /^\/api\/v1\/native\/canvases\/([a-f0-9-]{36})\/(pages|comments|tasks|frames(?:\/([a-f0-9-]{36})(\/png)?)?)$/.exec(path)
    const nativeReadOnly = path === '/api/v1/native/read-only'

    if (path === '/api/v1/integrations/stripe/webhook' && post) {
      if (!config.stripe) throw new RequestError(404, 'BILLING_DISABLED', 'Billing is disabled.')
      const signature = request.headers['stripe-signature']
      return json(response, 200, await billing.accept(await readBytes(request, billingWebhookLimit),
        typeof signature === 'string' ? signature : undefined))
    }

    if (path === '/api/v1/integrations/slack/events' && post) {
      const signature = request.headers['x-slack-signature'], timestamp = request.headers['x-slack-request-timestamp']
      return json(response, 200, slack.accept(await readBytes(request, slackBodyLimit),
        typeof timestamp === 'string' ? timestamp : undefined, typeof signature === 'string' ? signature : undefined))
    }

    if (path === '/api/v1/integrations/linear/webhook' && post) {
      const signature = request.headers['linear-signature']
      return json(response, 200, await linear.accept(await readBytes(request, linearWebhookBodyLimit),
        typeof signature === 'string' ? signature : undefined))
    }

    if (path === '/api/v1/capture-sync' && post) {
      const origin = request.headers.origin
      const extension = typeof origin === 'string' && /^chrome-extension:\/\/[a-p]{32}$/.test(origin)
      if (origin !== undefined && origin !== config.origin.origin && !extension) {
        throw new RequestError(403, 'ORIGIN_DENIED', 'Send captures from a trusted client or backend.')
      }
      const authorization = request.headers.authorization
      captureSync.admit(authorization)
      if (request.headers['content-type']?.split(';')[0]?.trim().toLowerCase() !== 'application/json') {
        throw new RequestError(415, 'UNSUPPORTED_BODY', 'Send screen captures as JSON.')
      }
      const fields = await readBody(request, 160 * 1024)
      return json(response, 200, captureSync.sync(authorization, fields))
    }

    if (config.agentOAuthClients.size) {
      if (method === 'GET' && path === agentOAuth.protectedResourcePath) {
        return json(response, 200, { resource: agentOAuth.resource(), authorization_servers: [config.origin.origin],
          scopes_supported: ['view', 'edit'], bearer_methods_supported: ['header'] })
      }
      if (method === 'GET' && path === '/.well-known/oauth-authorization-server') {
        return json(response, 200, { issuer: config.origin.origin,
          authorization_endpoint: new URL(agentOAuth.authorizationEndpoint, config.origin).href,
          token_endpoint: new URL(agentOAuth.tokenEndpoint, config.origin).href,
          response_types_supported: ['code'], grant_types_supported: ['authorization_code', 'refresh_token'],
          token_endpoint_auth_methods_supported: ['none'],
          code_challenge_methods_supported: ['S256'], scopes_supported: ['view', 'edit'] })
      }
      if (method === 'GET' && path === agentOAuth.authorizationEndpoint) {
        const id = agentOAuth.begin(url.searchParams, account?.id)
        const next = '/oauth/agent/consent?request=' + id
        return redirect(response, account ? next : '/signin?next=' + encodeURIComponent(next))
      }
      if (path === '/oauth/agent/consent' && (method === 'GET' || post)) {
        if (!account) {
          if (post) throw new RequestError(401, 'SESSION_REQUIRED', 'Sign in to approve an agent connection.')
          return redirect(response, '/signin?next=' + encodeURIComponent(returnPath(path + url.search)))
        }
        if (post) {
          if (request.headers.origin !== config.origin.origin) throw new RequestError(403, 'ORIGIN_DENIED', 'Submit consent from DesignDesk.')
          const fields = await readBody(request)
          if (accounts.find(token)?.id !== account.id) throw new RequestError(401, 'SESSION_REQUIRED', 'Sign in to continue.')
          response.setHeader('location', agentOAuth.decide(account.id, fields))
          return send(response, 303, 'text/plain', '', 'no-referrer')
        }
        const { request: consent, client } = agentOAuth.bind(url.searchParams.get('request'), account.id)
        const eligible = canvases.list(account.id, '').filter(canvas =>
          consent.scope === 'view' || canvas.role === 'owner' || canvas.role === 'edit')
        return send(response, 200, 'text/html', agentConsentPage(account.name, client.label, consent, eligible), 'no-referrer')
      }
      if (path === agentOAuth.tokenEndpoint && post) {
        try {
          if (request.headers.origin !== undefined && request.headers.origin !== config.origin.origin) {
            throw new RequestError(403, 'invalid_request', 'This origin cannot use the DesignDesk token endpoint.')
          }
          if (request.headers['content-type']?.split(';')[0]?.trim().toLowerCase() !== 'application/x-www-form-urlencoded') {
            throw new RequestError(400, 'invalid_request', 'Send token requests using form encoding.')
          }
          return json(response, 200, agentOAuth.issue(await readBody(request)))
        } catch (error) {
          if (error instanceof RequestError) return json(response, error.status, { error: error.code, error_description: error.message })
          throw error
        }
      }
    }

    if (path === '/api/v1/mcp') {
      const origin = request.headers.origin
      if (origin !== undefined && origin !== config.origin.origin) {
        throw new RequestError(403, 'ORIGIN_DENIED', 'This origin cannot call DesignDesk tools.')
      }
      if (!post) {
        response.setHeader('Allow', 'POST')
        throw new RequestError(405, 'METHOD_NOT_ALLOWED', 'Send tool requests using POST.')
      }
      const version = request.headers['mcp-protocol-version']
      if (Array.isArray(version) || !supportsAgentProtocol(version)) {
        throw new RequestError(400, 'AGENT_PROTOCOL_VERSION', 'Choose a supported MCP protocol version.')
      }
      if (request.headers['content-type']?.split(';')[0]?.trim().toLowerCase() !== 'application/json') {
        throw new RequestError(415, 'UNSUPPORTED_BODY', 'Send tool messages as JSON.')
      }
      const authorization = request.headers.authorization
      function requireCredential() {
        const credential = agentTools.find(authorization)
        if (!credential || (credential.oauth_client && !config.agentOAuthClients.has(credential.oauth_client))) {
          const metadata = config.agentOAuthClients.size ? `, resource_metadata="${new URL(agentOAuth.protectedResourcePath, config.origin).href}"` : ''
          response.setHeader('WWW-Authenticate', 'Bearer realm="DesignDesk"' + metadata)
          throw new RequestError(401, 'AGENT_TOKEN_REQUIRED', 'Supply an active canvas agent key.')
        }
        return credential
      }
      requireCredential()
      const message = await readBody(request, 160 * 1024)
      const result = await agentTools.message(requireCredential(), message, {
        origin: config.origin, version, reauthorize: requireCredential, repositories,
        ...(webhooks.enabled ? { webhooks } : {}),
        ...(website.enabled && renderer.enabled ? {
          async inspectWebsite(url: string, recheck: () => void) {
            const cancelled = new AbortController()
            const abort = () => cancelled.abort()
            response.once('close', abort)
            try {
              if (response.destroyed) abort()
              const captured = await website.run(url, cancelled.signal)
              recheck()
              const design = captured.snapshot()
              const png = await renderPng(response, design, cancelled.signal)
              recheck()
              return websitePreview(png, captured.url, design)
            } finally {
              response.off('close', abort)
            }
          },
        } : {}),
        async render(canvas, design) {
          const media = renderMedia(database, canvas, design.media_document)
          const document = framePreview(design.source, design.fill, design.layer_document, undefined, media, true)
          const bytes = await renderPng(response, { ...design, html: document })
          if (bytes.length > 2 * 1024 * 1024) {
            throw new RequestError(413, 'PREVIEW_SIZE', 'The preview image is too large to embed. Open the design to view it.')
          }
          return bytes
        },
      })
      if (response.destroyed) return
      return result ? json(response, 200, result) : send(response, 202, 'text/plain', '')
    }

    if (method === 'GET') {
      if (path === '/health/live') return json(response, 200, { status: 'ok' })
      if (path === '/health/ready') {
        const storage = operations.storage()
        const ready = storage === 'writable'
        return json(response, ready ? 200 : 503, { status: ready ? 'ok' : 'unavailable', storage })
      }
      if (path === '/health/operations') {
        if (!operations.authorized(request.headers.authorization)) return json(response, 404, { status: 'unavailable' })
        const report = await operations.report()
        return json(response, report.storage === 'writable' ? 200 : 503, report)
      }
      if (path === '/assets/canvas-viewport.js') return send(response, 200, 'text/javascript', viewportScript)
      if (path === '/assets/prototype.js') return send(response, 200, 'text/javascript', prototypeScript)
      if (path === '/assets/frame-editor.js') return send(response, 200, 'text/javascript', frameEditorScript)
      if (path === '/assets/layer-tools.js') return send(response, 200, 'text/javascript', layerToolsScript)
      if (path === '/assets/canvas-live.js') return send(response, 200, 'text/javascript', liveScript)
      if (path === '/assets/media-upload.js') return send(response, 200, 'text/javascript', mediaUploadScript)
      if (path === '/assets/design-tasks.js') return send(response, 200, 'text/javascript', taskStatusScript)
      if (path === '/assets/app.css') return send(response, 200, 'text/css', stylesheet)
    } else if (post && request.headers.origin !== config.origin.origin &&
        !(request.headers.origin === undefined && (nativePublic || nativeLogout || previewGrant || previewExchange ||
          nativeMonitor || nativeContent || nativeReadOnly || nativeLibrary || nativeCanvas))) {
      throw new RequestError(403, 'ORIGIN_DENIED', 'This submission must come from the DesignDesk origin.')
    }

    const proxiedAddress = config.trustProxy ? request.headers['x-designdesk-client-ip'] : undefined
    const address = typeof proxiedAddress === 'string' && isIP(proxiedAddress)
      ? proxiedAddress
      : request.socket.remoteAddress ?? 'unknown'
    async function confirmPassword(password: unknown) {
      if (!account || !token) throw new RequestError(401, 'SESSION_REQUIRED', 'Sign in to manage your account.')
      const confirmed = await accounts.signIn({ email: account.email, password }, address)
      if (confirmed.id !== accounts.find(token)?.id || confirmed.verificationNext !== undefined) {
        throw new RequestError(401, 'SESSION_REQUIRED', 'Sign in again to manage your account.')
      }
    }

    if (path === '/admin/settings' || path === '/api/v1/admin/settings') {
      const actor = admin.requireAdmin(account?.id)
      if (method === 'GET') {
        const policy = settings.current()
        return api ? json(response, 200, policy) : html(response, instanceSettingsPage(account!.name, policy))
      }
      if (post) {
        const fields = await readBody(request)
        if (accounts.find(token)?.id !== actor) throw new RequestError(401, 'SESSION_REQUIRED', 'Sign in to continue.')
        admin.requireAdmin(actor)
        const policy = settings.change(fields, detail => admin.audit(actor, 'instance_policy_changed', 'instance', detail))
        return api ? json(response, 200, policy) : redirect(response, '/admin/settings')
      }
    }
    if (path === '/admin' || path === '/api/v1/admin' ||
      path === '/admin/support' || path === '/api/v1/admin/support') {
      const actor = admin.requireAdmin(account?.id)
      if (method === 'GET' && (path === '/admin' || path === '/api/v1/admin')) {
        const overview = admin.overview(url.searchParams.get('q'), url.searchParams.get('page'))
        return api ? json(response, 200, overview) : html(response, instanceAdminPage(account!.name, overview))
      }
      if (post && token) {
        const fields = await readBody(request)
        if (accounts.find(token)?.id !== actor) throw new RequestError(401, 'SESSION_REQUIRED', 'Sign in to continue.')
        if (path.endsWith('/support') && fields.action === 'enter') {
          const expires = admin.beginSupport(actor, token, fields)
          return api ? json(response, 201, { active: true, expires }) : redirect(response, '/admin/support')
        }
        if (!path.endsWith('/support') && fields.action === 'add-member') {
          const added = admin.addMember(actor, fields)
          return api ? json(response, 200, { added }) : redirect(response, '/admin')
        }
      }
      if (method === 'GET' && path === '/admin/support') return redirect(response, '/admin')
      throw new RequestError(404, 'ADMIN_UNAVAILABLE', 'This administration action is unavailable.')
    }

    if (nativePublic && post) {
      if (path === '/api/v1/native/challenges') {
        const fields = request.headers['content-type'] ? await readBody(request) : undefined
        return json(response, 201, { ...nativeAuth.start(address, fields?.scope), verificationUri: new URL('/native/signin', config.origin).href })
      }
      const fields = await readBody(request)
      const grant = nativeAuth.exchange(fields.proof)
      return grant ? json(response, 200, grant) : json(response, 202, { status: 'pending' })
    }

    if ((nativeLibrary || nativeCanvas) && post) {
      const fields = await readBody(request, 4096)
      const native = nativeAuth.session(request.headers.authorization)
      if (!native) throw new RequestError(401, 'NATIVE_SESSION_REQUIRED', 'Connect your native client to continue.')
      if (native.scope !== 'edit') throw new RequestError(403, 'NATIVE_SCOPE_REQUIRED', 'Approve a native client with editing access.')
      const actor = native.account.id
      if (nativeLibrary && fields.action === 'create') return json(response, 201, { canvas: canvases.create(actor, fields.title) })
      if (nativeCanvas && fields.action === 'rename') return json(response, 200, { canvas: canvases.rename(actor, nativeCanvas, fields.title) })
      if (nativeCanvas && fields.action === 'duplicate') return json(response, 201, { canvas: canvases.copy(actor, nativeCanvas) })
      throw new RequestError(422, 'INVALID_NATIVE_ACTION', 'Create, rename or duplicate a canvas from the native client.')
    }

    if (nativeCanvas && method === 'GET') {
      const native = nativeAuth.find(request.headers.authorization)
      if (!native) throw new RequestError(401, 'NATIVE_SESSION_REQUIRED', 'Connect your native client to continue.')
      const canvas = canvases.getSummary(native.id, nativeCanvas)
      const destination = new URL('/canvas/' + canvas.id, config.origin)
      const requested = url.searchParams.get('frame')
      if (requested !== null) {
        const frame = canvases.frame(native.id, canvas.id, requested)
        destination.searchParams.set('frame', frame.id)
      }
      return json(response, 200, { canvas, destination: destination.href })
    }

    if (previewGrant && post) {
      const fields = await readBody(request)
      const native = nativeAuth.find(request.headers.authorization)
      if (!native) throw new RequestError(401, 'NATIVE_SESSION_REQUIRED', 'Connect your native client to continue.')
      if (typeof fields.canvas !== 'string' || typeof fields.frame !== 'string' ||
          !canvasIdPattern.test(fields.canvas) || !canvasIdPattern.test(fields.frame)) {
        throw new RequestError(422, 'INVALID_PREVIEW_TARGET', 'Choose a saved canvas and frame.')
      }
      const frame = canvases.frame(native.id, fields.canvas, fields.frame)
      return json(response, 201, nativeAuth.grantPreview(request.headers.authorization, config.origin.origin,
        fields.canvas, frame.id, frame.revision))
    }

    if (previewExchange && post) {
      const fields = await readBody(request)
      const grant = nativeAuth.redeemPreview(fields.grant, config.origin.origin)
      const frame = canvases.frame(grant.actor, grant.canvas, grant.frame)
      if (frame.revision !== grant.revision) {
        throw new RequestError(409, 'STALE_FRAME', 'This frame changed. Request a new editor preview.')
      }
      const document = framePreview(frame.source, frame.fill, frame.layer_document, undefined,
        renderMedia(database, grant.canvas, frame.media_document), true)
      return json(response, 200, { canvas: grant.canvas, frame: frame.id, revision: frame.revision, document })
    }

    if (nativeMonitor && (method === 'GET' || post)) {
      const action = post ? (await readBody(request)).action : 'status'
      const native = nativeAuth.session(request.headers.authorization)
      if (!native) throw new RequestError(401, 'NATIVE_SESSION_REQUIRED', 'Connect your native client to continue.')
      if (action !== 'start' && action !== 'stop' && !(method === 'GET' && action === 'status')) {
        throw new RequestError(422, 'INVALID_MONITOR_ACTION', 'Choose whether to start or stop monitoring.')
      }
      return json(response, 200, taskQueue.monitor(native.account.id, native.sessionDigest, nativeMonitor[1]!, nativeMonitor[2]!, action))
    }

    if (nativeContent && (method === 'GET' || post)) {
      const [, canvasId, section, frameId, png] = nativeContent
      const fields = post ? await readBody(request, section === 'frames' ? 160 * 1024 : section === 'tasks' ? 64 * 1024 : 8192) : undefined
      const native = nativeAuth.session(request.headers.authorization)
      if (!native) throw new RequestError(401, 'NATIVE_SESSION_REQUIRED', 'Connect your native client to continue.')
      if (native.scope === 'browse' || (post && native.scope !== 'edit')) {
        throw new RequestError(403, 'NATIVE_SCOPE_REQUIRED', 'Approve a native client with the requested design access.')
      }
      const actor = native.account.id
      const canvas = canvases.get(actor, canvasId!)
      if (section === 'tasks') {
        if (!fields) return json(response, 200, { tasks: taskQueue.list(actor, canvas.id) })
        if (fields.action !== 'queue' || typeof fields.requestId !== 'string') {
          throw new RequestError(422, 'INVALID_NATIVE_ACTION', 'Queue a design task with a submission UUID.')
        }
        const task = taskQueue.change(actor, canvas.id, fields)
        return json(response, 'repeated' in task ? 200 : 201, task)
      }
      if (section === 'comments') {
        if (!fields) return json(response, 200, { comments: comments.list(canvas, actor) })
        if (fields.action !== undefined && fields.action !== 'add' && fields.action !== 'reply') {
          throw new RequestError(422, 'INVALID_NATIVE_ACTION', 'Add a comment or reply from the native client.')
        }
        return json(response, 201, comments.change(canvas, actor, fields))
      }
      if (!fields) {
        if (section === 'pages') return json(response, 200, { pages: canvas.pages, revision: canvas.pageRevision })
        if (frameId) {
          const frame = canvases.frame(actor, canvas.id, frameId)
          if (!png) return json(response, 200, { frame })
          return exportFramePng(response, actor, canvas.id, frame, url.searchParams.get('revision'), null, () => {
            if (nativeAuth.session(request.headers.authorization)?.sessionDigest !== native.sessionDigest) {
              throw new RequestError(401, 'NATIVE_SESSION_REQUIRED', 'Connect your native client to download this frame.')
            }
          })
        }
        const page = url.searchParams.get('page') ?? canvas.pages[0]?.id
        return json(response, 200, { frames: page ? canvases.frames(actor, canvas.id, page) : [] })
      }
      if (section !== 'frames' || (fields.action !== 'create' && fields.action !== 'edit' && fields.action !== 'undo' && fields.action !== 'redo')) {
        throw new RequestError(422, 'INVALID_NATIVE_ACTION', 'Create, edit, undo or redo a frame from the native client.')
      }
      return json(response, fields.action === 'create' ? 201 : 200, canvases.editFrame(actor, canvas.id, fields))
    }

    if ((path === '/api/v1/native/session' && method === 'GET') ||
        (nativeLibrary && method === 'GET') || ((nativeLogout || nativeReadOnly) && post)) {
      const native = nativeAuth.session(request.headers.authorization)
      if (!native) throw new RequestError(401, 'NATIVE_SESSION_REQUIRED', 'Connect your native client to continue.')
      if (nativeLogout) {
        nativeAuth.end(request.headers.authorization)
        return json(response, 200, { signedOut: true })
      }
      if (nativeReadOnly) return json(response, 200, nativeAuth.restrictToRead(native.sessionDigest))
      if (path === '/api/v1/native/session') return json(response, 200, { account: native.account, scope: native.scope })
      const discovery = readDiscovery(url.searchParams, [])
      return json(response, 200, { canvases: canvases.list(native.account.id, discovery.query, null, {
        ...discovery, personal: discovery.workspace === 'personal',
      }) })
    }

    if (path === '/native/signin' && (method === 'GET' || post)) {
      if (!account) return redirect(response, '/signin?next=%2Fnative%2Fsignin')
      if (method === 'GET') return html(response, nativeSignInPage(account.email))
      const fields = await readBody(request)
      try {
        await confirmPassword(fields.password)
        nativeAuth.approve(account.id, fields.code, fields.access)
        return html(response, nativeSignInPage(account.email, true))
      } catch (error) {
        if (!(error instanceof RequestError)) throw error
        return html(response, nativeSignInPage(account.email, false, error.message), error.status)
      }
    }

    const integrationCallback = /^\/auth\/integrations\/([a-z]+)\/callback$/.exec(path)
    if (integrationCallback && method === 'GET') {
      try {
        if (!account || !token) throw new RequestError(401, 'SESSION_REQUIRED', 'Sign in before starting provider consent.')
        await integrations.complete({ account: account.id, token }, integrationCallback[1], url.searchParams,
          () => accounts.find(token)?.id === account.id)
        response.setHeader('location', '/account/integrations')
        return send(response, 303, 'text/plain', '', 'no-referrer')
      } catch (failure) {
        if (!(failure instanceof RequestError)) console.error(JSON.stringify({ event: 'integration_callback_failed' }))
        return send(response, failure instanceof RequestError ? failure.status : 500, 'text/html',
          errorPage('Provider connection unsuccessful', failure instanceof RequestError ? failure.message : 'Start provider consent again.'), 'no-referrer')
      }
    }

    if ((path === '/account/integrations' || path === '/api/v1/integrations') && (post || method === 'GET')) {
      if (!account || !token) throw new RequestError(401, 'SESSION_REQUIRED', 'Sign in to manage integrations.')
      if (!post) {
        const connections = integrations.list(account.id)
        return api ? json(response, 200, { connections }) : html(response, integrationsPage(account.name, connections, linear.list(account.id)))
      }
      const fields = await readBody(request)
      if (accounts.find(token)?.id !== account.id) throw new RequestError(401, 'SESSION_REQUIRED', 'Sign in again to manage integrations.')
      if (fields.action === 'connect') {
        const destination = integrations.start({ account: account.id, token }, fields.provider)
        if (api) return json(response, 200, { destination })
        response.setHeader('location', destination)
        return send(response, 303, 'text/plain', '', 'no-referrer')
      }
      if (fields.action === 'disconnect') {
        integrations.disconnect(account.id, fields.provider)
        return api ? json(response, 200, { disconnected: true }) : redirect(response, '/account/integrations')
      }
      throw new RequestError(422, 'INVALID_INTEGRATION_ACTION', 'Choose whether to connect or disconnect the provider.')
    }

    if (path === '/api/v1/integrations/slack' && method === 'GET') {
      if (!account) throw new RequestError(401, 'SESSION_REQUIRED', 'Sign in to access Slack delivery status.')
      return json(response, 200, slack.list(account.id))
    }

    const integrationProfile = /^\/api\/v1\/integrations\/([a-z]+)\/profile$/.exec(path)
    if (integrationProfile && method === 'GET') {
      if (!account || !token) throw new RequestError(401, 'SESSION_REQUIRED', 'Sign in to access the provider.')
      return json(response, 200, { profile: await integrations.profile(account.id, integrationProfile[1],
        () => accounts.find(token)?.id === account.id) })
    }

    if ((path === '/api/v1/integrations/linear' || path === '/account/integrations/linear') && (method === 'GET' || post)) {
      if (!account || !token) throw new RequestError(401, 'SESSION_REQUIRED', 'Sign in to manage Linear access.')
      if (!post) return api ? json(response, 200, linear.list(account.id)) : redirect(response, '/account/integrations')
      const fields = await readBody(request)
      const current = () => accounts.find(token)?.id === account.id
      if (!current()) throw new RequestError(401, 'SESSION_REQUIRED', 'Sign in again to manage Linear access.')
      const result = await linear.action(account.id, fields, current)
      if (api) return json(response, 200, result)
      if ('issue' in result) return html(response, integrationsPage(account.name, integrations.list(account.id), linear.list(account.id), result.issue))
      return redirect(response, '/account/integrations')
    }

    if ((path === '/account/models' || path === '/api/v1/model-accounts') && (post || method === 'GET')) {
      if (!account) throw new RequestError(401, 'SESSION_REQUIRED', 'Sign in to manage model accounts.')
      if (!post) {
        const models = modelAccounts.list(account.id)
        return api ? json(response, 200, models) : html(response, modelAccountsPage(account.name, models))
      }
      const fields = await readBody(request)
      if (accounts.find(token)?.id !== account.id) throw new RequestError(401, 'SESSION_REQUIRED', 'Sign in to continue.')
      if (fields.action === 'connect' || fields.action === 'refresh-catalog') {
        if (!modelAccounts.enabled) throw new RequestError(503, 'MODELS_DISABLED', 'Hosted models need an operator-configured keyring.')
        if (activeModelChecks >= 4) throw new RequestError(503, 'MODEL_ACCOUNTS_BUSY', 'Model checks are busy. Try again shortly.')
        const refresh = fields.action === 'refresh-catalog' ? modelAccounts.catalogRefresh(account.id, fields.connection, fields.revision) : undefined
        const provider = refresh?.provider ?? modelProvider(fields.provider)
        const secret = refresh?.secret ?? providerKey(fields.key)
        if (!refresh && (typeof fields.label !== 'string' || !fields.label.trim() || fields.label.trim().length > 60)) {
          throw new RequestError(422, 'INVALID_MODEL_ACCOUNT', 'Enter a model account label up to 60 characters.')
        }
        const cancel = new AbortController()
        const abort = () => cancel.abort()
        response.once('close', abort)
        activeModelChecks++
        try {
          if (response.destroyed) return
          const models = await modelApi.catalog(provider, secret, cancel.signal)
          if (response.destroyed) return
          if (accounts.find(token)?.id !== account.id) throw new RequestError(401, 'SESSION_REQUIRED', 'Sign in to continue.')
          const connection = refresh ? refresh.save(models) : modelAccounts.connect(account.id, { ...fields, provider, secret, models })
          return api ? json(response, refresh || fields.connection ? 200 : 201, connection) : redirect(response, '/account/models')
        } finally {
          response.off('close', abort)
          activeModelChecks--
        }
      }
      const changed = modelAccounts.change(account.id, fields, (options.now ?? Date.now)())
      return api ? json(response, 200, changed) : redirect(response, '/account/models')
    }

    if (path === '/account' || path.startsWith('/account/')) {
      if (!account || !token) return redirect(response, '/signin')
      const profilePage = (sent = false) =>
        identityPage(account.name, account.email, Boolean(profiles.avatar(account.id)), Boolean(identity), Boolean(sendEmailChange), sent, Boolean(sendDigest), notifications.enabled(account.id))
      if (path === '/account' && method === 'GET') return html(response, profilePage())
      if (path === '/account/avatar') {
        if (method === 'GET') {
          const avatar = profiles.avatar(account.id)
          if (!avatar) throw new RequestError(404, 'AVATAR_NOT_FOUND', 'There is no avatar for this account.')
          response.writeHead(200, {
            'content-type': 'image/png', 'x-content-type-options': 'nosniff',
            'cache-control': 'no-store', 'cross-origin-resource-policy': 'same-origin',
          })
          return response.end(avatar)
        }
        if (post) {
          const contentType = request.headers['content-type'] ?? ''
          if (!contentType.startsWith('multipart/form-data;')) throw new RequestError(415, 'UNSUPPORTED_BODY', 'Choose an avatar image.')
          const bytes = await readBytes(request, 132 * 1024)
          let form: FormData
          try {
            form = await new Response(new Uint8Array(bytes), { headers: { 'content-type': contentType } }).formData()
          } catch {
            throw new RequestError(400, 'INVALID_BODY', 'Choose an avatar image.')
          }
          const file = form.get('avatar')
          if (!(file instanceof File)) throw new RequestError(422, 'INVALID_AVATAR', 'Choose an avatar image.')
          const image = Buffer.from(await file.arrayBuffer())
          if (!accounts.find(token)) throw new RequestError(401, 'SESSION_REQUIRED', 'Sign in to manage your account.')
          profiles.setAvatar(account.id, image)
          return redirect(response, '/account')
        }
      }
      if (path === '/account/confirm-email' && sendEmailChange) {
        const rawProof = url.searchParams.get('proof')
        if (method === 'GET' && rawProof !== null) return captureProof(response, path, emailCookieName, rawProof)
        const proof = readProof(request, emailCookieName)
        if (method === 'GET') return html(response, confirmEmailPage(profiles.pending(account.id, proof)))
        if (post) {
          const fields = await readBody(request)
          await confirmPassword(fields.password)
          profiles.confirmEmailChange(account.id, proof)
          response.setHeader('set-cookie', [proofCookie(emailCookieName, '', 0), accounts.end(token)])
          return redirect(response, '/signin')
        }
      }
      if (post && path === '/account') {
        const fields = await readBody(request)
        if (!accounts.find(token)) throw new RequestError(401, 'SESSION_REQUIRED', 'Sign in to manage your account.')
        if (fields.action === 'appearance') experience.save(account.id, fields)
        else if (fields.action === 'profile') profiles.updateName(account.id, fields.name)
        else if (fields.action === 'comment-digest' && sendDigest) notifications.setEnabled(account.id, fields.enabled === 'on' || fields.enabled === true)
        else if (fields.action === 'remove-avatar') profiles.setAvatar(account.id, null)
        else if (fields.action === 'email' && sendEmailChange) {
          await confirmPassword(fields.password)
          if (activeDeliveries >= 4) throw new RequestError(503, 'MAIL_UNAVAILABLE', 'Email delivery is temporarily unavailable.')
          const change = profiles.issueEmailChange(account.id, fields.email)
          if (!await deliver(sendEmailChange, change.email, '/account/confirm-email', change.proof)) {
            throw new RequestError(503, 'MAIL_UNAVAILABLE', 'Delivery could not be confirmed. Wait a minute and try again.')
          }
          return html(response, profilePage(true), 202)
        } else if (fields.action === 'delete' && fields.confirm === 'delete') {
          await confirmPassword(fields.password)
          profiles.delete(account.id)
          response.setHeader('set-cookie', accounts.end(token))
          return redirect(response, '/signin')
        } else {
          throw new RequestError(422, 'INVALID_ACCOUNT_ACTION', 'Choose a valid account action.')
        }
        return redirect(response, '/account')
      }
    }
    if (identity && path === '/auth/oidc' && post) {
      const fields = await readBody(request)
      let session: { id: string, token: string } | undefined
      if (fields.action === 'link') {
        if (!account || !token) throw new RequestError(401, 'SESSION_REQUIRED', 'Sign in to connect an identity.')
        await confirmPassword(fields.password)
        session = { id: account.id, token }
      } else if (account) {
        return redirect(response, '/account')
      }
      const flow = await identity.start(session ? '/account' : returnPath(fields.next), session)
      response.setHeader('set-cookie', proofCookie(oidcCookieName, flow.binding, 300))
      response.setHeader('location', flow.location.href)
      return send(response, 303, 'text/plain', '', 'no-referrer')
    }
    if (identity && path === '/auth/oidc/callback' && method === 'GET') {
      const result = await identity.complete(url.search, readProof(request, oidcCookieName), token)
      response.setHeader('set-cookie', [proofCookie(oidcCookieName, '', 0), accounts.begin(result.id, token)])
      response.setHeader('location', result.next === '/account' ? '/account' : returnPath(result.next))
      return send(response, 303, 'text/plain', '', 'no-referrer')
    }

    if (path === '/forgot-password' && sendPasswordReset && (method === 'GET' || post)) {
      if (method === 'GET') return html(response, passwordRecoveryPage(false))
      const fields = await readBody(request)
      if (activeDeliveries < 4) {
        const reset = accounts.issuePasswordReset(fields.email, address)
        // A request has the same response regardless of mailbox existence or delivery outcome.
        if (reset) void deliver(sendPasswordReset, reset.email, '/reset-password', reset.proof)
      }
      return html(response, passwordRecoveryPage(true), 202)
    }

    if (path === '/reset-password' && sendPasswordReset) {
      const rawProof = url.searchParams.get('proof')
      if (method === 'GET' && rawProof !== null) return captureProof(response, path, resetCookieName, rawProof)
      const proof = readProof(request, resetCookieName)
      if (method === 'GET') return html(response, passwordResetPage(accounts.hasPasswordReset(proof)))
      if (post) {
        const fields = await readBody(request)
        try {
          await accounts.resetPassword(proof, fields.password, address)
          response.setHeader('set-cookie', [proofCookie(resetCookieName, '', 0), accounts.end(token)])
          return redirect(response, '/signin')
        } catch (error) {
          if (!(error instanceof RequestError)) throw error
          const active = accounts.hasPasswordReset(proof)
          if (!active) response.setHeader('set-cookie', proofCookie(resetCookieName, '', 0))
          return html(response, passwordResetPage(active, error.message), error.status)
        }
      }
    }

    if (path === '/verify-email') {
      const rawProof = url.searchParams.get('proof')
      if (method === 'GET' && rawProof !== null) return captureProof(response, path, proofCookieName, rawProof)
      const proof = readProof(request, proofCookieName)
      if (method === 'GET') return html(response, verificationPage(accounts.hasVerification(proof)))
      if (post) {
        const fields = await readBody(request)
        try {
          const verified = await accounts.verify(proof, fields.password, address)
          response.setHeader('set-cookie', [proofCookie(proofCookieName, '', 0), accounts.begin(verified.id, token)])
          return redirect(response, returnPath(verified.next))
        } catch (error) {
          if (!(error instanceof RequestError)) throw error
          const active = accounts.hasVerification(proof)
          if (!active) response.setHeader('set-cookie', proofCookie(proofCookieName, '', 0))
          return html(response, verificationPage(active, error.message), error.status)
        }
      }
    }

    if (path === '/signin' || path === '/register') {
      const signup = path === '/register'
      const policy = settings.current()
      const options = { signup, canSignup: policy.passwordSignup, canReset: Boolean(sendPasswordReset), canUseOidc: Boolean(identity), next: returnPath(url.searchParams.get('next')) }
      if (signup && !policy.passwordSignup) throw new RequestError(403, 'SIGNUP_DISABLED', 'Account creation is disabled.')
      if (method === 'GET') {
        if (account) return redirect(response, options.next)
        if (!signup && identity && policy.automaticOidc && url.searchParams.get('manual') !== '1') {
          try {
            const flow = await identity.start(options.next)
            response.setHeader('set-cookie', proofCookie(oidcCookieName, flow.binding, 300))
            return redirect(response, flow.location.href)
          } catch (error) {
            if (!(error instanceof RequestError)) throw error
            return html(response, authPage({ ...options, error: error.message }))
          }
        }
        return html(response, authPage(options))
      }
      if (post) {
        const fields = await readBody(request)
        options.next = returnPath(fields.next)
        try {
          const authenticated = signup
            ? await accounts.register(fields, address, sendVerification ? options.next : undefined)
            : await accounts.signIn(fields, address)
          if (authenticated.verificationNext !== undefined) {
            try {
              const sent = await emailProof(authenticated.id, authenticated.email)
              return html(response, verificationSentPage(sent))
            } catch (error) {
              if (!(error instanceof RequestError)) throw error
              return html(response, verificationSentPage(false, error.message), error.status)
            }
          }
          response.setHeader('set-cookie', accounts.begin(authenticated.id, token))
          return redirect(response, options.next)
        } catch (error) {
          if (!(error instanceof RequestError)) throw error
          return html(response, authPage({
            ...options,
            email: typeof fields.email === 'string' ? fields.email.slice(0, 254) : undefined,
            name: typeof fields.name === 'string' ? fields.name.slice(0, 80) : undefined,
            error: error.message,
          }), error.status)
        }
      }
    }

    if (path === '/signout' && post) {
      response.setHeader('set-cookie', accounts.end(token))
      return redirect(response, '/signin')
    }

    if (post && (path === '/welcome' || path === '/feedback')) {
      const fields = await readBody(request)
      if (!account || accounts.find(token)?.id !== account.id) {
        throw new RequestError(401, 'SESSION_REQUIRED', 'Sign in to continue.')
      }
      if (path === '/feedback') {
        experience.feedback(account.id, fields)
        return redirect(response, '/?feedback=received')
      }
      if (fields.action === 'starter') return redirect(response, '/canvas/' + experience.starter(account.id))
      if (fields.action !== 'dismiss') throw new RequestError(422, 'INVALID_WELCOME_ACTION', 'Choose a welcome action.')
      experience.dismiss(account.id)
      return redirect(response, '/')
    }

    const galleryTarget = /^\/(?:api\/v1\/)?gallery\/([a-f0-9-]{36})\/(copy|preview)$/.exec(path)
    if (galleryTarget && (galleryTarget[2] === 'copy' ? post : method === 'GET')) {
      if (!account) throw new RequestError(401, 'SESSION_REQUIRED', 'Sign in to access gallery designs.')
      const id = galleryTarget[1]!
      if (post) {
        const canvas = canvases.copy(account.id, id, true)
        return api ? json(response, 201, { canvas }) : redirect(response, '/canvas/' + canvas.id)
      }
      const preview = gallery.preview(id)
      response.writeHead(200, {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-store',
        'content-security-policy': "sandbox; default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'self'; base-uri 'none'",
        'x-content-type-options': 'nosniff',
        'referrer-policy': 'no-referrer',
      })
      return response.end(framePreview(preview?.source ?? '', preview?.fill ?? '#ffffff', preview?.layer_document ?? '[]'))
    }

    if ((path === '/gallery' || path === '/api/v1/gallery') && method === 'GET') {
      if (!account) {
        if (api) throw new RequestError(401, 'SESSION_REQUIRED', 'Sign in to browse published canvases.')
        return redirect(response, '/signin?next=%2Fgallery')
      }
      const publications = gallery.list()
      return api ? json(response, 200, { publications }) : html(response, galleryPage(account.name, publications))
    }

    const publicationId = publicationRoute.exec(path)?.[1]
    if (publicationId && post) {
      if (!account) throw new RequestError(401, 'SESSION_REQUIRED', 'Sign in to manage publication.')
      const fields = await readBody(request)
      if (!accounts.find(token)) throw new RequestError(401, 'SESSION_REQUIRED', 'Sign in to manage publication.')
      gallery.change(account.id, publicationId, fields.action, fields.includeContent === true || fields.includeContent === 'on')
      return api ? json(response, 200, { published: gallery.isPublished(publicationId) })
        : redirect(response, '/canvas/' + publicationId)
    }

    const workspaceMatch = workspaceRoute.exec(path)
    if (workspaceMatch && (method === 'GET' || post)) {
      const id = workspaceMatch[1]
      const operation = workspaceMatch[2]
      const workspacePath = id ? `/workspace/${id}` : '/workspace'
      if (!account) {
        if (api) throw new RequestError(401, 'SESSION_REQUIRED', 'Sign in to continue.')
        return redirect(response, `/signin?next=${encodeURIComponent(returnPath(workspacePath))}`)
      }
      if (!id) {
        if (!post) {
          const list = workspaces.list(account.id)
          return api ? json(response, 200, { workspaces: list }) : html(response, workspaceDirectory(account.name, list))
        }
        const fields = await readBody(request)
        const workspace = workspaces.create(account.id, fields.name)
        const location = `/workspace/${workspace.id}`
        response.setHeader('location', api ? `/api/v1${location}` : location)
        return api ? json(response, 201, { workspace }) : redirect(response, location)
      }

      const workspace = workspaces.get(account.id, id)
      if (!post && !operation) {
        const entries = canvases.list(account.id, (url.searchParams.get('q') ?? '').trim(), id)
        const plan = canManageWorkspace(workspace.role) ? billing.summary(id) : undefined
        if (api) return json(response, 200, { workspace, canvases: entries, billing: plan })
        return html(response, workspacePage(account.name, workspace, entries,
          canManageWorkspace(workspace.role) ? workspaces.roster(account.id, id) : undefined, plan))
      }
      if (post && operation === 'billing') {
        const fields = await readBody(request)
        const destination = await billing.begin(id, fields, () => {
          if (accounts.find(token)?.id !== account.id || workspaces.get(account.id, id).role !== 'owner') {
            throw new RequestError(403, 'WORKSPACE_OWNER_REQUIRED', 'Only the workspace owner can manage billing.')
          }
        })
        return api ? json(response, 200, { destination }) : redirect(response, destination)
      }
      if (operation === 'members') {
        if (post) workspaces.changeMembers(account.id, id, await readBody(request))
        const roster = workspaces.roster(account.id, id)
        return api ? json(response, 200, roster) : redirect(response, workspacePath)
      }
      if (post && operation === 'policy') {
        workspaces.setPolicy(account.id, id, await readBody(request))
        return api ? json(response, 200, { workspace: workspaces.get(account.id, id) }) : redirect(response, workspacePath)
      }
      if (post && operation === 'canvases') {
        const fields = await readBody(request)
        const canvas = canvases.create(account.id, fields.title, id)
        const location = `/canvas/${canvas.id}`
        response.setHeader('location', api ? `/api/v1${location}` : location)
        return api ? json(response, 201, { canvas }) : redirect(response, location)
      }
      if (post && operation === 'delete') {
        const fields = await readBody(request)
        if (fields.confirm !== true && fields.confirm !== 'yes') {
          throw new RequestError(422, 'CONFIRM_WORKSPACE_DELETE', 'Confirm that you want to delete the workspace.')
        }
        workspaces.delete(account.id, id)
        return api ? json(response, 200, { deleted: true }) : redirect(response, '/workspace')
      }
    }

    const moveId = moveRoute.exec(path)?.[1]
    if (moveId && post) {
      if (!account) throw new RequestError(401, 'SESSION_REQUIRED', 'Sign in to continue.')
      const fields = await readBody(request)
      if (!Object.hasOwn(fields, 'workspace')) {
        throw new RequestError(422, 'WORKSPACE_REQUIRED', 'Choose where to move the canvas.')
      }
      const canvas = canvases.move(account.id, moveId, fields.workspace)
      return api ? json(response, 200, { canvas }) : redirect(response, `/canvas/${moveId}`)
    }

    const library = /^\/(?:api\/v1\/)?workspace\/([a-f0-9-]{36})\/library$/.exec(path)
    if (library && (post || method === 'GET')) {
      if (!account) throw new RequestError(401, 'SESSION_REQUIRED', 'Sign in to access the library.')
      const team = workspaces.get(account.id, library[1]!)
      if (post) {
        const fields = await readBody(request)
        if (accounts.find(token)?.id !== account.id) throw new RequestError(401, 'SESSION_REQUIRED', 'Sign in to continue.')
        if (typeof fields.source !== 'string') throw new RequestError(422, 'INVALID_LIBRARY', 'Choose a source canvas.')
        const source = canvases.getSummary(account.id, fields.source)
        const version = publishLibrary(database, team, source, fields)
        return api ? json(response, 200, { version }) : redirect(response, '/workspace/' + team.id + '/library')
      }
      const entries = team.allow_links ? listLibraries(database, team.id) : []
      const sources = team.can_publish_library && team.allow_links ? canvases.list(account.id, '', team.id)
        .map(canvas => ({ ...canvas, revision: readComponents(database, canvas.id).revision, version: Number(database.prepare(
          'SELECT max(version) AS version FROM workspace_library_releases WHERE workspace_id = ? AND source_canvas_id = ?',
        ).get(team.id, canvas.id)?.version ?? 0) })) : []
      return api ? json(response, 200, { releases: entries })
        : html(response, libraryPage(account.name, team, entries, sources))
    }

    const memoryRoute = /^\/(?:api\/v1\/)?canvas\/([a-f0-9-]{36})\/guidance$/.exec(path)
    if (memoryRoute && (post || method === 'GET')) {
      if (!account) throw new RequestError(401, 'SESSION_REQUIRED', 'Sign in to access design guidance.')
      const id = memoryRoute[1]!
      const canvas = canvases.get(account.id, id)
      if (post) {
        const fields = await readBody(request, 48 * 1024)
        if (accounts.find(token)?.id !== account.id) throw new RequestError(401, 'SESSION_REQUIRED', 'Sign in to continue.')
        const result = editMemory(database, canvases.getSummary(account.id, id), account, fields)
        return api ? json(response, 200, result) : redirect(response, '/canvas/' + id + '/guidance')
      }
      const editable = canvas.role === 'owner' || canvas.role === 'edit'
      const frames = canvas.pages.flatMap(page => canvases.frames(account.id, id, page.id))
      const accessible = new Set(frames.map(frame => frame.id))
      const memory = readMemory(database, canvas)
      if (!editable) {
        memory.pins = memory.pins.filter(pin => accessible.has(pin.frame))
        memory.proposals = memory.proposals.filter(item => item.decision === 'accepted')
          .map(item => item.exemplar && !accessible.has(item.exemplar.frame) ? { ...item, exemplar: null } : item)
      }
      if (url.searchParams.get('format') === 'markdown') return send(response, 200, 'text/plain', guideMarkdown(memory))
      const history = editable ? memoryHistory(database, id) : []
      if (api) return json(response, 200, { memory, history })
      return html(response, designMemoryPage(account.name, canvas, memory, history, frames))
    }

    const taskPreview = /^\/canvas\/([a-f0-9-]{36})\/design-tasks\/([a-f0-9-]{36})\/preview$/.exec(path)
    if (taskPreview && method === 'GET') {
      if (!account) throw new RequestError(401, 'SESSION_REQUIRED', 'Sign in to preview a design task.')
      const design = taskQueue.preview(account.id, taskPreview[1]!, taskPreview[2]!,
        Number(url.searchParams.get('attempt')), Number(url.searchParams.get('slot')))
      response.writeHead(200, {
        'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store',
        'content-security-policy': "sandbox; default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'self'; base-uri 'none'; form-action 'none'",
        'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer',
      })
      return response.end(framePreview(design.source, design.fill, '[]'))
    }
    const skillRoute = /^\/(?:api\/v1\/)?canvas\/([a-f0-9-]{36})\/design-skills$/.exec(path)
    if (skillRoute && (post || method === 'GET')) {
      if (!account) throw new RequestError(401, 'SESSION_REQUIRED', 'Sign in to manage design skills.')
      const id = skillRoute[1]!
      if (post) {
        const fields = await readBody(request, 16 * 1024)
        if (accounts.find(token)?.id !== account.id) throw new RequestError(401, 'SESSION_REQUIRED', 'Sign in to continue.')
        const skill = editTaskSkill(database, canvases.getSummary(account.id, id), account.id, fields)
        return api ? json(response, fields.action === 'create' ? 201 : 200, skill) : redirect(response, '/canvas/' + id + '/design-skills')
      }
      const canvas = canvases.getSummary(account.id, id)
      const skills = taskSkills(database, canvas.id, account.id)
        .filter(skill => skill.scope === 'account' || canvas.role === 'owner' || canvas.role === 'edit')
      return api ? json(response, 200, { skills }) : html(response, designSkillsPage(account.name, canvas, skills))
    }
    const taskRoute = /^\/(?:api\/v1\/)?canvas\/([a-f0-9-]{36})\/design-tasks$/.exec(path)
    if (taskRoute && (post || method === 'GET')) {
      if (!account) throw new RequestError(401, 'SESSION_REQUIRED', 'Sign in to access your design tasks.')
      const id = taskRoute[1]!
      if (post) {
        const fields = await readBody(request, 64 * 1024)
        if (accounts.find(token)?.id !== account.id) throw new RequestError(401, 'SESSION_REQUIRED', 'Sign in to continue.')
        const attachments = Object.keys(fields).filter(key => key.startsWith('image:')).map(key => key.slice(6))
        const skills = Object.keys(fields).filter(key => key.startsWith('skill:')).map(key => key.slice(6))
        const references = Object.keys(fields).filter(key => key.startsWith('context-frame:')).map(key => key.slice(14))
        const pipeline = [fields.stage2, fields.stage3, fields.stage4].filter(Boolean)
        const result = taskQueue.change(account.id, id, api ? fields : { ...fields, attachments, skills, references, pipeline })
        return api ? json(response, fields.action === 'queue' && !('repeated' in result) ? 201 : 200, result)
          : redirect(response, '/canvas/' + id + '/design-tasks')
      }
      const canvas = canvases.get(account.id, id)
      const tasks = taskQueue.list(account.id, id)
      const shared = taskQueue.sharedProgress(account.id, id)
      const localRunners = taskQueue.localRunners(account.id, id)
      if (api) return json(response, 200, { tasks, shared, localRunners })
      const editable = canvas.role === 'owner' || canvas.role === 'edit'
      const comment = editable && url.searchParams.has('comment') ? taskComment(database, canvas, url.searchParams.get('comment')) : undefined
      const frameId = url.searchParams.get('frame') ?? comment?.frame
      const selectedFrame = editable && frameId ? canvases.frame(account.id, id, frameId) : undefined
      const requestedPage = selectedFrame?.page_id ?? comment?.page ?? url.searchParams.get('page')
      const selectedPage = canvas.pages.find(page => page.id === requestedPage)
      const references = editable ? canvas.pages.flatMap(page => canvases.frames(account.id, id, page.id)).slice(0, 100) : []
      if (selectedFrame && !references.some(frame => frame.id === selectedFrame.id)) references.unshift(selectedFrame)
      return html(response, designTasksPage(account.name, canvas, tasks, shared, listMedia(database, id),
        editable ? taskSkills(database, id, account.id) : [],
        references, editable ? modelAccounts.list(account.id) : undefined,
        { comment, frame: selectedFrame?.id, page: selectedPage?.id, localRunners, repositoryImport: Boolean(config.integrations.key) }))
    }

    const agentRoute = /^\/(?:api\/v1\/)?canvas\/([a-f0-9-]{36})\/agent-connections$/.exec(path)
    if (agentRoute && (post || method === 'GET')) {
      const id = agentRoute[1]!
      const managementPath = '/canvas/' + id + '/agent-connections'
      if (!account) {
        if (!api) return redirect(response, '/signin?next=' + encodeURIComponent(managementPath))
        throw new RequestError(401, 'SESSION_REQUIRED', 'Sign in to manage agent keys.')
      }
      if (post) {
        const fields = await readBody(request)
        if (accounts.find(token)?.id !== account.id) throw new RequestError(401, 'SESSION_REQUIRED', 'Sign in to continue.')
        const issued = agentTools.manage(account.id, id, fields)
        if (api) return json(response, issued ? 201 : 200, issued ?? { revoked: true })
        if (!issued) return redirect(response, managementPath)
        const canvas = canvases.getSummary(account.id, id)
        return html(response, agentConnectionsPage(account.name, canvas, agentTools.list(account.id, id), issued.token))
      }
      const canvas = canvases.getSummary(account.id, id)
      const connections = agentTools.list(account.id, id)
      return api ? json(response, 200, { connections }) : html(response, agentConnectionsPage(account.name, canvas, connections))
    }

    const mediaTicketRoute = /^\/api\/v1\/canvas\/([a-f0-9-]{36})\/media\/tickets$/.exec(path)
    if (mediaTicketRoute && post) {
      if (!account) throw new RequestError(401, 'SESSION_REQUIRED', 'Sign in to upload canvas media.')
      const fields = await readBody(request)
      if (accounts.find(token)?.id !== account.id) throw new RequestError(401, 'SESSION_REQUIRED', 'Sign in to continue.')
      const canvas = canvases.getSummary(account.id, mediaTicketRoute[1]!)
      const ticket = issueMediaTicket(database, canvas, account.id, fields.kind, fields.size, (options.now ?? Date.now)())
      return json(response, 201, ticket)
    }

    const fileImport = /^\/(?:api\/v1\/)?canvas\/([a-f0-9-]{36})\/import$/.exec(path)
    if (fileImport && post) {
      if (!account) throw new RequestError(401, 'SESSION_REQUIRED', 'Sign in to import a design.')
      const id = fileImport[1]!
      const canvas = canvases.get(account.id, id)
      if (canvas.role !== 'owner' && canvas.role !== 'edit') {
        throw new RequestError(403, 'CANVAS_EDIT_REQUIRED', 'Your role cannot import designs.')
      }
      const contentType = request.headers['content-type'] ?? ''
      if (!contentType.startsWith('multipart/form-data;')) {
        throw new RequestError(415, 'UNSUPPORTED_BODY', 'Upload a PDF or SVG file using a multipart form.')
      }
      const body = await readBytes(request, mediaUploadLimit + 32 * 1024)
      let form: FormData
      try {
        form = await new Response(new Uint8Array(body), { headers: { 'content-type': contentType } }).formData()
      } catch {
        throw new RequestError(400, 'INVALID_UPLOAD', 'Choose one PDF or SVG file.')
      }
      const file = form.get('file')
      const page = form.get('page')
      if (!(file instanceof File) || form.getAll('file').length !== 1 || file.size > mediaUploadLimit) {
        throw new RequestError(422, 'INVALID_UPLOAD', 'Choose one PDF or SVG file under 5 MiB.')
      }
      if (typeof page !== 'string' || !canvas.pages.some(item => item.id === page)) {
        throw new RequestError(404, 'PAGE_UNAVAILABLE', 'This page is unavailable.')
      }
      const input = Buffer.from(await file.arrayBuffer())
      const title = file.name.replace(/\.(pdf|svg)$/i, '').trim().slice(0, 105) || 'Imported design'
      const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name)
      let designs
      if (isPdf) {
        if (input.toString('ascii', 0, 5) !== '%PDF-') {
          throw new RequestError(422, 'INVALID_PDF', 'Choose a valid PDF file.')
        }
        const pages = selectedPdfPages(form.get('pages'))
        const cancel = new AbortController()
        const abort = () => cancel.abort()
        response.once('close', abort)
        try {
          if (response.destroyed) cancel.abort()
          const images = await renderer.importPdf(input, pages, cancel.signal)
          if (cancel.signal.aborted) return
          designs = images.map(({ bytes, width, height }, index) => ({
            title: title + ' · Page ' + pages[index], width, height, image: bytes,
          }))
        } finally {
          response.off('close', abort)
        }
      } else {
        if (file.type !== 'image/svg+xml' && !/\.svg$/i.test(file.name)) {
          throw new RequestError(422, 'INVALID_UPLOAD', 'Choose a PDF or SVG file.')
        }
        designs = [editableSvg(title, input)]
      }
      if (accounts.find(token)?.id !== account.id) throw new RequestError(401, 'SESSION_REQUIRED', 'Sign in to continue.')
      const frames = placeImportedDesigns(database, canvases.getSummary(account.id, id), page, account.id,
        designs, isPdf ? 'image/png' : 'image/svg+xml')
      return api ? json(response, 201, { frames }) : redirect(response, '/canvas/' + id + '?page=' + page + '&frame=' + frames[0]!.id)
    }

    const repositoryRoute = /^\/(?:api\/v1\/)?canvas\/([a-f0-9-]{36})\/repository-import$/.exec(path)
    if (repositoryRoute && (method === 'GET' || post)) {
      if (!account || !token) throw new RequestError(401, 'SESSION_REQUIRED', 'Sign in to access repository import.')
      const id = repositoryRoute[1]!
      const access = { id: account.id, name: account.name, canvas: id, current: () => accounts.find(token)?.id === account.id }
      if (post) {
        const fields = await readBody(request)
        const result = await repositories.action(access, fields)
        if (api) return json(response, fields.action === 'queue' ? 201 : 200, result)
        if ('entries' in result && result.entries) return html(response, repositoryImportPage(account.name,
          canvases.get(account.id, id), repositories.list(access), result))
        return redirect(response, `/canvas/${id}/repository-import`)
      }
      const state = repositories.list(access)
      return api ? json(response, 200, state) : html(response, repositoryImportPage(account.name, canvases.get(account.id, id), state))
    }

    const automationRoute = /^\/(?:api\/v1\/)?canvas\/([a-f0-9-]{36})\/automations$/.exec(path)
    if (automationRoute && (method === 'GET' || post)) {
      if (!account) throw new RequestError(401, 'SESSION_REQUIRED', 'Sign in to manage automations.')
      const id = automationRoute[1]!
      if (post) {
        const fields = await readBody(request, 24 * 1024)
        if (accounts.find(token)?.id !== account.id) throw new RequestError(401, 'SESSION_REQUIRED', 'Sign in to continue.')
        const result = fields.action === 'slack-handoff' ? slack.handoff(account.id, id, fields.run) : automations.manage(account.id, id, fields)
        if (api) return json(response, fields.action === 'create' ? 201 : 200, result)
        return redirect(response, `/canvas/${id}/automations`)
      }
      const workflows = automations.list(account.id, id)
      if (api) return json(response, 200, { workflows })
      const slackStatus = slack.list(account.id)
      const ticketGrants = repositories.list({ id: account.id, name: account.name, canvas: id, current: () => true }).grants
      return html(response, automationsPage(account.name, canvases.get(account.id, id), workflows,
        slackStatus.canvas === id ? slackStatus.deliveries : undefined, meta.available(account.id, id), ticketGrants))
    }

    const webhookRoute = /^\/(?:api\/v1\/)?canvas\/([a-f0-9-]{36})\/webhooks$/.exec(path)
    if (webhookRoute && (method === 'GET' || post)) {
      if (!account) throw new RequestError(401, 'SESSION_REQUIRED', 'Sign in to manage webhooks.')
      const id = webhookRoute[1]!
      const access = { account: account.id, canvas: id }
      if (post) {
        const fields = await readBody(request)
        if (accounts.find(token)?.id !== account.id) throw new RequestError(401, 'SESSION_REQUIRED', 'Sign in to continue.')
        const result = webhooks.manage(access, fields)
        if (api) return json(response, fields.action === 'create' ? 201 : 200, result)
        if (result.secret) return html(response, webhooksPage(account.name, canvases.getSummary(account.id, id),
          webhooks.list(access), webhooks.enabled, result.secret))
        return redirect(response, `/canvas/${id}/webhooks`)
      }
      const subscriptions = webhooks.list(access)
      return api ? json(response, 200, { enabled: webhooks.enabled, subscriptions })
        : html(response, webhooksPage(account.name, canvases.getSummary(account.id, id), subscriptions, webhooks.enabled))
    }

    const captureKeys = /^\/(?:api\/v1\/)?canvas\/([a-f0-9-]{36})\/capture-connections$/.exec(path)
    if (captureKeys && (method === 'GET' || post)) {
      if (!account) throw new RequestError(401, 'SESSION_REQUIRED', 'Sign in to manage capture keys.')
      const id = captureKeys[1]!
      if (post) {
        const fields = await readBody(request)
        if (accounts.find(token)?.id !== account.id) throw new RequestError(401, 'SESSION_REQUIRED', 'Sign in to continue.')
        const issued = captureSync.manage(account.id, id, fields)
        if (api) return json(response, issued ? 201 : 200, issued ?? { revoked: true })
        if (!issued) return redirect(response, `/canvas/${id}/capture-connections`)
        return html(response, captureConnectionsPage(account.name, canvases.get(account.id, id), captureSync.list(account.id, id), issued.token), 201)
      }
      const keys = captureSync.list(account.id, id)
      if (api) return json(response, 200, { keys })
      return html(response, captureConnectionsPage(account.name, canvases.get(account.id, id), keys))
    }

    const websiteCapture = /^\/(?:api\/v1\/)?canvas\/([a-f0-9-]{36})\/website-capture$/.exec(path)
    if (websiteCapture && post) {
      if (!account) throw new RequestError(401, 'SESSION_REQUIRED', 'Sign in to capture a website.')
      const id = websiteCapture[1]!, actor = account.id
      const fields = await readBody(request, 48 * 1024)
      const { page } = fields
      function editor() {
        if (accounts.find(token)?.id !== actor) throw new RequestError(401, 'SESSION_REQUIRED', 'Sign in to continue.')
        const canvas = canvases.get(actor, id)
        if (canvas.role !== 'owner' && canvas.role !== 'edit') {
          throw new RequestError(403, 'CANVAS_EDIT_REQUIRED', 'Your role cannot capture websites.')
        }
        if (typeof page !== 'string' || !canvas.pages.some(item => item.id === page)) {
          throw new RequestError(404, 'PAGE_UNAVAILABLE', 'This page is unavailable.')
        }
        return canvas
      }
      const canvas = editor()
      if (!renderer.enabled) throw new RequestError(503, 'WEBSITE_CAPTURE_DISABLED', 'Website capture needs a configured renderer.')
      const viewport = websiteViewport(fields.width, fields.height)
      const operation = fields.inspect === undefined ? fields.operation : 'preview'
      const selected = operation === 'preview' ? [fields.inspect ?? fields.target]
        : api ? fields.urls : Object.entries(fields).filter(([key]) => /^site:\d{1,2}$/.test(key)).map(([, value]) => value)
      if (operation !== 'discover' && (operation !== 'preview' && operation !== 'import' || !Array.isArray(selected) ||
        selected.length < 1 || selected.length > 4 || new Set(selected).size !== selected.length ||
        selected.some(value => typeof value !== 'string' || value.length > 2048))) {
        throw new RequestError(422, 'WEBSITE_SELECTION', 'Select up to four distinct discovered pages.')
      }
      const cancelled = new AbortController()
      const abort = () => cancelled.abort()
      const signal = AbortSignal.any([cancelled.signal, AbortSignal.timeout(35_000), ...(options.shutdown ? [options.shutdown] : [])])
      response.once('close', abort)
      try {
        if (response.destroyed) abort()
        const discovery = await website.run(fields.url, signal)
        editor()
        const { links, url: seed } = discovery
        const notes = websiteCaptureNotes
        if (operation === 'discover') {
          return api ? json(response, 200, { url: seed, links, notes })
            : html(response, websiteCapturePage(account.name, canvas, String(page), seed, notes, viewport, { links }))
        }
        const selection = selected as string[]
        if (!selection.every(url => links.some(link => link.url === url))) {
          throw new RequestError(422, 'WEBSITE_SELECTION', 'A selected page is no longer listed. Find pages again and retry.')
        }
        const designs = []
        for (const url of selection) {
          const captured = url === seed ? discovery : await website.run(url, signal)
          editor()
          const { html: document, ...design } = captured.snapshot(viewport)
          const image = await renderPng(response, { ...design, html: document }, signal)
          editor()
          if (signal.aborted) throw new RequestError(503, 'WEBSITE_CAPTURE_TIMEOUT', 'The capture timed out. Try fewer pages.')
          if (operation === 'preview') {
            const preview = websitePreview(image, url, design)
            return api ? json(response, 200, preview)
              : send(response, 200, 'text/html', websiteCapturePage(account.name, canvas, String(page), seed, notes, viewport, preview),
                'same-origin', { inlineImages: true })
          }
          designs.push(design.source === undefined ? { ...design, image } : design)
        }
        const frames = placeImportedDesigns(database, editor(), String(page), actor, designs, 'image/png')
        return api ? json(response, 201, { frames, notes })
          : redirect(response, `/canvas/${id}?page=${page}&frame=${frames[0]!.id}`)
      } finally {
        response.off('close', abort)
      }
    }

    const mediaDownload = /^\/(?:api\/v1\/)?canvas\/([a-f0-9-]{36})\/media\/([a-f0-9-]{36})$/.exec(path)
    if (mediaDownload && method === 'GET') {
      if (!account) throw new RequestError(401, 'SESSION_REQUIRED', 'Sign in to access canvas media.')
      const canvas = canvases.getSummary(account.id, mediaDownload[1]!)
      const asset = getMedia(database, canvas.id, mediaDownload[2]!)
      response.writeHead(200, {
        'cache-control': 'private, no-store',
        'content-type': asset.mime,
        'content-length': asset.bytes.length,
        'content-disposition': `attachment; filename="${asset.id}.${mediaExtension[asset.mime]}"`,
        'content-security-policy': "sandbox; default-src 'none'",
        'x-content-type-options': 'nosniff',
        'cross-origin-resource-policy': 'same-origin',
      })
      return response.end(asset.bytes)
    }

    const imageToolsRoute = /^\/(?:api\/v1\/)?canvas\/([a-f0-9-]{36})\/image-tools$/.exec(path)
    if (imageToolsRoute && (post || method === 'GET')) {
      if (!account || !token) throw new RequestError(401, 'SESSION_REQUIRED', 'Sign in to access canvas image tools.')
      const id = imageToolsRoute[1]!
      const canvas = canvases.getSummary(account.id, id)
      if (canvas.role !== 'owner' && canvas.role !== 'edit') {
        throw new RequestError(403, 'CANVAS_EDIT_REQUIRED', 'Your role cannot manage canvas images.')
      }
      const access = { account: account.id, canvas: id, current: () => accounts.find(token)?.id === account.id }
      const page = (matches?: { id: string, name: string, tags: string }[], query?: string) =>
        html(response, imageToolsPage(account.name, canvas, listMedia(database, id), imageTools.settings(access), matches, query))
      if (!post) return api ? json(response, 200, imageTools.settings(access)) : page()
      const input = await readBody(request)
      if (!api && typeof input.selection === 'string') [input.connection, input.model] = input.selection.split(':', 2)
      const abort = new AbortController()
      const cancel = () => abort.abort()
      response.once('close', cancel)
      try {
        const operationSignal = options.shutdown ? AbortSignal.any([abort.signal, options.shutdown]) : abort.signal
        const outcome = await imageTools.action(access, input, operationSignal)
        if (api) return json(response, 'state' in outcome && outcome.state === 'pending' ? 202 : 200, outcome)
        if ('icons' in outcome) return page(outcome.icons, String(input.query))
        if (input.action === 'import' || input.action === 'generate' && 'state' in outcome && outcome.state === 'available') {
          return redirect(response, '/canvas/' + id + '/media')
        }
        return redirect(response, '/canvas/' + id + '/image-tools')
      } finally {
        response.off('close', cancel)
      }
    }

    const metaRoute = /^\/(?:api\/v1\/)?canvas\/([a-f0-9-]{36})\/meta-creatives$/.exec(path)
    if (metaRoute && (post || method === 'GET')) {
      if (!account || !token) throw new RequestError(401, 'SESSION_REQUIRED', 'Sign in to manage Meta imports.')
      const id = metaRoute[1]!
      const access = { account: account.id, canvas: id, current: () => accounts.find(token)?.id === account.id }
      const details = meta.list(access)
      if (!post) return api ? json(response, 200, details) : html(response, metaCreativePage(account.name, canvases.get(account.id, id), details))
      const fields = await readBody(request)
      const stopped = new AbortController()
      const abort = () => stopped.abort()
      response.once('close', abort)
      try {
        if (response.destroyed) abort()
        const result = await meta.pull(access, fields.page, fields.requestId,
          options.shutdown ? AbortSignal.any([stopped.signal, options.shutdown]) : stopped.signal)
        return api ? json(response, result.state === 'pending' ? 202 : 200, result) : redirect(response, `/canvas/${id}/meta-creatives`)
      } finally {
        response.off('close', abort)
      }
    }

    const mediaRoute = /^\/(?:api\/v1\/)?canvas\/([a-f0-9-]{36})\/media$/.exec(path)
    if (mediaRoute && (post || method === 'GET')) {
      if (!account) throw new RequestError(401, 'SESSION_REQUIRED', 'Sign in to access canvas media.')
      const id = mediaRoute[1]!
      const canvas = canvases.get(account.id, id)
      if (!post) {
        const entries = listMedia(database, id)
        if (api) return json(response, 200, { media: entries })
        const frames = canvas.pages.flatMap(page => canvases.frames(account.id, id, page.id))
        return html(response, mediaPage(account.name, canvas, entries, frames.map(frame => canvases.frame(account.id, id, frame.id)),
          assetImporter.enabled, renderer.enabled, website.enabled && renderer.enabled, config.imageTools,
          canvas.role === 'owner' && meta.available(account.id, id)))
      }
      const contentType = request.headers['content-type'] ?? ''
      if (contentType.startsWith('multipart/form-data;')) {
        if (canvas.role !== 'owner' && canvas.role !== 'edit') {
          throw new RequestError(403, 'CANVAS_EDIT_REQUIRED', 'Your role cannot manage canvas media.')
        }
        const bytes = await readBytes(request, mediaUploadLimit + 32 * 1024)
        let form: FormData
        try {
          form = await new Response(new Uint8Array(bytes), { headers: { 'content-type': contentType } }).formData()
        } catch {
          throw new RequestError(400, 'INVALID_UPLOAD', 'Choose a media file.')
        }
        const file = form.get('file')
        if (!(file instanceof File) || form.getAll('file').length !== 1) {
          throw new RequestError(422, 'INVALID_UPLOAD', 'Choose a single media file.')
        }
        const ticket = form.get('ticket')
        if (ticket !== null && (typeof ticket !== 'string' || !/^[a-f0-9-]{36}$/.test(ticket) || form.getAll('ticket').length !== 1)) {
          throw new RequestError(422, 'INVALID_UPLOAD', 'Choose a valid upload ticket.')
        }
        const image = Buffer.from(await file.arrayBuffer())
        if (accounts.find(token)?.id !== account.id) throw new RequestError(401, 'SESSION_REQUIRED', 'Sign in to continue.')
        const asset = saveMedia(database, canvases.getSummary(account.id, id),
          { kind: form.get('kind'), name: form.get('name'), type: file.type, bytes: image },
          ticket === null ? undefined : { id: ticket, account: account.id, now: (options.now ?? Date.now)() })
        return api ? json(response, 201, { id: asset }) : redirect(response, '/canvas/' + id + '/media')
      }
      const fields = await readBody(request)
      if (accounts.find(token)?.id !== account.id) throw new RequestError(401, 'SESSION_REQUIRED', 'Sign in to continue.')
      const current = canvases.getSummary(account.id, id)
      if (fields.operation === 'import-url') {
        if (current.role !== 'owner' && current.role !== 'edit') {
          throw new RequestError(403, 'CANVAS_EDIT_REQUIRED', 'Your role cannot manage canvas media.')
        }
        const asset = await assetImporter.import(fields.url)
        if (accounts.find(token)?.id !== account.id) throw new RequestError(401, 'SESSION_REQUIRED', 'Sign in to continue.')
        const saved = saveMedia(database, canvases.getSummary(account.id, id),
          { ...asset, kind: 'image', name: fields.name })
        return api ? json(response, 201, { id: saved }) : redirect(response, '/canvas/' + id + '/media')
      }
      if (fields.operation === 'remove') removeMedia(database, current, fields.id)
      else if (fields.operation === 'apply') {
        const frame = setFrameMedia(database, current, account.id, fields)
        if (api) return json(response, 200, { frame })
      } else throw new RequestError(422, 'INVALID_CANVAS_MEDIA', 'Choose a media action.')
      return api ? json(response, 200, { ok: true }) : redirect(response, '/canvas/' + id + '/media')
    }

    const storybook = /^\/(?:api\/v1\/)?canvas\/([a-f0-9-]{36})\/storybook$/.exec(path)
    if (storybook && (method === 'GET' || post)) {
      if (!account) throw new RequestError(401, 'SESSION_REQUIRED', 'Sign in to access Storybook imports.')
      const id = storybook[1]!, actor = account.id
      function editor() {
        if (accounts.find(token)?.id !== actor) throw new RequestError(401, 'SESSION_REQUIRED', 'Sign in to continue.')
        const canvas = canvases.getSummary(actor, id)
        if (canvas.role !== 'owner' && canvas.role !== 'edit') throw new RequestError(403, 'CANVAS_EDIT_REQUIRED', 'Your role cannot import Storybook components.')
        return canvas
      }
      const canvas = editor()
      if (!post && !api) return html(response, storybookPage(account.name, canvas, storybookNotes))
      if (!post) throw new RequestError(405, 'METHOD_NOT_ALLOWED', 'Submit a Storybook capture package using POST.')
      const time = Date.now()
      for (const [key, preview] of storyPreviews) if (preview.expires <= time) storyPreviews.delete(key)
      const type = request.headers['content-type'] ?? ''
      let fields: Record<string, unknown>
      if (!api && type.startsWith('multipart/form-data;')) {
        const bytes = await readBytes(request, storybookPackageLimit + 4096)
        try {
          const form = await new Response(new Uint8Array(bytes), { headers: { 'content-type': type } }).formData()
          const file = form.get('package')
          if (!(file instanceof File) || file.size > storybookPackageLimit || form.getAll('package').length !== 1) throw new Error('Invalid upload')
          fields = { operation: 'preview', package: JSON.parse(await file.text()) }
        } catch {
          throw new RequestError(422, 'INVALID_STORYBOOK_PACKAGE', 'Upload one JSON capture package no larger than 2 MiB.')
        }
      } else fields = await readBody(request, api ? storybookPackageLimit : 8192)
      editor()
      if (fields.operation === 'preview') {
        const bundle = readStorybookPackage(fields.package)
        const stories = previewStorybook(database, canvas, bundle)
        if (api) return json(response, 200, { source: bundle.source, stories, notes: storybookNotes })
        for (const [key, preview] of storyPreviews) if (preview.actor === actor && preview.canvas === id) storyPreviews.delete(key)
        if (storyPreviews.size >= 8) throw new RequestError(503, 'STORYBOOK_BUSY', 'There are too many active previews. Try again shortly.')
        const preview = randomUUID()
        storyPreviews.set(preview, { actor, canvas: id, bundle, expires: time + 300_000 })
        return html(response, storybookPage(account.name, canvas, storybookNotes, { preview, stories, source: bundle.source }))
      }
      if (fields.operation === 'sync') {
        if (api) return json(response, 200, syncStorybook(database, canvas, actor, readStorybookPackage(fields.package), fields.stories))
        const preview = typeof fields.preview === 'string' ? storyPreviews.get(fields.preview) : undefined
        if (!preview || preview.actor !== actor || preview.canvas !== id) {
          throw new RequestError(409, 'STORYBOOK_PREVIEW_EXPIRED', 'The preview expired. Upload the package again.')
        }
        const selection = Object.entries(fields).filter(([key]) => key.startsWith('story:')).map(([, value]) => value)
        const result = syncStorybook(database, canvas, actor, preview.bundle, selection)
        return html(response, storybookPage(account.name, canvas, storybookNotes, { ...result, source: preview.bundle.source }))
      }
      throw new RequestError(422, 'INVALID_STORYBOOK_PACKAGE', 'Choose preview or synchronization.')
    }

    const design = /^\/(?:api\/v1\/)?canvas\/([a-f0-9-]{36})\/design-system(?:\/(components|library|export|preview))?$/.exec(path)
    if (design && (post || method === 'GET')) {
      if (!account) throw new RequestError(401, 'SESSION_REQUIRED', 'Sign in to access the design system.')
      const id = design[1]!, section = design[2]
      if (post) {
        const fields = await readBody(request, 96 * 1024)
        if (accounts.find(token)?.id !== account.id) throw new RequestError(401, 'SESSION_REQUIRED', 'Sign in to continue.')
        const canvas = canvases.getSummary(account.id, id)
        if (section === 'components') {
          const result = editComponents(database, canvas, account.id, fields)
          return api ? json(response, 200, result) : redirect(response, '/canvas/' + id + '/design-system#components')
        }
        if (section === 'library' && typeof fields.workspace === 'string') {
          const result = applyLibrary(database, workspaces.get(account.id, fields.workspace), canvas, account.id, fields)
          return api ? json(response, 200, result) : redirect(response, '/canvas/' + id + '/design-system#libraries')
        }
        if (section) throw new RequestError(404, 'NOT_FOUND', 'This route could not be found.')
        const result = updateSystem(database, canvas, account.id, fields)
        return api ? json(response, 200, result) : redirect(response, '/canvas/' + id + '/design-system#tokens')
      }
      const canvas = canvases.get(account.id, id)
      const system = readSystem(database, id)
      const components = readComponents(database, id)
      if (section === 'export') {
        const result = exportSystem(system, url.searchParams.get('format') ?? 'css', url.searchParams.get('theme'))
        return send(response, 200, result.type, result.body)
      }
      if (section === 'components' && api) return json(response, 200, components)
      if (section === 'preview') {
        const component = components.definitions.find(item => item.id === url.searchParams.get('component'))
        if (!component) throw new RequestError(404, 'COMPONENT_UNAVAILABLE', 'This component is unavailable.')
        const design = componentDesign(components.definitions, component)
        response.writeHead(200, {
          'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store',
          'content-security-policy': "sandbox; default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'self'",
          'x-content-type-options': 'nosniff',
        })
        return response.end(framePreview(design.source, design.fill, design.layers ?? '[]'))
      }
      if (api) return json(response, 200, system)
      const teams = workspaces.list(account.id)
      const releases = teams.filter(team => team.allow_links).flatMap(team =>
        listLibraries(database, team.id).map(release => ({ ...release, team })))
      const frames = canvas.pages.flatMap(page => canvases.frames(account.id, id, page.id))
      return html(response, designSystemPage(account.name, canvas, system, components, releases, frames))
    }

    const presenceCanvas = presenceRoute.exec(path)?.[1]
    if (post && presenceCanvas) {
      if (!account) throw new RequestError(401, 'SESSION_REQUIRED', 'Sign in to share your presence.')
      const fields = await readBody(request, 2048)
      if (accounts.find(token)?.id !== account.id) throw new RequestError(401, 'SESSION_REQUIRED', 'Sign in to continue.')
      const canvas = canvases.get(account.id, presenceCanvas)
      if (canvas.role !== 'edit' && canvas.role !== 'owner') throw new RequestError(403, 'CANVAS_EDIT_REQUIRED', 'Your role cannot broadcast editor presence.')
      const page = canvas.pages.find(item => item.id === fields.page)
      if (!page) throw new RequestError(404, 'PAGE_UNAVAILABLE', 'This page is unavailable.')
      presence.publish(canvas.id, account, page.id, fields, () => {
        if (accounts.find(token)?.id !== account.id) return false
        try {
          const current = canvases.get(account.id, canvas.id)
          return (current.role === 'edit' || current.role === 'owner') && current.pages.some(item => item.id === page.id)
        } catch (error) {
          if (error instanceof RequestError && error.status === 404) return false
          throw error
        }
      })
      return json(response, 200, { acknowledged: true })
    }

    const live = eventsRoute.exec(path)?.[1]
    if (live && method === 'GET') {
      if (request.headers['sec-fetch-site'] === 'cross-site') {
        throw new RequestError(403, 'ORIGIN_DENIED', 'Live canvases require the DesignDesk origin.')
      }
      const [kind, id] = live.split('/') as [string, string]
      let sharedCanvasId: string | undefined
      return streamCanvas(response, () => {
        const viewer = accounts.find(token)
        try {
          if (kind === 'share') {
            if (account && viewer?.id !== account.id) return undefined
            const canvas = canvases.getSharedSummary(id, viewer?.id)
            sharedCanvasId = canvas.id
            return canvas
          }
          if (!viewer) return undefined
          const canvas = canvases.get(viewer.id, id)
          const requested = url.searchParams.get('page')
          const page = canvas.pages.find(item => item.id === requested) ?? canvas.pages[0]
          const frames = page ? canvases.frames(viewer.id, id, page.id) : []
          return { ...canvas, revision: designRevision(page?.id, canvas.pageRevision, frames, comments.revision(id)), presence: presence.visible(id, viewer.id) }
        } catch (error) {
          if (!(error instanceof RequestError) || error.status !== 404) throw error
          if (viewer && sharedCanvasId) {
            try {
              canvases.getSummary(viewer.id, sharedCanvasId)
              return { location: '/canvas/' + sharedCanvasId }
            } catch (fallbackError) {
              if (!(fallbackError instanceof RequestError) || fallbackError.status !== 404) throw fallbackError
            }
          }
          return undefined
        }
      })
    }

    const discussion = commentRoute.exec(path)?.[1]
    if (discussion && (method === 'GET' || post)) {
      if (!account) throw new RequestError(401, 'SESSION_REQUIRED', 'Sign in to access comments.')
      const [kind, id] = discussion.split('/') as [string, string]
      if (api && kind === 'share') throw new RequestError(404, 'NOT_FOUND', 'This route could not be found.')
      const fields = post ? await readBody(request) : undefined
      if (!accounts.find(token)) throw new RequestError(401, 'SESSION_REQUIRED', 'Sign in to access comments.')
      const canvas = kind === 'share' ? canvases.getSharedSummary(id, account.id) : canvases.getSummary(account.id, id)
      const thread = fields && comments.change(canvas, account.id, fields)
      if (!fields) notifications.seen(account.id, canvas.id)
      if (!api) return redirect(response, '/' + discussion + (thread ? '#thread-' + thread.root : '#comments'))
      return thread ? json(response, 201, thread) : json(response, 200, { comments: comments.list(canvas, account.id) })
    }

    const shareToken = shareRoute.exec(path)?.[1]
    if (shareToken && (method === 'GET' || post)) {
      if (!post) {
        const canvas = canvases.getShared(shareToken, account?.id)
        return html(response, sharedCanvasPage(canvas, path, Boolean(account), undefined, account ? comments.list(canvas, account.id) : []))
      }
      if (!account) throw new RequestError(401, 'SESSION_REQUIRED', 'Sign in to edit a shared canvas.')
      const fields = await readBody(request)
      try {
        canvases.renameShared(shareToken, account.id, fields.title)
        return redirect(response, path)
      } catch (error) {
        if (!(error instanceof RequestError) || error.status !== 422) throw error
        const canvas = canvases.getShared(shareToken, account.id)
        return html(response, sharedCanvasPage(canvas, path, true, error.message, comments.list(canvas, account.id)), 422)
      }
    }

    const shareId = manageShareRoute.exec(path)?.[1]
    if (shareId && (method === 'GET' || post)) {
      const canvasPath = `/canvas/${shareId}`
      if (!account) {
        if (api) throw new RequestError(401, 'SESSION_REQUIRED', 'Sign in to continue.')
        return redirect(response, `/signin?next=${encodeURIComponent(canvasPath)}`)
      }
      const settingsPath = canvasPath + '?share=1#canvas-sharing'
      if (!post) {
        const role = canvases.getShareRole(account.id, shareId)
        return api ? json(response, 200, { role }) : redirect(response, settingsPath)
      }
      const fields = await readBody(request)
      try {
        const shared = canvases.changeShare(account.id, shareId, fields)
        if (!shared) return api ? json(response, 200, { role: null }) : redirect(response, settingsPath)
        const link = new URL(`/share/${shared.token}`, config.origin).href
        return api ? json(response, 201, { link, role: shared.role })
          : send(response, 201, 'text/html', shareCreatedPage(link, settingsPath), 'no-referrer')
      } catch (error) {
        if (api || !(error instanceof RequestError) || error.status !== 422) throw error
        return html(response, canvasPage(account.name, canvases.get(account.id, shareId), {
          members: canvases.listMembers(account.id, shareId),
          shareRole: canvases.getShareRole(account.id, shareId),
          shareOpen: true, error: error.message,
        }), error.status)
      }
    }

    const accessId = accessRoute.exec(path)?.[2]
    if (accessId && (method === 'GET' || post)) {
      const canvasPath = `/canvas/${accessId}`
      if (!account) {
        if (api) throw new RequestError(401, 'SESSION_REQUIRED', 'Sign in to continue.')
        return redirect(response, `/signin?next=${encodeURIComponent(canvasPath)}`)
      }
      if (method === 'GET') {
        const members = canvases.listMembers(account.id, accessId)
        return api ? json(response, 200, { members }) : redirect(response, canvasPath)
      }
      const fields = await readBody(request)
      try {
        const members = canvases.changeAccess(account.id, accessId, fields)
        return api ? json(response, 200, { members }) : redirect(response, canvasPath + '?access=1#canvas-access')
      } catch (error) {
        if (api || !(error instanceof RequestError) || error.status !== 422) throw error
        return html(response, canvasPage(account.name, canvases.get(account.id, accessId), {
          members: canvases.listMembers(account.id, accessId), error: error.message, accessOpen: true,
          shareRole: canvases.get(account.id, accessId).role === 'owner' ? canvases.getShareRole(account.id, accessId) : undefined,
        }), error.status)
      }
    }

    const prototypeRouteMatch = prototypeRoute.exec(path)
    if (prototypeRouteMatch && (method === 'GET' || post)) {
      const apiPrefix = prototypeRouteMatch[1]
      const id = prototypeRouteMatch[2]!
      if (!account) {
        if (apiPrefix) throw new RequestError(401, 'SESSION_REQUIRED', 'Sign in to play this prototype.')
        return redirect(response, '/signin?next=' + encodeURIComponent(returnPath(path + url.search)))
      }
      if (post) {
        const fields = await readBody(request)
        if (accounts.find(token)?.id !== account.id) throw new RequestError(401, 'SESSION_REQUIRED', 'Sign in to continue.')
        const canvas = canvases.get(account.id, id)
        const revision = updatePrototype(database, canvas, fields)
        return apiPrefix ? json(response, 200, { revision }) : redirect(response, '/canvas/' + id + '/prototype?edit=1')
      }
      const canvas = canvases.get(account.id, id)
      const prototype = readPrototype(database, id, url.searchParams.get('page'))
      const editable = canvas.role === 'owner' || canvas.role === 'edit'
      if (apiPrefix) {
        return json(response, 200, editable ? prototype : { ...prototype, hotspots: prototype.hotspots.filter(item => !item.broken) })
      }
      return html(response, prototypePage(canvas, prototype, editable && url.searchParams.get('edit') === '1',
        editable, url.searchParams.get('hotspot')))
    }

    const approvals = approvalsRoute.exec(path)
    if (post && approvals) {
      if (!account) throw new RequestError(401, 'SESSION_REQUIRED', 'Sign in to review frames.')
      const fields = await readBody(request)
      if (accounts.find(token)?.id !== account.id) throw new RequestError(401, 'SESSION_REQUIRED', 'Sign in to continue.')
      const id = approvals[2]!
      const frames = approvals[1] ? fields.frames : Object.entries(fields)
        .filter(([key]) => key.startsWith('frame:')).map(([key, revision]) => ({ frame: key.slice(6), revision }))
      const reviewed = canvases.reviewFrames(account.id, id, fields.action, frames)
      if (approvals[1]) return json(response, 200, { frames: reviewed })
      const page = typeof fields.page === 'string' && canvasIdPattern.test(fields.page) ? '?page=' + fields.page : ''
      return redirect(response, '/canvas/' + id + page)
    }

    const imageToken = /^\/frame-image\/([a-f0-9]{64})\.png$/.exec(path)?.[1]
    if (imageToken && method === 'GET') {
      const frame = imageLinks.current(imageToken)
      const document = imageSnapshot(frame)
      const key = frameImageSnapshotKey(frame, document)
      const cached = liveImages.get(key)
      if (cached) return sendPng(response, cached, frame.revision)
      const bytes = await renderPng(response, { ...frame, html: document })
      const current = imageLinks.current(imageToken)
      if (frameImageSnapshotKey(current, imageSnapshot(current)) !== key) {
        throw new RequestError(409, 'IMAGE_REVISION_CHANGED', 'The frame changed during rendering. Reload the image.')
      }
      liveImages.set(key, bytes)
      return sendPng(response, bytes, frame.revision)
    }

    const pageLayer = /^\/(?:api\/v1\/)?canvas\/([a-f0-9-]{36})\/pages\/([a-f0-9-]{36})\/layer\/([a-f0-9-]{36})\.png$/.exec(path)
    if (pageLayer && method === 'GET') {
      if (!account) throw new RequestError(401, 'SESSION_REQUIRED', 'Sign in to export this layer.')
      const id = pageLayer[1]!, page = pageLayer[2]!, layer = pageLayer[3]!
      const canvas = canvases.get(account.id, id)
      if (!canvas.pages.some(entry => entry.id === page)) throw new RequestError(404, 'PAGE_UNAVAILABLE', 'This page is unavailable.')
      if (url.searchParams.has('revision') && url.searchParams.get('revision') !== String(canvas.pageRevision)) {
        throw new RequestError(409, 'LAYER_REVISION_CHANGED', 'The page changed. Reload it before exporting the layer.')
      }
      const snapshot = layerExport(pageLayerDocument(database, id, page), layer)
      const bytes = await renderPng(response, snapshot)
      if (accounts.find(token)?.id !== account.id) throw new RequestError(401, 'SESSION_REQUIRED', 'Sign in to download this layer.')
      if (!canvases.get(account.id, id).pages.some(entry => entry.id === page)) {
        throw new RequestError(404, 'PAGE_UNAVAILABLE', 'This page is unavailable.')
      }
      return sendPng(response, bytes, canvas.pageRevision, 'designdesk-layer.png')
    }

    const pdfRoute = /^\/(?:api\/v1\/)?canvas\/([a-f0-9-]{36})\/exports\/pdf$/.exec(path)
    if (pdfRoute && method === 'GET') {
      if (!account) throw new RequestError(401, 'SESSION_REQUIRED', 'Sign in to export these frames.')
      const canvasId = pdfRoute[1]!
      const actor = account.id
      canvases.getSummary(actor, canvasId)
      const picks = url.searchParams.getAll('frame')
      if (!picks.length || picks.length > 40 || new Set(picks).size !== picks.length ||
          picks.some(pick => !/^[a-f0-9-]{36}:\d+$/.test(pick))) {
        throw new RequestError(422, 'INVALID_PDF_SELECTION', 'Select one to 40 distinct frame revisions.')
      }
      function* snapshots() {
        for (const pick of picks) {
          const [id, revision] = pick.split(':') as [string, string]
          const saved = canvases.version(actor, canvasId, id, revision)
          yield { width: saved.width, height: saved.height, html: framePreview(saved.source, saved.fill, saved.layer_document,
            undefined, renderMedia(database, canvasId, saved.media_document), true) }
        }
      }
      const cancelled = new AbortController()
      const abort = () => cancelled.abort()
      response.once('close', abort)
      try {
        const bytes = await renderer.pdf(pdfDocument(snapshots()), cancelled.signal)
        if (accounts.find(token)?.id !== actor) throw new RequestError(401, 'SESSION_REQUIRED', 'Sign in to download these frames.')
        for (const pick of picks) canvases.frame(actor, canvasId, pick.slice(0, 36))
        response.writeHead(200, {
          'cache-control': 'private, no-store', 'content-disposition': 'attachment; filename="designdesk-frames.pdf"',
          'content-type': 'application/pdf', 'content-length': bytes.length, 'x-content-type-options': 'nosniff',
          'cross-origin-resource-policy': 'same-origin',
        })
        return response.end(bytes)
      } finally {
        response.off('close', abort)
      }
    }

    const frameMatch = frameRoute.exec(path)
    if (frameMatch && (method === 'GET' || post)) {
      if (!account) {
        if (!api && method === 'GET' && frameMatch[3]) {
          const next = frameMatch[3] === 'preview' ? returnPath(path + url.search) : '/'
          if (next !== '/') return redirect(response, '/signin?next=' + encodeURIComponent(next))
          throw new RequestError(401, 'SESSION_REQUIRED', 'Sign in to preview this frame.')
        }
        if (api) throw new RequestError(401, 'SESSION_REQUIRED', 'Sign in to access frames.')
        return redirect(response, '/signin')
      }
      const [, canvasId, frameId, operation] = frameMatch
      if (method === 'GET') {
        if (frameId) {
          const frame = canvases.frame(account.id, canvasId!, frameId)
          if (operation === 'history' && api) {
            return json(response, 200, { history: canvases.history(account.id, canvasId!, frameId) })
          }
          if (operation === 'handoff' && api) {
            return json(response, 200, { frame: canvases.approvedVersion(account.id, canvasId!, frameId, url.searchParams.get('revision') ?? '') })
          }
          if (operation === 'image-link' && api) {
            const info = imageLinks.info(canvases.getSummary(account.id, canvasId!), frame.id)
            if (!info) throw new RequestError(403, 'CANVAS_OWNER_REQUIRED', 'Only the canvas owner can manage live image links.')
            return json(response, 200, info)
          }
          if (operation === 'png') {
            return exportFramePng(response, account.id, canvasId!, frame, url.searchParams.get('revision'), url.searchParams.get('layer'), () => {
              if (accounts.find(token)?.id !== account.id) throw new RequestError(401, 'SESSION_REQUIRED', 'Sign in to download this frame.')
            })
          }
          if (operation === 'replay' && !api) {
            const version = canvases.version(account.id, canvasId!, frameId, url.searchParams.get('revision'))
            const steps = (JSON.parse(version.stream_offsets) as number[]).length
            const step = Number(url.searchParams.get('step') ?? '1')
            if (!Number.isInteger(step) || step < 1 || step > steps) {
              throw new RequestError(404, 'REPLAY_STEP_UNAVAILABLE', 'This replay step is unavailable.')
            }
            return html(response, frameReplayPage(canvasId!, frame, version.revision, step, steps))
          }
          if (operation === 'preview' && !api) {
            const revision = url.searchParams.get('revision')
            const step = url.searchParams.get('step')
            const saved = revision === null ? undefined : canvases.version(account.id, canvasId!, frameId, revision)
            const design = saved ?? frame
            let source = design.source
            if (step !== null) {
              const offsets = saved ? JSON.parse(saved.stream_offsets) as number[] : []
              const offset = /^\d+$/.test(step) ? offsets[Number(step) - 1] : undefined
              if (!offset) throw new RequestError(404, 'REPLAY_STEP_UNAVAILABLE', 'This replay step is unavailable.')
              source = source.slice(0, offset)
            }
            const exporting = url.searchParams.get('export') === '1'
            const nonce = !exporting && url.searchParams.get('measure') === '1' ? randomBytes(18).toString('base64') : undefined
            const document = framePreview(source, design.fill, design.layer_document, nonce, renderMedia(database, canvasId!, design.media_document), exporting)
            const sandbox = nonce ? `sandbox allow-scripts; script-src 'nonce-${nonce}'` : 'sandbox'
            response.writeHead(200, {
              ...(exporting ? { 'content-disposition': 'attachment; filename="designdesk-frame.html"' } : {}),
              'content-type': 'text/html; charset=utf-8',
              'cache-control': 'no-store',
              'content-security-policy': `${sandbox}; default-src 'none'; style-src 'unsafe-inline'; font-src data:; img-src data:; frame-ancestors 'self'; base-uri 'none'; form-action 'none'`,
              'x-content-type-options': 'nosniff',
              'referrer-policy': 'no-referrer',
            })
            return response.end(document)
          }
          if (!operation && api) return json(response, 200, { frame })
        } else if (api) {
          const canvas = canvases.get(account.id, canvasId!)
          const page = url.searchParams.get('page') ?? canvas.pages[0]?.id
          const frames = page ? canvases.frames(account.id, canvas.id, page) : []
          return json(response, 200, { frames: url.searchParams.get('approved') === '1'
            ? frames.filter(frame => frame.approval === 'approved') : frames })
        }
        throw new RequestError(404, 'NOT_FOUND', 'This route could not be found.')
      }
      if (operation === 'image-link' && frameId) {
        const fields = await readBody(request)
        if (accounts.find(token)?.id !== account.id) throw new RequestError(401, 'SESSION_REQUIRED', 'Sign in to manage live image links.')
        if (fields.action === 'create' && !renderer.enabled) throw new RequestError(503, 'RENDER_UNAVAILABLE', 'Configure an image renderer before sharing a live image.')
        const result = imageLinks.manage(canvases.getSummary(account.id, canvasId!), frameId, fields.action)
        const back = `/canvas/${canvasId}?frame=${frameId}`
        if (!result) return api ? json(response, 200, { expiresAt: null }) : redirect(response, back)
        if (api) return json(response, 201, result)
        return send(response, 201, 'text/html', shareCreatedPage(new URL(result.path, config.origin).href, back, 'Live image'), 'no-referrer')
      }
      if (operation || frameId) throw new RequestError(404, 'NOT_FOUND', 'This route could not be found.')
      const fields = await readBody(request, 160 * 1024)
      if (accounts.find(token)?.id !== account.id) throw new RequestError(401, 'SESSION_REQUIRED', 'Sign in to continue.')
      const result = canvases.editFrame(account.id, canvasId!, fields)
      if (api) return json(response, fields.action === 'create' ? 201 : 200, result)
      const focus = result.frame ? '&frame=' + result.frame.id : ''
      return redirect(response, `/canvas/${canvasId}?page=${result.page}${focus}`)
    }

    const lifecycle = lifecycleRoute.exec(path)
    if (lifecycle && (post || (method === 'GET' && lifecycle[2] === 'pages' && api))) {
      if (!account) {
        if (api) throw new RequestError(401, 'SESSION_REQUIRED', 'Sign in to continue.')
        return redirect(response, '/signin')
      }
      const id = lifecycle[1]!
      if (!post) {
        const { pages, pageRevision } = canvases.get(account.id, id)
        const page = url.searchParams.get('page')
        if (page !== null && !pages.some(entry => entry.id === page)) {
          throw new RequestError(404, 'PAGE_UNAVAILABLE', 'This page is unavailable.')
        }
        return json(response, 200, page === null ? { pages, revision: pageRevision }
          : { pages, revision: pageRevision, layerDocument: pageLayerDocument(database, id, page) })
      }
      const fields = await readBody(request, api && lifecycle[2] === 'pages' ? 160 * 1024 : 8192)
      if (accounts.find(token)?.id !== account.id) throw new RequestError(401, 'SESSION_REQUIRED', 'Sign in to continue.')
      if (lifecycle[2] === 'pages') {
        try {
          const operation = fields.action === 'layer' && fields.operation === 'enclose' ? { ...fields, action: 'enclose-layers' } : fields
          const result = canvases.editPages(account.id, id, operation)
          const focus = result.frame ? `&frame=${result.frame}` : ''
          const path = result.active ? `/canvas/${id}?page=${result.active}${focus}` : `/canvas/${id}`
          return api ? json(response, 200, { ...result,
            layerDocument: operation.action === 'layer' && result.active ? pageLayerDocument(database, id, result.active) : undefined,
          }) : redirect(response, path)
        } catch (error) {
          if (api || !(error instanceof RequestError) || (error.status !== 409 && error.status !== 422)) throw error
          const canvas = canvases.get(account.id, id)
          const activePage = canvas.pages.find(page => page.id === fields.page) ?? canvas.pages[0]
          return html(response, canvasPage(account.name, canvas, {
            error: error.message, activePage,
            frames: activePage ? canvases.frames(account.id, id, activePage.id) : [],
            guides: activePage ? canvases.guides(account.id, id, activePage.id) : [],
            pageLayers: activePage ? pageLayerDocument(database, id, activePage.id) : '[]',
            pageRevision: canvas.pageRevision, comments: comments.list(canvas, account.id), commentsRevision: comments.revision(id),
          }), error.status)
        }
      }
      if (lifecycle[2] === 'duplicate') {
        const canvas = canvases.copy(account.id, id)
        if (!api) return redirect(response, `/canvas/${canvas.id}`)
        response.setHeader('location', `/api/v1/canvas/${canvas.id}`)
        return json(response, 201, { canvas })
      }
      if (fields.confirm !== true && fields.confirm !== 'delete') {
        throw new RequestError(422, 'CONFIRM_CANVAS_DELETE', 'Confirm that you want to delete this canvas.')
      }
      canvases.delete(account.id, id)
      return api ? json(response, 200, { deleted: true }) : redirect(response, '/')
    }

    if (path === '/preferences/discovery' && post) {
      if (!account) return redirect(response, '/signin')
      const fields = await readBody(request)
      if (accounts.find(token)?.id !== account.id) return redirect(response, '/signin')
      const params = new URLSearchParams()
      for (const key of ['q', 'ownership', 'workspace', 'sort', 'layout']) {
        if (typeof fields[key] === 'string') params.set(key, fields[key].slice(0, 120))
      }
      saveDiscoveryPreferences(database, account.id, readDiscovery(params, workspaces.list(account.id)))
      return redirect(response, '/?' + params.toString())
    }

    const match = canvasRoute.exec(path)
    const home = path === '/' && method === 'GET'
    const listing = path === '/api/v1/canvas' && method === 'GET'
    const session = path === '/api/v1/session' && method === 'GET'
    if (home || listing || session || (match && (post || (method === 'GET' && match[2])))) {
      if (!account) {
        if (api) throw new RequestError(401, 'SESSION_REQUIRED', 'Sign in to continue.')
        return redirect(response, `/signin?next=${encodeURIComponent(returnPath(path + url.search))}`)
      }
      if (session) return json(response, 200, { account })
      if (home || listing) {
        const teams = workspaces.list(account.id)
        const view = readDiscovery(url.searchParams, teams, home ? discoveryPreferences(database, account.id) : undefined)
        const workspace = view.workspace === 'all' || view.workspace === 'personal' ? null : view.workspace
        const results = canvases.list(account.id, view.query, workspace, { ...view, personal: view.workspace === 'personal' })
        return listing ? json(response, 200, { canvases: results }) : html(response, dashboard(account.name, results, view, teams, undefined, '', { welcome: experience.showWelcome(account.id), received: url.searchParams.get('feedback') === 'received' }))
      }
      const id = match?.[2]
      if (id && method === 'GET') {
        const result = canvases.get(account.id, id)
        const pageId = url.searchParams.get('page')
        let page = result.pages.find(item => item.id === pageId) ?? result.pages[0]
        const frameId = url.searchParams.get('frame')
        let selectedFrame: Frame | undefined
        if (frameId) {
          try {
            selectedFrame = canvases.frame(account.id, id, frameId)
            const framePageId = selectedFrame.page_id
            page = result.pages.find(item => item.id === framePageId) ?? page
          } catch (error) {
            if (!(error instanceof RequestError) || error.status !== 404) throw error
          }
        }
        const pageLayers = page ? pageLayerDocument(database, id, page.id) : '[]'
        const elementId = url.searchParams.get('element')
        const pageMatches = !pageId || page?.id === pageId || Boolean(selectedFrame)
        const element = pageMatches && (!frameId || selectedFrame) && elementId
          ? locateLayer(frameLayers(selectedFrame?.layer_document ?? pageLayers), elementId)?.layer.id : undefined
        const unavailableTarget = Boolean(!pageMatches || (frameId && !selectedFrame) || (elementId !== null && !element))
        if (api) {
          const focus = nestedCanvasTargets.some(target => url.searchParams.has(target))
          return json(response, 200, focus ? { canvas: result, page, frame: selectedFrame, element, unavailableTarget } : { canvas: result })
        }
        if (sendDigest) notifications.seen(account.id, id)
        return html(response, canvasPage(account.name, result, {
          activePage: page, unavailableTarget, pageRevision: result.pageRevision,
          pageLayers, element, renderPng: renderer.enabled,
          webhooks: webhooks.enabled,
          imageLink: selectedFrame ? imageLinks.info(result, selectedFrame.id) : undefined,
          frames: page ? canvases.frames(account.id, id, page.id) : [], selectedFrame,
          guides: page ? canvases.guides(account.id, id, page.id) : [],
          history: selectedFrame ? canvases.history(account.id, id, selectedFrame.id) : [],
          reversals: selectedFrame ? canvases.reversals(account.id, id, selectedFrame.id) : undefined,
          members: result.manage_members ? canvases.listMembers(account.id, id) : undefined,
          accessOpen: url.searchParams.get('access') === '1',
          shareRole: result.role === 'owner' ? canvases.getShareRole(account.id, id) : undefined,
          shareOpen: url.searchParams.get('share') === '1',
          workspaces: result.role === 'owner' ? workspaces.list(account.id) : undefined,
          comments: comments.list(result, account.id), commentsRevision: comments.revision(id),
          publication: result.role === 'owner' ? gallery.isPublished(result.id) : undefined,
        }))
      }
      const fields = await readBody(request)
      try {
        const result = id ? canvases.rename(account.id, id, fields.title) : canvases.create(account.id, fields.title)
        const location = `/canvas/${result.id}`
        const page = result.pages.find(item => item.id === fields.activePage)
        const destination = page ? `${location}?page=${page.id}` : location
        response.setHeader('location', api ? `/api/v1${location}` : destination)
        return api ? json(response, id ? 200 : 201, { canvas: result }) : redirect(response, destination)
      } catch (error) {
        if (api || !(error instanceof RequestError) || error.status !== 422) throw error
        const title = typeof fields.title === 'string' ? fields.title.slice(0, 120) : ''
        if (!id) {
          const teams = workspaces.list(account.id)
          const view = readDiscovery(new URLSearchParams(), teams, discoveryPreferences(database, account.id))
          const results = canvases.list(account.id, '', null, { ...view, personal: false })
          return html(response, dashboard(account.name, results, view, teams, error.message, title), error.status)
        }
        const result = canvases.get(account.id, id)
        return html(response, canvasPage(account.name, result, {
          error: error.message, pendingTitle: title,
          members: result.manage_members ? canvases.listMembers(account.id, id) : undefined,
          shareRole: result.role === 'owner' ? canvases.getShareRole(account.id, id) : undefined,
        }), error.status)
      }
    }
    throw new RequestError(404, 'NOT_FOUND', 'This route could not be found.')
  }

  const server = createServer({ requestTimeout: 15_000, headersTimeout: 10_000 }, (request, response) => {
    const requestId = randomUUID()
    response.setHeader('x-request-id', requestId)
    void operations.correlation.run(requestId, async () => {
      const token = accounts.token(request.headers.cookie)
      const account = accounts.find(token)
      const preference = account ? experience.read(account.id) : { theme: 'system', locale: 'en' } as const
      return appearanceContext.run(preference, () => handle(request, response, token, account))
    }).catch((error: unknown) => {
      if (!request.complete) request.resume()
      if (response.destroyed) return
      const known = error instanceof RequestError
      const status = known ? error.status : 500
      const code = known ? error.code : 'INTERNAL_ERROR'
      const message = known ? error.message : 'DesignDesk could not complete this request.'
      if (!known) operations.correlation.run(requestId, () => operations.record('request', 'request_failed'))
      else if (status >= 500 && code.startsWith('MODEL_')) {
        operations.correlation.run(requestId, () => operations.record('model', 'model_provider_request_failed'))
      } else if (config.renderSpool && ['RENDER_FAILED', 'RENDER_TIMEOUT', 'RENDER_UNAVAILABLE'].includes(code)) {
        operations.correlation.run(requestId, () => operations.record('renderer', 'render_request_failed'))
      }
      if (request.url?.startsWith('/api/')) {
        json(response, status, { error: { code, message } })
      } else {
        html(response, errorPage(status === 404 ? 'Page unavailable' : 'Request unsuccessful', message), status)
      }
    })
  })
  if (sendDigest) {
    const timer = setInterval(() => void notifications.flush().catch(() => {
      operations.record('mail', 'comment_digest_flush_failed')
    }), 30_000)
    timer.unref()
    server.once('close', () => clearInterval(timer))
  }
  if (modelAccounts.enabled) {
    const timer = setInterval(() => void hostedWorker.tick().catch(() => {
      operations.record('model', 'hosted_worker_tick_failed')
    }), 1_000)
    timer.unref()
    server.once('close', () => {
      clearInterval(timer)
      hostedWorker.stop()
    })
  }
  if (config.integrations.linearAppToken) {
    const timer = setInterval(() => {
      if (options.shutdown?.aborted) return
      void linear.tick().catch(() => console.error(JSON.stringify({ event: 'linear_activity_tick_failed' })))
    }, 1_000)
    timer.unref()
    server.once('close', () => clearInterval(timer))
  }
  if (config.slack) {
    const timer = setInterval(() => {
      if (options.shutdown?.aborted) return
      void slack.tick().catch(() => console.error(JSON.stringify({ event: 'slack_delivery_tick_failed' })))
    }, 1_000)
    timer.unref()
    server.once('close', () => clearInterval(timer))
  }
  if (webhooks.enabled) {
    const timer = setInterval(() => void webhooks.tick().catch(() => {
      console.error(JSON.stringify({ event: 'webhook_delivery_tick_failed' }))
    }), 1000)
    timer.unref()
    server.once('close', () => {
      clearInterval(timer)
      webhooks.stop()
    })
  }
  const automationTimer = setInterval(() => {
    if (options.shutdown?.aborted) return
    try { automations.tick() } catch { console.error(JSON.stringify({ event: 'automation_tick_failed' })) }
  }, 1000)
  automationTimer.unref()
  server.once('close', () => clearInterval(automationTimer))
  return server
}
