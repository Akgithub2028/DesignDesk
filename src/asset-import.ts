import { lookup } from 'node:dns'
import { Agent, get } from 'node:https'
import { BlockList, isIPv4 } from 'node:net'
import type { LookupFunction } from 'node:net'
import { mediaUploadLimit } from './frame-media.js'
import { RequestError } from './http.js'

const excluded = new BlockList()
for (const [network, mask] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16],
  ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) excluded.addSubnet(network, mask)

const imageTypes = ['image/png', 'image/svg+xml']
const hostnamePattern = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{1,62}$/
export type DownloadAsset = (url: URL, signal: AbortSignal) => Promise<{ bytes: Buffer, type: string }>

export function readAssetHosts(value = '', setting = 'ASSET_IMPORT_HOSTS') {
  const hosts = value.toLowerCase().split(',').map(host => host.trim()).filter(Boolean)
  if (hosts.some(host => !hostnamePattern.test(host) || host.length > 253)) {
    throw new Error(setting + ' must list exact DNS hostnames without a scheme, port or wildcard.')
  }
  return new Set(hosts)
}

export function isPublicAssetAddress(address: string) {
  return isIPv4(address) && !excluded.check(address)
}

export const publicLookup: LookupFunction = (host, options, done) => {
  lookup(host, { all: true, family: 4 }, (error, records) => {
    if (error) return done(error, '', 4)
    if (!records.length || records.some(record => !isPublicAssetAddress(record.address))) {
      return done(new Error('Host resolved outside public IPv4 space'), '', 4)
    }
    // Supply the checked address to this connection. TLS and Host still use the original hostname.
    if (options.all) return done(null, records)
    done(null, records[0]!.address, 4)
  })
}

function unavailable(message: string) {
  return new RequestError(422, 'ASSET_SOURCE_UNAVAILABLE', message)
}

function downloader(proxy: string | undefined, types: readonly string[]): DownloadAsset {
  const connection = proxy ? { agent: new Agent({ proxyEnv: { HTTPS_PROXY: proxy } }) }
    : { agent: false as const, family: 4, lookup: publicLookup }
  return (url, signal) => new Promise((resolve, reject) => {
    const request = get(url, { ...connection, signal, maxHeaderSize: 8192,
      headers: { accept: types.join(', '), 'accept-encoding': 'identity' } }, async response => {
        try {
          const type = response.headers['content-type']?.split(';')[0]?.trim().toLowerCase() ?? ''
          const encoding = response.headers['content-encoding']
          const length = response.headers['content-length']
          if (response.statusCode !== 200 || !types.includes(type) || (encoding && encoding !== 'identity')) {
            throw unavailable(types === imageTypes ? 'The approved URL must return a PNG or SVG directly, with no redirects or HTTP compression.'
              : 'The approved URL must return a supported image directly, with no redirects or HTTP compression.')
          }
          if (length !== undefined && Number(length) > mediaUploadLimit) throw unavailable('Keep the image under 5 MiB.')
          const chunks: Buffer[] = []
          let size = 0
          for await (const chunk of response as AsyncIterable<Buffer>) {
            size += chunk.length
            if (size > mediaUploadLimit) throw unavailable('Keep the image under 5 MiB.')
            chunks.push(chunk)
          }
          if (!size || (length !== undefined && Number(length) !== size)) throw unavailable('The image download is incomplete.')
          resolve({ bytes: Buffer.concat(chunks, size), type })
        } catch (error) {
          response.destroy()
          reject(error instanceof RequestError ? error : unavailable('The image could not be downloaded.'))
        }
    })
    request.on('error', () => reject(unavailable('The approved image host could not be reached securely.')))
  })
}

export function createAssetImporter(hosts: Set<string>, proxy?: string, supplied?: DownloadAsset, types: readonly string[] = imageTypes) {
  const download = supplied ?? downloader(proxy, types)
  let active = 0
  return {
    enabled: hosts.size > 0,
    async import(value: unknown) {
      if (!hosts.size) throw new RequestError(503, 'ASSET_URL_DISABLED', 'URL import needs an operator-approved image host.')
      let url: URL
      try {
        if (typeof value !== 'string' || value.length > 2048) throw new Error('Invalid URL')
        url = new URL(value)
      } catch {
        throw new RequestError(422, 'ASSET_URL_DENIED', 'Enter an HTTPS image URL on an approved host.')
      }
      if (url.protocol !== 'https:' || url.port || url.username || url.password || url.hash || !hosts.has(url.hostname)) {
        throw new RequestError(422, 'ASSET_URL_DENIED', 'Enter an HTTPS image URL on an approved host.')
      }
      if (active === 4) throw new RequestError(503, 'ASSET_IMPORT_BUSY', 'Image imports are busy. Try again shortly.')
      active++
      try {
        return await download(url, AbortSignal.timeout(8000))
      } finally {
        active--
      }
    },
  }
}
