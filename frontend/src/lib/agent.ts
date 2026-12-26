import type { Allergen, Cart, Profile } from './types'

export interface ParsedOrder {
  query: string
  quantity: number
  maxPrice: number | null
  maxMinutes: number | null
  minSpice: number | null
  maxSpice: number | null
  vegOnly: boolean
  excludedAllergens: Allergen[]
  isQuantityEdit: boolean
  isSwap: boolean
}

const allergenMatchers: [RegExp, Allergen][] = [
  [/\b(?:peanuts?|groundnuts?)\b/i, 'peanut'],
  [/\b(?:dairy|milk|cheese|butter)\b/i, 'dairy'],
  [/\bgluten\b/i, 'gluten'],
  [/\bsoya?\b/i, 'soy'],
  [/\b(?:tree nuts?|almonds?|cashews?|walnuts?)\b/i, 'tree_nut'],
  [/\beggs?\b/i, 'egg'],
  [/\b(?:shellfish|prawns?|shrimp)\b/i, 'shellfish'],
]

const numberWords: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, ten: 10 }
const stopWords = new Set([
  'a', 'an', 'the', 'i', 'am', 'im', "i'm", 'm', 'me', 'my', 'please', 'order', 'get', 'give',
  'want', 'like', 'would', 'could', 'can', 'you', 'find', 'show', 'recommend', 'suggest',
  'something', 'anything', 'surprise', 'nice', 'that', 'food', 'meal', 'dish', 'veg',
  'vegetarian', 'vegan', 'nonveg', 'jain', 'eggetarian', 'spicy', 'mild', 'light', 'less',
  'more', 'dinner', 'lunch', 'breakfast', 'for', 'to', 'with', 'in', 'no', 'without',
  'under', 'below', 'within', 'minutes', 'minute', 'mins', 'min', 'arrives', 'arrive',
  'arriving', 'it', 'from', 'restaurant', 'office', 'team', 'friends', 'people', 'servings',
])

function quantityFrom(text: string): number {
  const match = text.match(/\b(?:for|make it|quantity|qty|order|add|get|want)\s+(\d+|one|two|three|four|five|ten)\b/i)
  return match ? Number(match[1]) || numberWords[match[1].toLowerCase()] : 1
}

function allergensFrom(text: string, profile: Profile): Allergen[] {
  const found = new Set<Allergen>(profile.allergens)
  const declarations = text.matchAll(
    /\b(?:no|without|free of|allergic to|allergy to|can't eat)\s+(?:any\s+)?([a-z ]+?)(?=$|[,.;!?]|\s+(?:under|below|arriv|within|i am|i'm)\b)/gi,
  )
  for (const declaration of declarations) {
    const phrase = declaration[1]
    for (const [matcher, allergen] of allergenMatchers) {
      if (matcher.test(phrase)) found.add(allergen)
    }
  }
  for (const [matcher, allergen] of allergenMatchers) {
    const allergenName = matcher.source.slice(2, matcher.source.lastIndexOf('\\b'))
    if (new RegExp(`\\b${allergenName}\\s*[- ]free\\b`, 'i').test(text)) found.add(allergen)
  }
  return [...found]
}

export function parseOrder(text: string, profile: Profile): ParsedOrder {
  const lower = text.toLowerCase()
  const priceMatches = [...lower.matchAll(
    /\b(?:under|below|less than|up to|within|budget(?: of)?)\s*(?:₹|rs\.?\s*)?([\d,]+)/gi,
  )]
  const priceMatch = priceMatches[priceMatches.length - 1]
  const etaMatches = [...lower.matchAll(/(?:arriv\w*\s+(?:in|within)\s+|within\s+|in\s+)(\d+)\s*(?:minutes?|mins?)\b/gi)]
  const etaMatch = etaMatches[etaMatches.length - 1]
  const quantity = quantityFrom(text)
  const lessSpicy = /\b(?:less spicy|mild|not too spicy)\b/i.test(lower)
  const explicitVegetarian = /\b(?:vegetarian|vegan|veg)\b/i.test(lower)

  const query = lower
    .replace(/\b(?:no|without|free of|allergic to|allergy to|can't eat)\s+(?:any\s+)?[a-z ]+?(?=$|[,.;!?]|\s+(?:under|below|arriv|within|i am|i'm)\b)/gi, ' ')
    .replace(/\b(?:peanuts?|groundnuts?|dairy|milk|cheese|butter|gluten|soya?|tree nuts?|almonds?|cashews?|walnuts?|eggs?|shellfish|prawns?|shrimp)\s*[- ]free\b/gi, ' ')
    .replace(/\b(?:under|below|less than|up to|within|budget(?: of)?)\s*(?:₹|rs\.?\s*)?[\d,]+/gi, ' ')
    .replace(/(?:arriv\w*\s+(?:in|within)\s+|within\s+|in\s+)\d+\s*(?:minutes?|mins?)\b/gi, ' ')
    .replace(/\b(?:for|make it|quantity|qty)\s+(?:\d+|one|two|three|four|five|ten)\b/gi, ' ')
    .replace(/[₹\d,]+/g, ' ')
    .replace(/[^\p{L}\p{N}\s'-]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .filter((word) => !stopWords.has(word))
    .map((word) => {
      if (word === 'biryanis') return 'biryani'
      if (word === 'dosas') return 'dosa'
      if (word === 'idlis') return 'idli'
      if (word.endsWith('ies')) return `${word.slice(0, -3)}y`
      return word.endsWith('s') && !word.endsWith('ss') ? word.slice(0, -1) : word
    })
    .join(' ')

  return {
    query,
    quantity: Math.max(1, Math.min(quantity, 50)),
    maxPrice: priceMatch ? Number(priceMatch[1].replaceAll(',', '')) : profile.budget,
    maxMinutes: etaMatch ? Number(etaMatch[1]) : null,
    minSpice: !lessSpicy && /\bspicy|spicier|hot\b/i.test(lower) ? 4 : null,
    maxSpice: lessSpicy ? 2 : null,
    vegOnly: explicitVegetarian || profile.diet === 'veg' || profile.diet === 'jain',
    excludedAllergens: allergensFrom(text, profile),
    isQuantityEdit: /\b(?:make it|change it to|set it to)\s+(?:\d+|one|two|three|four|five|ten)\b/i.test(lower),
    isSwap: /\b(?:swap|replace|instead)\b/i.test(lower),
  }
}

export function matchesOrderConstraints(
  allergens: string[],
  vegType: string,
  spiceLevel: number,
  constraints: ParsedOrder,
): boolean {
  return !constraints.excludedAllergens.some((allergen) => allergens.includes(allergen))
    && (!constraints.vegOnly || vegType === 'veg')
    && (constraints.minSpice === null || spiceLevel >= constraints.minSpice)
    && (constraints.maxSpice === null || spiceLevel <= constraints.maxSpice)
}

export function matchesDishQuery(dishName: string, cuisine: string, query: string): boolean {
  const terms = query.split(/\s+/).filter(Boolean)
  if (!terms.length) return true
  const searchableText = `${dishName} ${cuisine}`.toLowerCase()
  return terms.every((term) => searchableText.includes(term))
}

export function isYes(text: string): boolean {
  return /^(?:yes|y|yeah|yep|confirm|place it|go ahead|do it|okay|ok)$/i.test(text.trim())
}

export function isNo(text: string): boolean {
  return /^(?:no|n|nope|don't|do not|cancel)$/i.test(text.trim())
}

export function isQuantityEdit(text: string): boolean {
  return /\b(?:make it|change it to|set it to)\s+(?:\d+|one|two|three|four|five|ten)\b/i.test(text)
}

export function targetQuantity(text: string): number | null {
  const match = text.match(/\b(?:make it|change it to|set it to)\s+(\d+|one|two|three|four|five|ten)\b/i)
  if (!match) return null
  return Number(match[1]) || numberWords[match[1].toLowerCase()] || null
}

export function looksAmbiguous(text: string, cart: Cart | null, profile?: Profile): string | null {
  const normalized = text.toLowerCase().trim()
  if (/^(?:something nice|anything nice|surprise me|something to eat|food)$/i.test(normalized)) {
    return 'What cuisine or dish are you in the mood for? You can also say “surprise me”.'
  }
  const query = profile ? parseOrder(text, profile).query : ''
  const items = cart?.items ?? []
  if (isQuantityEdit(normalized) && !items.length && !query) {
    return 'Which dish would you like me to add first?'
  }
  if (isQuantityEdit(normalized) && items.length > 1) {
    const matches = items.filter((item) =>
      query.split(/\s+/).filter(Boolean).every((word) => item.name.toLowerCase().includes(word)))
    if (matches.length !== 1) return 'Which item in your cart should I change?'
  }
  if (/\b(?:vegetarian|veg)\b/i.test(normalized) && /\bchicken|mutton|fish|prawn|meat\b/i.test(normalized)) {
    return 'Should I keep this vegetarian, or did you mean a non-vegetarian dish?'
  }
  return null
}
