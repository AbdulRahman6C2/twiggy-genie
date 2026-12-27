import { useCallback, useEffect, useState } from 'react'
import AuthPanel from './components/AuthPanel'
import CartPanel from './components/CartPanel'
import ChatPanel from './components/ChatPanel'
import OrderPanel from './components/OrderPanel'
import ProfilePanel from './components/ProfilePanel'
import ToolTracePanel from './components/ToolTracePanel'
import { hasDietOrAllergenConflict, isNo, isPreviewRequest, isQuantityEdit, isYes, looksAmbiguous, matchBrowseSelection, matchesDishQuery, matchesOrderConstraints, normalizeHinglish, parseOrder, targetQuantity } from './lib/agent'
import { apiRequest, callMcp, configuredApiUrl } from './lib/api'
import type {
  Cart,
  ChatMessage,
  Dish,
  McpToolName,
  Order,
  OrderPreview,
  Profile,
  Restaurant,
  ToolTrace,
} from './lib/types'
import './App.css'

const TOKEN_KEY = 'twiggy:access-token'
const API_KEY = 'twiggy:api-url'
const terminalStatuses = new Set(['DELIVERED', 'CANCELLED'])

function makeId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`
}

function readSaved(key: string): string {
  try {
    return localStorage.getItem(key) ?? ''
  } catch {
    return ''
  }
}

function apiUrlFromStorage(): string {
  return (readSaved(API_KEY) || configuredApiUrl()).replace(/\/+$/, '')
}

function formatToolSummary(value: unknown): string {
  if (typeof value !== 'object' || value === null) return 'Completed'
  if ('confirmation_id' in value) return 'Fresh order preview created'
  if ('restaurants' in value) return `${(value.restaurants as unknown[]).length} restaurant matches`
  if ('items' in value && 'total' in value) {
    return `${(value.items as unknown[]).length} cart lines · ₹${Number(value.total).toLocaleString('en-IN')}`
  }
  if ('order_id' in value && 'status' in value) return `Order #${value.order_id} · ${value.status}`
  if ('dishes' in value) return `${(value.dishes as unknown[]).length} safe menu items`
  return 'Completed'
}

function message(text: string, role: ChatMessage['role']): ChatMessage {
  return { id: makeId(), role, content: text }
}

function App() {
  const [apiUrl, setApiUrl] = useState(apiUrlFromStorage)
  const [token, setToken] = useState(() => readSaved(TOKEN_KEY))
  const [profile, setProfile] = useState<Profile | null>(null)
  const [cart, setCart] = useState<Cart | null>(null)
  const [preview, setPreview] = useState<OrderPreview | null>(null)
  const [highValueArmed, setHighValueArmed] = useState(false)
  const [activeOrder, setActiveOrder] = useState<Order | null>(null)
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [traces, setTraces] = useState<ToolTrace[]>([])
  const [busy, setBusy] = useState(false)
  const [loadedSession, setLoadedSession] = useState('')
  const [savingProfile, setSavingProfile] = useState(false)
  const [appError, setAppError] = useState('')
  const [pendingQuestion, setPendingQuestion] = useState<{ original: string } | null>(null)
  const [browseCandidates, setBrowseCandidates] = useState<Array<{ restaurant: Restaurant; dish: Dish }>>([])
  const sessionKey = apiUrl && token ? `${apiUrl}:${token}` : ''
  const loadingSession = Boolean(sessionKey && loadedSession !== sessionKey)

  const runTool = useCallback(async <T,>(
    name: McpToolName,
    args: Record<string, unknown> = {},
    accessToken = token,
  ): Promise<T> => {
      const id = makeId()
      setTraces((current) => [{ id, name, args, status: 'running' as const }, ...current].slice(0, 12))
      try {
        const result = await callMcp<T>(apiUrl, accessToken, name, args)
        setTraces((current) => current.map((trace) => trace.id === id
          ? { ...trace, status: 'success', summary: formatToolSummary(result) }
          : trace))
        return result
      } catch (reason) {
        const errorText = reason instanceof Error ? reason.message : 'Tool request failed'
        setTraces((current) => current.map((trace) => trace.id === id
          ? { ...trace, status: 'error', summary: errorText }
          : trace))
        throw reason
      }
    }, [apiUrl, token])

  const refreshPreview = useCallback(async (accessToken = token): Promise<OrderPreview> => {
    const updatedPreview = await runTool<OrderPreview>('preview_order', {}, accessToken)
    setPreview(updatedPreview)
    setHighValueArmed(false)
    return updatedPreview
  }, [runTool, token])

  const refreshCart = useCallback(async (accessToken = token): Promise<Cart> => {
    const updatedCart = await runTool<Cart>('view_cart', {}, accessToken)
    setCart(updatedCart)
    setHighValueArmed(false)
    if (updatedCart.items.length === 0) {
      setPreview(null)
      return updatedCart
    }
    await refreshPreview(accessToken)
    return updatedCart
  }, [refreshPreview, runTool, token])

  useEffect(() => {
    if (!apiUrl || !token) return
    let current = true
    void (async () => {
      try {
        const [loadedProfile, orderResponse] = await Promise.all([
          apiRequest<Profile>(apiUrl, '/api/me', token),
          apiRequest<{ orders: Order[] }>(apiUrl, '/api/orders', token),
        ])
        if (!current) return
        setProfile(loadedProfile)
        setActiveOrder(orderResponse.orders[0] ?? null)
        await refreshCart(token)
      } catch (reason) {
        if (current) setAppError(reason instanceof Error ? reason.message : 'Could not restore your session.')
      } finally {
        if (current) setLoadedSession(`${apiUrl}:${token}`)
      }
    })()
    return () => { current = false }
  }, [apiUrl, token, refreshCart])

  const activeOrderId = activeOrder?.order_id
  const activeOrderStatus = activeOrder?.status
  useEffect(() => {
    if (!token || !apiUrl || !activeOrderId || !activeOrderStatus || terminalStatuses.has(activeOrderStatus)) return
    const timer = window.setInterval(() => {
      void callMcp<Order>(apiUrl, token, 'track_order', { order_id: activeOrderId })
        .then((updated) => {
          setActiveOrder(updated)
        })
        .catch((reason: unknown) => {
          setAppError(reason instanceof Error ? reason.message : 'Order status could not be refreshed.')
        })
    }, 5000)
    return () => window.clearInterval(timer)
  }, [activeOrderId, activeOrderStatus, apiUrl, token])

  async function streamReply(text: string): Promise<void> {
    const id = makeId()
    setMessages((current) => [...current, { id, role: 'assistant', content: '' }])
    const chunks = text.match(/\S+\s*/g) ?? [text]
    for (const chunk of chunks) {
      await new Promise((resolve) => window.setTimeout(resolve, 18))
      setMessages((current) => current.map((item) =>
        item.id === id ? { ...item, content: item.content + chunk } : item))
    }
  }

  function saveApiUrl(value: string) {
    const normalized = value.trim().replace(/\/+$/, '')
    try {
      if (normalized) localStorage.setItem(API_KEY, normalized)
      else localStorage.removeItem(API_KEY)
      localStorage.removeItem(TOKEN_KEY)
    } catch {
      setAppError('This browser blocked local storage. Your session will not persist after refresh.')
    }
    clearSessionState()
    setApiUrl(normalized)
    setAppError('')
  }

  function acceptToken(value: string) {
    try {
      localStorage.setItem(TOKEN_KEY, value)
    } catch {
      setAppError('This browser blocked local storage. Keep this tab open for your session.')
    }
    setToken(value)
    setAppError('')
  }

  function clearSessionState() {
    setToken('')
    setProfile(null)
    setCart(null)
    setPreview(null)
    setHighValueArmed(false)
    setActiveOrder(null)
    setMessages([])
    setTraces([])
    setPendingQuestion(null)
    setBrowseCandidates([])
    setLoadedSession('')
  }

  function logout() {
    try {
      localStorage.removeItem(TOKEN_KEY)
    } catch {
      setAppError('Could not clear the saved session from this browser.')
    }
    clearSessionState()
  }

  async function saveProfile(updatedProfile: Profile): Promise<void> {
    setSavingProfile(true)
    try {
      const saved = await apiRequest<Profile>(
        apiUrl,
        '/api/me',
        token,
        { method: 'PUT', body: JSON.stringify(updatedProfile) },
      )
      setProfile(saved)
      setBrowseCandidates([])
      await refreshCart()
    } finally {
      setSavingProfile(false)
    }
  }

  async function addQuantity(dishId: string, quantity: number): Promise<void> {
    await runTool<Cart>('add_to_cart', { dish_id: dishId, quantity })
    await refreshCart()
  }

  async function placeOrder(confirmHighValue: boolean): Promise<void> {
    if (!preview) return
    try {
      await apiRequest(
        apiUrl,
        `/api/confirmations/${encodeURIComponent(preview.confirmation_id)}/approve`,
        token,
        { method: 'POST' },
      )
      const order = await runTool<Order>('place_order', {
        confirmation_id: preview.confirmation_id,
        ...(confirmHighValue ? { confirm_high_value: true } : {}),
      })
      setActiveOrder(order)
      setPreview(null)
      setHighValueArmed(false)
      await refreshCart()
      await streamReply(`Your order is placed! Order #${order.order_id} is ${order.status.toLowerCase().replaceAll('_', ' ')}. I’ll keep the status updated here.`)
    } catch (reason) {
      if (reason instanceof Error && /CONFIRMATION_EXPIRED|CART_CHANGED/i.test(reason.message)) {
        setPreview(null)
        setHighValueArmed(false)
      }
      throw reason
    }
  }

  async function confirmOrder(): Promise<void> {
    if (!preview) return
    if (preview.requires_high_value_confirmation && !highValueArmed) {
      setHighValueArmed(true)
      await streamReply(`This order totals ₹${preview.total.toLocaleString('en-IN')}, above ₹2,000. Please confirm once more in the cart before I place it.`)
      return
    }
    await placeOrder(preview.requires_high_value_confirmation)
  }

  async function handleQuantityEdit(text: string): Promise<boolean> {
    if (!isQuantityEdit(text) || !cart?.items.length || !profile) return false
    const target = targetQuantity(text)
    if (!target) return false
    const parsed = parseOrder(text, profile)
    const matching = cart.items.filter((item) =>
      parsed.query.split(/\s+/).filter(Boolean).every((word) => item.name.toLowerCase().includes(word)))
    const item = matching.length === 1 ? matching[0] : cart.items.length === 1 ? cart.items[0] : null
    if (!item) {
      setPendingQuestion({ original: text })
      await streamReply('Which item in your cart should I change?')
      return true
    }
    const delta = target - item.quantity
    if (delta === 0) {
      await streamReply(`${item.name} is already in your cart with quantity ${target}. Your preview is still ready.`)
      return true
    }
    await addQuantity(item.dish_id, delta)
    await streamReply(`Updated ${item.name} to ${target}. I refreshed the cart preview; please review it before confirming.`)
    return true
  }

  async function handleSwap(text: string): Promise<boolean> {
    if (!/\b(?:swap|replace|instead|less spicy)\b/i.test(text) || !cart?.items.length || !profile) return false
    if (!cart.restaurant_id) return false
    if (cart.items.length > 1) {
      setPendingQuestion({ original: text })
      await streamReply('Which cart item should I swap?')
      return true
    }
    const current = cart.items[0]
    const parsed = parseOrder(text, profile)
    const menu = await runTool<{ restaurant: Restaurant; dishes: Dish[] }>(
      'get_menu',
      { restaurant_id: cart.restaurant_id },
    )
    const oldDish = menu.dishes.find((dish) => dish.id === current.dish_id)
    const replacement = menu.dishes
      .filter((dish) => dish.id !== current.dish_id)
      .filter((dish) => matchesOrderConstraints(
        dish.allergens, dish.veg_type, dish.spice_level, parsed, dish.jain_friendly,
      ))
      .filter((dish) => !oldDish || dish.spice_level < oldDish.spice_level)
      .sort((left, right) => left.spice_level - right.spice_level || right.rating - left.rating)[0]
    if (!replacement) {
      await streamReply(`I couldn't find a less-spicy safe alternative at ${menu.restaurant.name}. I left your cart unchanged.`)
      return true
    }
    await addQuantity(current.dish_id, -current.quantity)
    await addQuantity(replacement.id, current.quantity)
    await streamReply(`Swapped ${current.name} for ${replacement.name}. The updated preview is ready for you to review.`)
    return true
  }

  async function searchAndAdd(request: string, browseOnly: boolean): Promise<void> {
    if (!profile) return
    setBrowseCandidates([])
    const parsed = parseOrder(request, profile)
    const budget = parsed.maxPrice
    const itemPriceLimit = budget === null ? undefined : Math.floor(budget / parsed.quantity)
    const args: Record<string, unknown> = {
      query: parsed.query,
      veg_only: parsed.vegOnly,
      limit: 20,
    }
    if (itemPriceLimit !== undefined) args.max_price = itemPriceLimit
    if (parsed.maxMinutes !== null) args.max_minutes = parsed.maxMinutes
    if (parsed.minSpice !== null) args.min_spice = parsed.minSpice
    if (parsed.maxSpice !== null) args.max_spice = parsed.maxSpice

    const result = await runTool<{ restaurants: Restaurant[] }>('search_restaurants', args)
    const flattenDishes = (restaurants: Restaurant[]) => restaurants.flatMap((restaurant) =>
      (restaurant.dishes ?? []).map((dish) => ({ restaurant, dish })))
    const candidates = flattenDishes(result.restaurants)
      .filter(({ dish }) => matchesOrderConstraints(
        dish.allergens, dish.veg_type, dish.spice_level, parsed, dish.jain_friendly,
      ))
      .filter(({ restaurant, dish }) => matchesDishQuery(dish.name, restaurant.cuisine, parsed.query))
      .filter(({ dish }) => budget === null || dish.price * parsed.quantity <= budget)
      .sort((left, right) => right.dish.rating - left.dish.rating
        || (left.dish.eta_minutes ?? 999) - (right.dish.eta_minutes ?? 999))

    if (!candidates.length) {
      setPendingQuestion({ original: request })
      const queryMatches = flattenDishes(result.restaurants)
        .filter(({ dish, restaurant }) => matchesDishQuery(dish.name, restaurant.cuisine, parsed.query))
      const fallbackResult = parsed.query
        ? await runTool<{ restaurants: Restaurant[] }>('search_restaurants', { ...args, query: '' })
        : result
      const fallbackDishes = flattenDishes(fallbackResult.restaurants)
      const fallbackSafeOptions = fallbackDishes.filter(({ dish }) =>
        matchesOrderConstraints(dish.allergens, dish.veg_type, dish.spice_level, parsed, dish.jain_friendly)
        && (budget === null || dish.price * parsed.quantity <= budget))
      const hasExplicitConflict = queryMatches.some(({ dish }) =>
        hasDietOrAllergenConflict(dish.allergens, dish.veg_type, parsed, dish.jain_friendly))
        || fallbackDishes.some(({ dish }) =>
          hasDietOrAllergenConflict(dish.allergens, dish.veg_type, parsed, dish.jain_friendly))

      if (hasExplicitConflict) {
        await streamReply('The available matches conflict with your diet or allergen restrictions, so I did not add anything. You can change the dish or constraints and try again.')
      } else if (parsed.query && fallbackSafeOptions.length) {
        await streamReply(`I couldn't find a safe match for “${parsed.query}”. Other dishes fit your current filters; try a broader dish name or ask me to show options.`)
      } else {
        await streamReply('I couldn’t find an option that satisfies all of those constraints. I won’t relax your diet or allergen restrictions. Would you like to adjust the budget or delivery time?')
      }
      return
    }
    if (browseOnly) {
      const visibleCandidates = candidates.slice(0, 3)
      setBrowseCandidates(visibleCandidates)
      const options = visibleCandidates.map(({ restaurant, dish }) =>
        `${dish.name} at ${restaurant.name} — ₹${dish.price}, ~${dish.eta_minutes} min`)
      await streamReply(`Here are safe matches:\n${options.join('\n')}\n\nTell me which one you’d like in your cart.`)
      return
    }

    const { restaurant, dish } = candidates[0]
    await runTool<Cart>('add_to_cart', { dish_id: dish.id, quantity: parsed.quantity })
    await refreshCart()
    await streamReply(`I found ${dish.name} at ${restaurant.name} (₹${dish.price} each, spice ${dish.spice_level}/5, about ${dish.eta_minutes} minutes). It’s in your cart. Your order preview is ready—review it and say “yes” or use the confirm button when you want me to place it.`)
  }

  async function addBrowseSelection(request: string): Promise<boolean> {
    if (!profile || !browseCandidates.length) return false
    const matches = matchBrowseSelection(request, browseCandidates.map(({ dish }) => dish.name))
    if (!matches.length) return false
    if (matches.length > 1) {
      await streamReply('I found more than one matching dish. Please say the first, second, or third option.')
      return true
    }

    const selected = browseCandidates[matches[0]]
    const parsed = parseOrder(request, profile)
    if (!matchesOrderConstraints(
      selected.dish.allergens,
      selected.dish.veg_type,
      selected.dish.spice_level,
      parsed,
      selected.dish.jain_friendly,
    ) || (parsed.maxPrice !== null && selected.dish.price * parsed.quantity > parsed.maxPrice)
      || (parsed.maxMinutes !== null && (selected.dish.eta_minutes ?? Infinity) > parsed.maxMinutes)) {
      setBrowseCandidates([])
      await streamReply('That option does not meet your current diet, allergen, budget, or delivery constraints. Tell me what you would like to change.')
      return true
    }

    await runTool<Cart>('add_to_cart', { dish_id: selected.dish.id, quantity: parsed.quantity })
    setBrowseCandidates([])
    await refreshCart()
    await streamReply(`Added ${selected.dish.name} from ${selected.restaurant.name} to your cart. Your order preview is ready—review it before confirming.`)
    return true
  }

  async function handleSend(rawText: string): Promise<void> {
    const raw = rawText.trim()
    if (!raw || busy || !profile) return
    const normalized = normalizeHinglish(raw)
    setMessages((current) => [...current, message(raw, 'user')])
    setAppError('')
    setBusy(true)
    try {
      if (isYes(normalized)) {
        if (preview) {
          await confirmOrder()
          return
        }
        if (normalized === 'confirm order') {
          await streamReply('There is no current order preview to confirm. Add an item or refresh your cart preview first.')
          return
        }
      }
      if (isNo(normalized) && preview) {
        setHighValueArmed(false)
        await streamReply('No order placed. Your cart is unchanged; you can edit it or ask me to refresh the preview.')
        return
      }
      if (/\b(?:cancel|stop)\b.*\border\b/i.test(normalized)) {
        if (preview && !activeOrder) {
          setHighValueArmed(false)
          await streamReply('No order placed. Your cart is unchanged; you can keep editing or refresh the preview.')
          return
        }
        if (!activeOrder) {
          await streamReply('There is no active order to cancel.')
          return
        }
        const cancelled = await runTool<Order>('cancel_order', { order_id: activeOrder.order_id })
        setActiveOrder(cancelled)
        await streamReply(`Order #${cancelled.order_id} is ${cancelled.status.toLowerCase()}.`)
        return
      }
      if (/\b(?:track|status|where is|where's)\b/i.test(normalized)) {
        if (!activeOrder) {
          await streamReply('There is no active order to track yet.')
          return
        }
        const latest = await runTool<Order>('track_order', { order_id: activeOrder.order_id })
        setActiveOrder(latest)
        await streamReply(`Order #${latest.order_id} is currently ${latest.status.toLowerCase().replaceAll('_', ' ')}.`)
        return
      }
      if (/\bview cart\b/i.test(normalized)) {
        const updatedCart = await runTool<Cart>('view_cart')
        setCart(updatedCart)
        const items = updatedCart.items.map((item) => `${item.quantity} × ${item.name}`).join(', ')
        await streamReply(items
          ? `Your cart has ${items}. Total: ₹${updatedCart.total.toLocaleString('en-IN')}.`
          : 'Your cart is empty. Add a dish and I’ll show it here.')
        return
      }
      if (isPreviewRequest(normalized)) {
        if (!cart?.items.length) {
          await streamReply('Your cart is empty, so there is no order preview yet. Add an item first and I’ll prepare one.')
          return
        }
        const refreshed = await refreshPreview()
        await streamReply(`Your order preview is refreshed in the cart: ₹${refreshed.total.toLocaleString('en-IN')} total, about ${refreshed.eta_minutes} minutes to ${refreshed.address}. Review it before confirming.`)
        return
      }

      if (/\bremove\b/i.test(normalized)) {
        if (!cart?.items.length) {
          await streamReply('Your cart is empty; there is nothing to remove.')
          return
        }
        const parsedRemoval = parseOrder(normalized, profile)
        const terms = parsedRemoval.query.split(/\s+/).filter(Boolean)
        const matches = cart.items.filter((item) =>
          terms.every((term) => item.name.toLowerCase().includes(term)))
        const item = matches.length === 1 ? matches[0] : !terms.length && cart.items.length === 1
          ? cart.items[0] : null
        if (!item) {
          await streamReply('Which cart item should I remove? Please name the dish.')
          return
        }
        const quantity = Math.min(parsedRemoval.quantity, item.quantity)
        await addQuantity(item.dish_id, -quantity)
        await streamReply(`Removed ${quantity} ${item.name} from your cart.`)
        return
      }

      const answeredQuestion = pendingQuestion !== null
      const request = pendingQuestion ? `${pendingQuestion.original} ${normalized}` : normalized
      setPendingQuestion(null)

      if (!answeredQuestion) {
        const ambiguity = looksAmbiguous(request, cart, profile)
        if (ambiguity) {
          setPendingQuestion({ original: request })
          await streamReply(ambiguity)
          return
        }
      }

      if (await handleQuantityEdit(request)) return
      if (await handleSwap(request)) return

      const browseOnly = /\b(?:show|search|browse|menu|options|recommend)\b/i.test(request)
        && !/\b(?:order|add|place|buy)\b/i.test(request)
      if (!browseOnly && await addBrowseSelection(raw)) return
      await searchAndAdd(request, browseOnly)
    } catch (reason) {
      const errorText = reason instanceof Error ? reason.message : 'Something went wrong.'
      setAppError(errorText)
      await streamReply(`I couldn’t complete that safely: ${errorText}`)
    } finally {
      setBusy(false)
    }
  }

  async function handleConfirmButton(): Promise<void> {
    setBusy(true)
    setAppError('')
    try {
      await confirmOrder()
    } catch (reason) {
      const errorText = reason instanceof Error ? reason.message : 'Order confirmation failed.'
      setAppError(errorText)
      await streamReply(`I couldn’t place the order: ${errorText}`)
    } finally {
      setBusy(false)
    }
  }

  async function handleDecline(): Promise<void> {
    setHighValueArmed(false)
    await streamReply('Got it—nothing was ordered. You can keep editing your cart.')
  }

  async function handleManualPreview(): Promise<void> {
    setBusy(true)
    setAppError('')
    try {
      await refreshPreview()
    } catch (reason) {
      setAppError(reason instanceof Error ? reason.message : 'Could not refresh preview.')
    } finally {
      setBusy(false)
    }
  }

  async function handleTrack(): Promise<void> {
    if (!activeOrder) return
    setBusy(true)
    try {
      const updated = await runTool<Order>('track_order', { order_id: activeOrder.order_id })
      setActiveOrder(updated)
    } catch (reason) {
      setAppError(reason instanceof Error ? reason.message : 'Could not track order.')
    } finally {
      setBusy(false)
    }
  }

  async function handleCancelOrder(): Promise<void> {
    if (!activeOrder) return
    setBusy(true)
    try {
      const cancelled = await runTool<Order>('cancel_order', { order_id: activeOrder.order_id })
      setActiveOrder(cancelled)
      await streamReply(`Order #${cancelled.order_id} was cancelled.`)
    } catch (reason) {
      setAppError(reason instanceof Error ? reason.message : 'Could not cancel order.')
    } finally {
      setBusy(false)
    }
  }

  if (!apiUrl || !token) {
    return <AuthPanel apiUrl={apiUrl} onApiUrl={saveApiUrl} onAuthenticated={acceptToken} />
  }

  if (loadingSession || !profile) {
    return (
      <main className="loading-shell">
        <div className="loading-mark">t</div>
        <p>{appError || 'Connecting your profile to Twiggy…'}</p>
        {appError && <button className="button button-outline" onClick={logout} type="button">Log out</button>}
      </main>
    )
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <a className="brand-lockup" href="/" aria-label="Twiggy Genie home">
          <span className="brand-mark">t</span>
          <div><strong>twiggy genie</strong><span>good food, good feeling</span></div>
        </a>
        <div className="topbar-right">
          <span className="connection-status"><span /> Connected to {profile.city}</span>
          <button className="user-chip" onClick={logout} type="button" title="Log out">
            <span className="user-avatar">{profile.diet.slice(0, 1).toUpperCase()}</span>
            <span>Log out</span>
          </button>
        </div>
      </header>

      <main className="workspace">
        <section className="main-column">
          {appError && (
            <div className="app-alert" role="alert">
              <span>{appError}</span>
              <button type="button" onClick={() => setAppError('')} aria-label="Dismiss">×</button>
            </div>
          )}
          <ChatPanel messages={messages} busy={busy} onSend={(value) => void handleSend(value)} />
          <ToolTracePanel traces={traces} />
        </section>

        <aside className="side-column">
          <ProfilePanel
            profile={profile}
            saving={savingProfile}
            onSave={saveProfile}
          />
          <CartPanel
            cart={cart}
            preview={preview}
            highValueArmed={highValueArmed}
            busy={busy}
            onQuantity={(dishId, delta) => {
              setBusy(true)
              void addQuantity(dishId, delta)
                .catch((reason: unknown) => setAppError(reason instanceof Error ? reason.message : 'Cart update failed.'))
                .finally(() => setBusy(false))
            }}
            onConfirm={() => void handleConfirmButton()}
            onDecline={() => void handleDecline()}
            onPreview={() => void handleManualPreview()}
          />
          <OrderPanel
            order={activeOrder}
            busy={busy}
            onTrack={() => void handleTrack()}
            onCancel={() => void handleCancelOrder()}
          />
          <div className="side-footnote">
            <span aria-hidden="true">✳</span>
            <p>Recommendations respect your profile. Always check with the restaurant about severe allergies.</p>
          </div>
        </aside>
      </main>
      <footer className="app-footer">
        <span>Twiggy Genie</span>
        <span>Secure ordering · Powered by Twiggy Commerce MCP</span>
      </footer>
    </div>
  )
}

export default App
