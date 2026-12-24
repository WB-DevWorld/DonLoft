import * as client from 'openid-client'
import type { OidcConfig } from './config.ts'

/** The issuer's published settings, read once and kept. A failed read is tried again next time. */
export function discoverer() {
  let discovered: Promise<client.Configuration> | null = null
  return (cfg: OidcConfig) =>
    (discovered ??= client
      .discovery(
        new URL(cfg.issuer),
        cfg.clientId,
        cfg.clientSecret || undefined,
        cfg.clientSecret ? undefined : client.None(),
        {
          ...(cfg.allowHttp ? { execute: [client.allowInsecureRequests] } : {}),
        },
      )
      .catch((e) => {
        discovered = null
        throw e
      }))
}
