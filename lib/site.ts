/** The API address baked in at build time; empty means this build keeps everything in the browser. */
export const configuredApi = (process.env.NEXT_PUBLIC_API_URL ?? '').replace(/\/+$/, '')
/** Whether this build works with a DonLoft server. */
export const connected = Boolean(configuredApi)
