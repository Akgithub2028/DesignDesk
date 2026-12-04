import nodemailer from 'nodemailer'
import type { Config } from './config.js'

export type SendVerificationMail = (recipient: string, link: URL) => Promise<void>
type MailPurpose = 'verify' | 'reset' | 'change' | 'digest'

export function createMailer(config: Config['mail']) {
  if (!config) return undefined
  const { url, from, cleartext } = config
  const secure = url.protocol === 'smtps:'
  const transport = nodemailer.createTransport({
    host: cleartext ? '127.0.0.1' : url.hostname,
    port: Number(url.port || (secure ? 465 : 587)),
    secure,
    ignoreTLS: cleartext,
    requireTLS: !secure && !cleartext,
    auth: url.username ? {
      user: decodeURIComponent(url.username),
      pass: decodeURIComponent(url.password),
    } : undefined,
    connectionTimeout: 4000,
    greetingTimeout: 4000,
    socketTimeout: 5000,
    disableFileAccess: true,
    disableUrlAccess: true,
  })

  return async (recipient: string, link: URL, purpose: MailPurpose = 'verify', total = 0) => {
    const message = {
      verify: { subject: 'Verify your DesignDesk email', instruction: 'Open this link and enter the password you chose at signup:' },
      reset: { subject: 'Reset your DesignDesk password', instruction: 'Open this link to choose a new password:' },
      digest: { subject: 'DesignDesk comment activity', instruction: `You missed ${total} comment updates. Open DesignDesk to review the canvas:` },
      change: { subject: 'Confirm your new DesignDesk email', instruction: 'Open this link to confirm your new email address:' },
    }[purpose]
    // Keep the proof out of message subjects, transport logs and application errors.
    await transport.sendMail({
      from: { name: 'DesignDesk', address: from },
      to: { name: '', address: recipient },
      subject: message.subject,
      text: `${message.instruction}\n\n${link.href}\n\n${purpose === 'digest'
        ? 'Manage comment digests in your DesignDesk account.'
        : 'The link expires in 30 minutes. If you did not request this email, you can ignore it.'}`,
    })
  }
}
