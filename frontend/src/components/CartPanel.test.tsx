import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import CartPanel from './CartPanel'

it('keeps a refresh action available while a preview is displayed', () => {
  const item = { dish_id: 'D0001', name: 'Masala Dosa', price: 300, quantity: 1, line_total: 300 }
  const markup = renderToStaticMarkup(
    <CartPanel
      cart={{ restaurant_id: 'R001', items: [item], total: 300, over_budget: false }}
      preview={{
        restaurant_id: 'R001',
        items: [item],
        total: 300,
        over_budget: false,
        confirmation_id: 'a'.repeat(32),
        expires_in_seconds: 300,
        requires_high_value_confirmation: false,
        eta_minutes: 20,
        address: 'MG Road, Bengaluru',
      }}
      highValueArmed={false}
      busy={false}
      onQuantity={() => undefined}
      onConfirm={() => undefined}
      onDecline={() => undefined}
      onPreview={() => undefined}
    />,
  )

  expect(markup).toContain('Refresh preview')
  expect(markup).toContain('Yes, place order')
})
