import type { Allergen, Cart, Profile } from './types'

export interface ParsedOrder {
  query: string
  quantity: number
  maxPrice: number | null
  maxMinutes: number | null
  minSpice: number | null
  maxSpice: number | null
  vegOnly: boolean
  nonvegOnly: boolean
  jainOnly: boolean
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
const lexicon: Record<string, string> = {
  'non-veg': 'nonveg',
  'non veg': 'nonveg',
  mansahari: 'nonveg',
  maansahari: 'nonveg',
  shakahari: 'veg',
  teekha: 'spicy',
  tikha: 'spicy',
  sasta: 'under',
}
const lexiconPattern = new RegExp(
  `\\b(?:${Object.keys(lexicon).sort((a, b) => b.length - a.length).join('|')})\\b`,
  'g',
)
const hinglishFillers = [
  'find', 'give', 'item', 'items', 'budget',
  'kuch', 'mujhe', 'chahiye', 'chahie', 'yaar', 'bhai', 'zara', 'thoda',
  'ka', 'ki', 'ke', 'mein', 'me', 'se', 'pe', 'par', 'wala', 'wali', 'wale',
]
const stopWords = new Set([
  'a', 'an', 'the', 'i', 'am', 'im', "i'm", 'm', 'me', 'my', 'please', 'order', 'add', 'get', 'give',
  'want', 'like', 'would', 'could', 'can', 'you', 'find', 'show', 'recommend', 'suggest',
  'something', 'anything', 'any', 'surprise', 'nice', 'that', 'food', 'meal', 'dish', 'option',
  'options', 'choice', 'choices', 'menu', 'veg', 'dishes',
  'vegetarian', 'vegan', 'nonveg', 'non', 'jain', 'eggetarian', 'spicy', 'spicier', 'spice',
  'heat', 'hot', 'mild', 'light', 'less',
  'more', 'dinner', 'lunch', 'breakfast', 'for', 'to', 'with', 'in', 'and', 'no', 'without',
  'under', 'below', 'within', 'minutes', 'minute', 'mins', 'min', 'arrives', 'arrive',
  'arriving', 'it', 'from', 'restaurant', 'restaurants', 'office', 'team', 'friends', 'people',
  'servings', 'bengaluru', 'mumbai', 'delhi', 'hyderabad', 'chennai', 'pune', 'delivery',
  'time', 'level', 'do', 'not', 'matter', "doesn't", 'doesnt', "don't", 'remove', 'drop',
  'ignore', 'relax', 'keep', 'diet', 'requirement', 'requirements', 'restriction', 'restrictions',
  ...hinglishFillers,
])

export function normalizeHinglish(text: string): string {
  let normalized = text.toLowerCase().replace(/[’]/g, "'").replace(/\s+/g, ' ').trim()
  const phrases: [RegExp, string][] = [
    [/\b(?:mera order kahan hai|order status kya hai)\b/g, 'track order'],
    [/\b(?:haan\s+)?order\s+(?:kar\s*do|krdo|confirm\s+karo)\b/g, 'confirm order'],
    [/\bconfirm\s+karo\b/g, 'confirm order'],
    [/\bcancel(?:\s+order)?\s+(?:kar\s*do|krdo)\b/g, 'cancel order'],
    [/\bpreview\s+(?:dikhao|dikha\s+do)\b/g, 'show order preview'],
    [/\bcart\s+(?:dikhao|dikha\s+do)\b/g, 'view cart'],
    [/\b(?:dikhao|dikha\s+do|batao)\b/g, 'show'],
    [/\badd\s+karo\b/g, 'add'],
    [/\bdaal\s+do\b/g, 'add'],
    [/\b(?:hatao|nikal\s+do)\b/g, 'remove'],
    [/\b(?:bina|no)\s+(?:moongphali|mungfali|mungphali|moongfali)\b/g, 'peanut-free'],
    [/\bbina\s+(?:pyaaz|pyaz|onion|lahsun|lehsun|lassan|garlic)(?:\s+(?:aur|and|or)\s+(?:pyaaz|pyaz|onion|lahsun|lehsun|lassan|garlic))?\b/g, 'jain'],
    [/\bbina\s+(?:ande|anda)\s+ka\b/g, 'veg egg-free'],
    [/\bshudh\s+shakahari\b/g, 'veg'],
    [/\bkam\s+(?:spicy|teekha|tikha)\b/g, 'mild'],
    [/\bkuch\s+spicy\b/g, 'spicy'],
    [/\b(\d[\d,]*)\s+(?:rupees?\s+)?ke\s+andar\b/g, 'under $1'],
    [/\b(\d[\d,]*)\s+(?:rupees?\s+)?se\s+kam\b/g, 'under $1'],
    [/\b(\d+)\s*(?:minutes?|mins?|min)\s+(?:mein|me)\b/g, 'within $1 minutes'],
    [/\bjaldi\b/g, 'within 30 minutes'],
  ]

  for (const [pattern, replacement] of phrases) {
    normalized = normalized.replace(pattern, replacement)
  }
  normalized = normalized.replace(lexiconPattern, (word) => lexicon[word])
  const hinglishNumbers: Record<string, number> = { ek: 1, do: 2, teen: 3 }
  normalized = normalized.replace(
    /\b(?:mujhe|mere liye)\s+(ek|do|teen)\b/g,
    (_match: string, quantity: string) => String(hinglishNumbers[quantity]),
  )
  normalized = normalized.replace(
    /\b(ek|do|teen)\b/g,
    (_match: string, quantity: string) => String(hinglishNumbers[quantity]),
  )

  const fillers = new RegExp(`\\b(?:${hinglishFillers.join('|')})\\b`, 'g')
  return normalized.replace(fillers, ' ').replace(/\s+/g, ' ').trim()
}

function quantityFrom(text: string): number {
  const match = text.match(/^\s*(\d+|one|two|three|four|five|ten)\b|\b(?:for|make it|quantity|qty|order|add|get|want|remove)\s+(\d+|one|two|three|four|five|ten)\b/i)
  const quantity = match?.[1] ?? match?.[2]
  return quantity ? Number(quantity) || numberWords[quantity.toLowerCase()] : 1
}

function allergensFrom(text: string, profile: Profile): Allergen[] {
  const found = new Set<Allergen>(profile.allergens)
  const normalized = text.replace(/-/g, ' ')
  const declarations = normalized.matchAll(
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
    if (new RegExp(`\\b${allergenName}\\s*[- ]free\\b`, 'i').test(normalized)) found.add(allergen)
  }
  return [...found]
}

export function parseOrder(text: string, profile: Profile): ParsedOrder {
  const lower = normalizeHinglish(text)
  const priceMatches = [...lower.matchAll(
    /\b(?:under|below|less than|up to|within|budget(?: of)?)\s*(?:₹|rs\.?\s*)?([\d,]+)/gi,
  )]
  const priceMatch = priceMatches[priceMatches.length - 1]
  const etaMatches = [...lower.matchAll(/(?:arriv\w*\s+(?:in|within)\s+|within\s+|in\s+)(\d+)\s*(?:minutes?|mins?)\b/gi)]
  const etaMatch = etaMatches[etaMatches.length - 1]
  const quantity = quantityFrom(lower)
  const lessSpicy = /\b(?:less spicy|mild|not too spicy)\b/i.test(lower)
  const explicitVegetarian = /\b(?:vegetarian|vegan|veg)\b/i.test(lower)
  const explicitNonvegetarian = /\bnonveg\b/i.test(lower)
  const jainOnly = /\bjain\b/i.test(lower)
  const relaxesTime = /\b(?:no|without)\s+(?:(?:delivery|arrival)\s+)?(?:time|minutes?|mins?)\s+(?:limit|requirement|restriction|constraint|preference)\b|\b(?:remove|drop|ignore|relax)\b[\w\s'-]{0,24}\b(?:delivery time|arrival time|eta|time limit|time requirement|\d+\s*-?\s*minutes?)\b|\b(?:delivery time|arrival time|eta|time limit|time requirement)\b[\w\s'-]{0,32}\b(?:doesn't matter|does not matter|do not matter|not important|no preference|no limit|any time|remove|drop|ignore|relax)\b|\bany\s+(?:delivery time|arrival time|eta|time)\b/i.test(lower)
  const relaxesSpice = /\b(?:remove|drop|ignore|relax)\b[\w\s'-]{0,24}\b(?:spice level|spicy|spice|heat)\b|\b(?:spice level|spicy|spice|heat)\b[\w\s'-]{0,32}\b(?:doesn't matter|does not matter|do not matter|not important|no preference|no requirement|no restriction|no limit|remove|drop|ignore|relax)\b|\b(?:no|without)\s+(?:a\s+)?(?:spice|heat)\s+(?:level|limit|requirement|restriction|preference|constraint)\b|\bany\s+(?:spice level|spice|heat)\b/i.test(lower)

  const query = lower
    .replace(/\b(?:no|without|free of|allergic to|allergy to|can't eat)\s+(?:any\s+)?[a-z ]+?(?=$|[,.;!?]|\s+(?:under|below|arriv|within|i am|i'm)\b)/gi, ' ')
    .replace(/\b(?:peanuts?|groundnuts?|dairy|milk|cheese|butter|gluten|soya?|tree nuts?|almonds?|cashews?|walnuts?|eggs?|shellfish|prawns?|shrimp)\s*[- ]free\b/gi, ' ')
    .replace(/\b(?:under|below|less than|up to|within|budget(?: of)?)\s*(?:₹|rs\.?\s*)?[\d,]+/gi, ' ')
    .replace(/(?:arriv\w*\s+(?:in|within)\s+|within\s+|in\s+)\d+\s*(?:minutes?|mins?)\b/gi, ' ')
    .replace(/\b(?:for|make it|quantity|qty|remove)\s+(?:\d+|one|two|three|four|five|ten)\b/gi, ' ')
    .replace(/[₹\d,]+/g, ' ')
    .replace(/-/g, ' ')
    .replace(/[^\p{L}\p{N}\s'-]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .filter((word) => !stopWords.has(word) && word !== profile.city.toLowerCase())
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
    maxMinutes: relaxesTime ? null : etaMatch ? Number(etaMatch[1]) : null,
    minSpice: !relaxesSpice && !lessSpicy && /\bspicy|spicier|hot\b/i.test(lower) ? 4 : null,
    maxSpice: !relaxesSpice && lessSpicy ? 2 : null,
    vegOnly: explicitVegetarian || jainOnly || profile.diet === 'veg' || profile.diet === 'jain',
    nonvegOnly: explicitNonvegetarian,
    jainOnly,
    excludedAllergens: allergensFrom(lower, profile),
    isQuantityEdit: /\b(?:make it|change it to|set it to)\s+(?:\d+|one|two|three|four|five|ten)\b/i.test(lower),
    isSwap: /\b(?:swap|replace|instead)\b/i.test(lower),
  }
}

export function hasDietOrAllergenConflict(
  allergens: string[],
  vegType: string,
  constraints: ParsedOrder,
  jainFriendly = false,
): boolean {
  return constraints.excludedAllergens.some((allergen) => allergens.includes(allergen))
    || (constraints.vegOnly && vegType !== 'veg')
    || (constraints.nonvegOnly && vegType !== 'nonveg')
    || (constraints.jainOnly && !jainFriendly)
}

export function matchesOrderConstraints(
  allergens: string[],
  vegType: string,
  spiceLevel: number,
  constraints: ParsedOrder,
  jainFriendly = false,
): boolean {
  return !hasDietOrAllergenConflict(allergens, vegType, constraints, jainFriendly)
    && (constraints.minSpice === null || spiceLevel >= constraints.minSpice)
    && (constraints.maxSpice === null || spiceLevel <= constraints.maxSpice)
}

export function matchesDishQuery(dishName: string, cuisine: string, query: string): boolean {
  const terms = query.split(/\s+/).filter(Boolean)
  if (!terms.length) return true
  const searchableText = `${dishName} ${cuisine}`.toLowerCase()
  return terms.every((term) => searchableText.includes(term))
}

export function matchBrowseSelection(text: string, dishNames: readonly string[]): number[] {
  const normalized = normalizeHinglish(text).replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
  const ordinal = normalized.match(/\b(?:first|1st|1|second|2nd|2|third|3rd|3)\b/)
  const ordinalIndices: Record<string, number> = {
    first: 0, '1st': 0, '1': 0, second: 1, '2nd': 1, '2': 1, third: 2, '3rd': 2, '3': 2,
  }
  const index = ordinal ? ordinalIndices[ordinal[0]] : null
  if (index !== null && index < dishNames.length) return [index]

  const words = new Set(normalized.split(/\s+/))
  const scored = dishNames.map((name, candidateIndex) => {
    const tokens = name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').split(/\s+/).filter(Boolean)
    return {
      candidateIndex,
      score: tokens.filter((token) => words.has(token)).length,
      exact: tokens.length > 0 && tokens.every((token) => words.has(token)),
    }
  })
  const exactMatches = scored.filter(({ exact }) => exact)
  if (exactMatches.length) return exactMatches.map(({ candidateIndex }) => candidateIndex)
  const bestScore = Math.max(0, ...scored.map(({ score }) => score))
  return bestScore ? scored
    .filter(({ score }) => score === bestScore)
    .map(({ candidateIndex }) => candidateIndex) : []
}

export function isYes(text: string): boolean {
  return /^(?:yes|y|yeah|yep|confirm(?: order)?|place it|go ahead|do it|okay|ok)$/i.test(normalizeHinglish(text))
}

export function isNo(text: string): boolean {
  return /^(?:no|n|nope|nahi|don't|do not|cancel)$/i.test(normalizeHinglish(text))
}

export function isPreviewRequest(text: string): boolean {
  const normalized = normalizeHinglish(text).replace(/[.!?]+$/, '')
  return /^(?:(?:please|can you|could you)\s+)?(?:please\s+)?(?:show|view|refresh|check|review|open)\b.*\bpreview\b.*$/.test(normalized)
    || /^(?:(?:my|the|order|cart)\s+)*preview(?:\s+(?:my|the|order|cart|please))*$/.test(normalized)
}

export function isQuantityEdit(text: string): boolean {
  return /\b(?:make it|change it to|set it to)\s+(?:\d+|one|two|three|four|five|ten)\b/i.test(normalizeHinglish(text))
}

export function targetQuantity(text: string): number | null {
  const match = normalizeHinglish(text).match(/\b(?:make it|change it to|set it to)\s+(\d+|one|two|three|four|five|ten)\b/i)
  if (!match) return null
  return Number(match[1]) || numberWords[match[1].toLowerCase()] || null
}

export function looksAmbiguous(text: string, cart: Cart | null, profile?: Profile): string | null {
  const normalized = normalizeHinglish(text)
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
