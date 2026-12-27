import type { Cart, OrderPreview } from '../lib/types'

interface Props {
  cart: Cart | null
  preview: OrderPreview | null
  highValueArmed: boolean
  busy: boolean
  onQuantity: (dishId: string, delta: number) => void
  onConfirm: () => void
  onDecline: () => void
  onPreview: () => void
}

export default function CartPanel({
  cart,
  preview,
  highValueArmed,
  busy,
  onQuantity,
  onConfirm,
  onDecline,
  onPreview,
}: Props) {
  const items = cart?.items ?? []

  return (
    <section className="side-card cart-card">
      <header className="side-card-header">
        <div>
          <p className="eyebrow">YOUR SELECTION</p>
          <h2>Live cart <span className="item-count">{items.reduce((sum, item) => sum + item.quantity, 0)}</span></h2>
        </div>
        <span className="cart-bag" aria-hidden="true">▱</span>
      </header>

      {items.length === 0 ? (
        <div className="empty-cart">
          <div className="empty-cart-icon">⌑</div>
          <strong>Your cart is waiting</strong>
          <p>Ask Genie for something delicious and your picks will show up here.</p>
        </div>
      ) : (
        <>
          <div className="cart-items">
            {items.map((item) => (
              <article className="cart-line" key={item.dish_id}>
                <span className="dish-mark" aria-hidden="true">✦</span>
                <div className="cart-line-main">
                  <strong>{item.name}</strong>
                  <span>₹{item.price.toLocaleString('en-IN')} each</span>
                </div>
                <div className="quantity-control" aria-label={`Quantity of ${item.name}`}>
                  <button type="button" disabled={busy} onClick={() => onQuantity(item.dish_id, -1)} aria-label="Remove one">−</button>
                  <span>{item.quantity}</span>
                  <button type="button" disabled={busy} onClick={() => onQuantity(item.dish_id, 1)} aria-label="Add one">+</button>
                </div>
                <strong className="line-price">₹{item.line_total.toLocaleString('en-IN')}</strong>
              </article>
            ))}
          </div>

          <div className="cart-total">
            <div><span>Item total</span><strong>₹{cart?.total.toLocaleString('en-IN')}</strong></div>
            <div><span>Delivery</span><span className="included">Included</span></div>
            <div className="grand-total"><span>To pay</span><strong>₹{cart?.total.toLocaleString('en-IN')}</strong></div>
            {cart?.over_budget && <p className="budget-warning">This cart is above your default budget.</p>}
          </div>

          <section className="preview-box" aria-label="Order preview">
            <div className="preview-heading">
              <span className="preview-check">✓</span>
              <div>
                <strong>Order preview</strong>
                <small>{preview ? 'Checked against your profile' : 'Refresh before confirming your order'}</small>
              </div>
            </div>
            {preview ? (
              <>
                <div className="preview-facts">
                  <span><small>Arrival</small><strong>~{preview.eta_minutes} min</strong></span>
                  <span><small>Deliver to</small><strong>{preview.address}</strong></span>
                </div>
                <details className="confirmation-id">
                  <summary>Preview confirmation details</summary>
                  <code>{preview.confirmation_id}</code>
                  <small>Valid for {preview.expires_in_seconds} seconds after creation. Refresh if it expires or your cart changes.</small>
                </details>
                {preview.requires_high_value_confirmation && (
                  <p className="high-value-warning">
                    This order is over ₹2,000. You’ll be asked to confirm it once more.
                  </p>
                )}
                <div className="confirm-actions">
                  <button className="button button-outline button-wide" disabled={busy} onClick={onPreview} type="button">
                    Refresh preview
                  </button>
                  <button className="button button-primary button-wide" disabled={busy} onClick={onConfirm} type="button">
                    {preview.requires_high_value_confirmation && highValueArmed
                      ? 'Yes, place order over ₹2,000'
                      : preview.requires_high_value_confirmation
                        ? 'Review high-value order'
                        : 'Yes, place order'}
                    <span aria-hidden="true">→</span>
                  </button>
                  {highValueArmed && preview.requires_high_value_confirmation && (
                    <p className="field-hint">Please confirm again; the order total is ₹{preview.total.toLocaleString('en-IN')}.</p>
                  )}
                  <button className="text-button decline-button" disabled={busy} onClick={onDecline} type="button">
                    No, keep editing
                  </button>
                </div>
              </>
            ) : (
              <button className="button button-outline button-wide" disabled={busy} onClick={onPreview} type="button">
                Refresh preview
              </button>
            )}
          </section>
        </>
      )}
    </section>
  )
}
