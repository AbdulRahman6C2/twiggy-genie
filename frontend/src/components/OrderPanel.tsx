import type { Order, OrderStatus } from '../lib/types'

const steps: OrderStatus[] = ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED']
const statusLabels: Record<OrderStatus, string> = {
  PLACED: 'Order placed',
  ACCEPTED: 'Restaurant accepted',
  PREPARING: 'Being prepared',
  OUT_FOR_DELIVERY: 'On the way',
  DELIVERED: 'Delivered',
  CANCELLED: 'Cancelled',
}

interface Props {
  order: Order | null
  busy: boolean
  onTrack: () => void
  onCancel: () => void
}

export default function OrderPanel({ order, busy, onTrack, onCancel }: Props) {
  if (!order) {
    return (
      <section className="side-card order-card order-empty">
        <div className="order-icon">↗</div>
        <div>
          <p className="eyebrow">ORDER TRACKING</p>
          <h2>Your next meal, in motion</h2>
          <p>After you confirm, the order timeline will appear here and update automatically.</p>
        </div>
      </section>
    )
  }

  const currentIndex = steps.indexOf(order.status)
  const canCancel = ['PLACED', 'ACCEPTED', 'PREPARING'].includes(order.status)
  const isLive = !['DELIVERED', 'CANCELLED'].includes(order.status)

  return (
    <section className="side-card order-card">
      <header className="side-card-header">
        <div>
          <p className="eyebrow">ORDER #{order.order_id}</p>
          <h2>{statusLabels[order.status]}</h2>
        </div>
        <span className={`live-pill ${isLive ? '' : 'done'}`}>{isLive && <span />}{isLive ? 'LIVE' : 'DONE'}</span>
      </header>
      <div className="order-timeline">
        {steps.map((step, index) => (
          <div className={`timeline-step ${index <= currentIndex ? 'complete' : ''} ${index === currentIndex ? 'current' : ''}`} key={step}>
            <span className="timeline-dot">{index < currentIndex ? '✓' : ''}</span>
            <span>{statusLabels[step]}</span>
          </div>
        ))}
        {order.status === 'CANCELLED' && (
          <div className="timeline-step cancelled complete">
            <span className="timeline-dot">×</span>
            <span>Cancelled</span>
          </div>
        )}
      </div>
      <div className="order-footer">
        <span>₹{order.total.toLocaleString('en-IN')} · est. {order.eta_minutes} min</span>
        <div>
          <button className="text-button" disabled={busy} onClick={onTrack} type="button">Refresh status</button>
          {canCancel && <button className="text-button cancel-order" disabled={busy} onClick={onCancel} type="button">Cancel</button>}
        </div>
      </div>
      <p className="tracking-hint">Status refreshes automatically every few seconds.</p>
    </section>
  )
}
