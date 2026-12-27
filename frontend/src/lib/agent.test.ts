import { describe, expect, it } from 'vitest'
import { hasDietOrAllergenConflict, isNo, isPreviewRequest, isYes, looksAmbiguous, matchBrowseSelection, matchesDishQuery, matchesOrderConstraints, normalizeHinglish, parseOrder } from './agent'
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

  it('normalizes spicy and mild Hinglish spelling variants', () => {
    for (const phrase of ['teekha', 'tikha', 'kuch spicy']) {
      expect(parseOrder(`mujhe ${phrase} paneer chahiye`, profile)).toMatchObject({
        query: 'paneer',
        minSpice: 4,
      })
    }
    for (const phrase of ['kam spicy', 'kam teekha']) {
      expect(parseOrder(`${phrase} paneer`, profile)).toMatchObject({
        query: 'paneer',
        maxSpice: 2,
      })
    }
  })

  it('preserves veg, egg-free, nonveg, and Jain constraints', () => {
    expect(parseOrder('shudh shakahari', profile).vegOnly).toBe(true)
    expect(parseOrder('shakahari', profile).vegOnly).toBe(true)
    expect(parseOrder('mansahari', { ...profile, diet: 'nonveg' }).vegOnly).toBe(false)
    expect(parseOrder('bina ande ka paneer', profile)).toMatchObject({
      query: 'paneer',
      vegOnly: true,
      excludedAllergens: ['egg'],
    })

    for (const phrase of ['bina pyaaz', 'bina pyaz', 'bina lahsun', 'bina lehsun', 'bina lassan']) {
      const parsed = parseOrder(`${phrase} paneer dosa`, { ...profile, diet: 'nonveg' })
      expect(parsed).toMatchObject({ query: 'paneer dosa', vegOnly: true, jainOnly: true })
      expect(matchesOrderConstraints([], 'veg', 2, parsed, false)).toBe(false)
      expect(matchesOrderConstraints([], 'veg', 2, parsed, true)).toBe(true)
    }
  })

  it('normalizes peanut exclusions from Hindi spelling variants', () => {
    for (const phrase of ['bina moongphali', 'bina mungfali', 'no moongphali']) {
      expect(parseOrder(`${phrase} dosa`, profile)).toMatchObject({
        query: 'dosa',
        excludedAllergens: ['peanut'],
      })
    }
    const noPeanuts = parseOrder('bina moongphali', profile)
    expect(hasDietOrAllergenConflict(['peanut'], 'veg', noPeanuts)).toBe(true)
    expect(hasDietOrAllergenConflict([], 'veg', noPeanuts)).toBe(false)
  })

  it('parses Hinglish budget and delivery-time limits', () => {
    expect(parseOrder('paneer 300 ke andar', profile).maxPrice).toBe(300)
    expect(parseOrder('paneer 300 se kam', profile).maxPrice).toBe(300)
    expect(parseOrder('paneer under 300', profile).maxPrice).toBe(300)
    expect(parseOrder('paneer jaldi', profile).maxMinutes).toBe(30)
    expect(parseOrder('paneer 30 min mein', profile).maxMinutes).toBe(30)
    expect(parseOrder('paneer 30 mins me', profile).maxMinutes).toBe(30)
  })

  it('parses Hinglish quantities and removes filler words from dish queries', () => {
    expect(parseOrder('mujhe ek paneer dosa chahiye yaar', profile)).toMatchObject({
      quantity: 1,
      query: 'paneer dosa',
    })
    expect(parseOrder('do paneer dosa zara', profile)).toMatchObject({
      quantity: 2,
      query: 'paneer dosa',
    })
    expect(parseOrder('teen idli thoda', profile)).toMatchObject({
      quantity: 3,
      query: 'idli',
    })
    expect(normalizeHinglish('mujhe paneer chahie yaar bhai zara thoda ka ki ke mein me se pe par wala wali wale')).toBe('paneer')
  })

  it('normalizes add, remove, show, cart, and preview actions', () => {
    expect(normalizeHinglish('add karo paneer')).toBe('add paneer')
    expect(parseOrder('add karo paneer', profile).query).toBe('paneer')
    expect(normalizeHinglish('paneer daal do')).toBe('paneer add')
    expect(normalizeHinglish('hatao paneer')).toBe('remove paneer')
    expect(normalizeHinglish('paneer nikal do')).toBe('paneer remove')
    expect(normalizeHinglish('dosa dikhao')).toBe('dosa show')
    expect(normalizeHinglish('dosa dikha do')).toBe('dosa show')
    expect(normalizeHinglish('dosa batao')).toBe('dosa show')
    expect(normalizeHinglish('cart dikhao')).toBe('view cart')
    expect(normalizeHinglish('preview dikhao')).toBe('show order preview')
    expect(isPreviewRequest('preview dikhao')).toBe(true)
  })

  it('normalizes confirmations without weakening the preview confirmation gate', () => {
    for (const phrase of ['haan order kardo', 'haan order kar do', 'haan order krdo', 'confirm karo']) {
      const normalized = normalizeHinglish(phrase)
      expect(normalized).toBe('confirm order')
      expect(isYes(normalized)).toBe(true)
    }
    expect(isYes('confirm order')).toBe(true)
  })

  it('normalizes cancellation and order tracking requests', () => {
    expect(normalizeHinglish('cancel kardo')).toBe('cancel order')
    expect(normalizeHinglish('cancel kar do')).toBe('cancel order')
    expect(normalizeHinglish('mera order kahan hai')).toBe('track order')
    expect(normalizeHinglish('order status kya hai')).toBe('track order')
    expect(isNo('nahi')).toBe(true)
  })

  it('turns diet and budget phrases into structured filters with an empty dish query', () => {
    const nonvegProfile = { ...profile, diet: 'nonveg' as const, budget: 450 }
    const parsed = parseOrder('find a non-veg item under my budget', nonvegProfile)
    expect(parsed).toMatchObject({
      query: '',
      maxPrice: 450,
      vegOnly: false,
      nonvegOnly: true,
    })
    expect(matchesOrderConstraints([], 'nonveg', 2, parsed)).toBe(true)
    expect(matchesOrderConstraints([], 'veg', 2, parsed)).toBe(false)
    expect(hasDietOrAllergenConflict([], 'veg', parsed)).toBe(true)
    const profileConflict = parseOrder('find non-veg items under my budget', profile)
    expect(profileConflict).toMatchObject({ vegOnly: true, nonvegOnly: true })
    expect(matchesOrderConstraints([], 'veg', 2, profileConflict)).toBe(false)

    expect(parseOrder('find mansahari food sasta', nonvegProfile)).toMatchObject({
      query: '',
      maxPrice: 450,
      nonvegOnly: true,
    })
    expect(parseOrder('find a non veg item under my budget', nonvegProfile)).toMatchObject({
      query: '',
      maxPrice: 450,
      nonvegOnly: true,
    })
    expect(parseOrder('find shakahari dishes under my budget', nonvegProfile)).toMatchObject({
      query: '',
      maxPrice: 450,
      vegOnly: true,
      nonvegOnly: false,
    })
  })
})
