import { describe, expect, it } from 'vitest'
import { looksAmbiguous, matchesDishQuery, matchesOrderConstraints, parseOrder } from './agent'
import type { Cart, Profile } from './types'

const profile: Profile = {
  address: 'MG Road, Bengaluru',
  city: 'Bengaluru',
  diet: 'veg',
  allergens: [],
  budget: 500,
  lat: null,
  lng: null,
}

describe('order request parsing', () => {
  it('keeps budget, ETA, spice, diet, and request-only allergens as hard filters', () => {
    const parsed = parseOrder(
      "order something spicy under ₹300 that arrives in 30 minutes, no peanuts, I'm vegetarian",
      profile,
    )

    expect(parsed).toMatchObject({
      query: '',
      quantity: 1,
      maxPrice: 300,
      maxMinutes: 30,
      minSpice: 4,
      vegOnly: true,
      excludedAllergens: ['peanut'],
    })
    expect(matchesOrderConstraints(['peanut'], 'veg', 5, parsed)).toBe(false)
    expect(matchesOrderConstraints([], 'nonveg', 5, parsed)).toBe(false)
    expect(matchesOrderConstraints([], 'veg', 4, parsed)).toBe(true)
  })

  it('parses quantities and dish terms for direct and follow-up orders', () => {
    const order = parseOrder('order 10 paneer biryanis for the office', profile)
    expect(order.quantity).toBe(10)
    expect(order.query).toBe('paneer biryani')
    expect(parseOrder('make it two', profile).quantity).toBe(2)
  })

  it('asks one question for vague requests and quantity edits without a cart', () => {
    const emptyCart: Cart = { restaurant_id: null, items: [], total: 0, over_budget: false }
    expect(looksAmbiguous('something nice', emptyCart)).toContain('What cuisine or dish')
    expect(looksAmbiguous('make it two', emptyCart, profile)).toContain('Which dish')
    expect(looksAmbiguous('make it two dosa', emptyCart, profile)).toBeNull()
  })

  it('matches requested terms against dish names or cuisine, not restaurant names', () => {
    expect(matchesDishQuery('Gulab Jamun', 'Indian', 'dosa')).toBe(false)
    expect(matchesDishQuery('Masala Dosa', 'South Indian', 'dosa')).toBe(true)
    expect(matchesDishQuery('Pad Thai', 'Thai', 'thai')).toBe(true)
  })
})
