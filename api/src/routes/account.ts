import type { FastifyPluginAsync, FastifyRequest } from 'fastify'
import { describeAccount, keepAccount, startClosing } from '../account.ts'
import { actorOf, type Deps } from '../app.ts'

/** Closing one's own DonLoft account (docs/closing-an-account.md). For people only. */
export const accountRoutes =
  ({ db, config }: Deps): FastifyPluginAsync =>
  async (app) => {
    const by = (req: FastifyRequest) => ({ actorId: actorOf(req).principalId, requestId: req.id })
    const days = config.accountClosingDays

    app.get('/account', async (req) => describeAccount(db, actorOf(req).principalId, days))

    app.put('/account/closing', async (req) => {
      const { principalId: id, verifiedEmail: email } = actorOf(req)
      return db.tx(async (q) => {
        await startClosing(q, config, id, { ...by(req), ...(email ? { email } : {}) })
        return describeAccount(q, id, days)
      })
    })

    app.delete('/account/closing', async (req) => {
      const id = actorOf(req).principalId
      return db.tx(async (q) => {
        await keepAccount(q, id, by(req))
        return describeAccount(q, id, days)
      })
    })
  }
