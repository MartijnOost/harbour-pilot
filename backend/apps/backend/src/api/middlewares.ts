import { configureStoreSearch, defineMiddlewares } from '@medusajs/framework/http'
import {
  enforceCampaignLimits,
  enforcePromotionLimits,
  enforceTeamRights,
} from '../lib/harbour-rules'

export default defineMiddlewares({
  routes: [
    // The product index declares filterable `status` and `sales_channel_ids`, so
    // the route narrows it to published products in the key's sales channels.
    {
      method: ['POST'],
      matcher: '/store/search',
      middlewares: [
        configureStoreSearch({
          allowed_indexes: {
            product: true,
          },
        }),
      ],
    },
    // Harbour: team rights on the whole Admin API, then limits on what may be created.
    {
      matcher: '/admin/*',
      middlewares: [enforceTeamRights],
    },
    {
      method: ['POST'],
      matcher: '/admin/campaigns',
      middlewares: [enforceCampaignLimits],
    },
    {
      method: ['POST'],
      matcher: '/admin/promotions',
      middlewares: [enforcePromotionLimits],
    },
  ],
})
