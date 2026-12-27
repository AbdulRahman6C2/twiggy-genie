import { describe, expect, it } from 'vitest'
import { isPreviewRequest, looksAmbiguous, matchBrowseSelection, matchesDishQuery, matchesOrderConstraints, parseOrder } from './agent'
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

  it('does not mistake a nearby allergen exclusion for a relaxed delivery-time limit', () => {
    const parsed = parseOrder(
      'Order any spicy meal under ₹300, no-peanuts, arriving within 30 minutes.',
      profile,
    )

    expect(parsed).toMatchObject({
      maxMinutes: 30,
      minSpice: 4,
      excludedAllergens: ['peanut'],
    })
  })

  it('parses quantities and dish terms for direct and follow-up orders', () => {
    const order = parseOrder('order 10 paneer biryanis for the office', profile)
    expect(order.quantity).toBe(10)
    expect(order.query).toBe('paneer biryani')
    expect(parseOrder('make it two', profile).quantity).toBe(2)
    expect(parseOrder('Show me dosa options.', profile).query).toBe('dosa')
  })

  it('does not turn city and relaxed delivery or spice preferences into dish keywords', () => {
    const parsed = parseOrder(
      'Find me any vegetarian dish under ₹500 in Bengaluru with no peanuts; delivery time and spice level do not matter.',
      profile,
    )

    expect(parsed).toMatchObject({
      query: '',
      maxPrice: 500,
      maxMinutes: null,
      minSpice: null,
      maxSpice: null,
      vegOnly: true,
      excludedAllergens: ['peanut'],
    })
  })

  it('clears earlier ETA and spice filters when a no-match follow-up explicitly relaxes them', () => {
    const parsed = parseOrder(
      'Order something spicy under ₹300 arriving in 30 minutes, no peanuts. '
        + 'Please remove the spicy and 30-minute requirements; keep my vegetarian diet and find a meal under ₹500.',
      profile,
    )

    expect(parsed).toMatchObject({
      query: '',
      maxPrice: 500,
      maxMinutes: null,
      minSpice: null,
      maxSpice: null,
      vegOnly: true,
      excludedAllergens: ['peanut'],
    })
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

  it('matches a chat selection to the visible browse results without searching the restaurant name', () => {
    const options = ['Masala Dosa (Large)', 'Masala Dosa (Combo)', 'Mysore Masala Dosa (Regular)']
    expect(matchBrowseSelection('Add the Masala Dosa Large from Sweet Corner 85 to my cart.', options)).toEqual([0])
    expect(matchBrowseSelection('I want the first one.', options)).toEqual([0])
    expect(matchBrowseSelection('Masala Dosa', options)).toEqual([0, 1, 2])
  })

  it('recognizes natural-language requests to show or refresh the cart preview', () => {
    expect(isPreviewRequest('Show the order preview')).toBe(true)
    expect(isPreviewRequest('Could you view my cart preview?')).toBe(true)
    expect(isPreviewRequest('Refresh preview please')).toBe(true)
    expect(isPreviewRequest('Show me dosa options')).toBe(false)
  })
})
