export const CITIES = ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune'] as const
export const DIETS = ['veg', 'nonveg', 'jain', 'eggetarian'] as const
export const ALLERGENS = ['dairy', 'gluten', 'soy', 'peanut', 'tree_nut', 'egg', 'shellfish'] as const

export type City = (typeof CITIES)[number]
export type Diet = (typeof DIETS)[number]
export type Allergen = (typeof ALLERGENS)[number]
export type OrderStatus =
  | 'PLACED'
  | 'ACCEPTED'
  | 'PREPARING'
  | 'OUT_FOR_DELIVERY'
  | 'DELIVERED'
  | 'CANCELLED'

export interface Profile {
  address: string
  diet: Diet
  allergens: Allergen[]
  city: City
  budget: number | null
  lat: number | null
  lng: number | null
}

export interface Dish {
  id: string
  restaurant_id: string
  name: string
  veg_type: 'veg' | 'egg' | 'nonveg'
  jain_friendly: boolean
  spice_level: number
  allergens: string[]
  price: number
  prep_minutes: number
  rating: number
  eta_minutes?: number
}

export interface Restaurant {
  id: string
  name: string
  cuisine: string
  rating: number
  is_open: boolean
  open_hours: string
  description: string
  dishes?: Dish[]
}

export interface CartLine {
  dish_id: string
  name: string
  price: number
  quantity: number
  line_total: number
}

export interface Cart {
  restaurant_id: string | null
  items: CartLine[]
  total: number
  over_budget: boolean
}

export interface OrderPreview extends Cart {
  confirmation_id: string
  expires_in_seconds: number
  requires_high_value_confirmation: boolean
  eta_minutes: number
  address: string
}

export interface OrderItem {
  dish_id: string
  name: string
  quantity: number
  price: number
}

export interface Order {
  order_id: number
  status: OrderStatus
  total: number
  eta_minutes: number
  items: OrderItem[]
}

export type McpToolName =
  | 'search_restaurants'
  | 'get_menu'
  | 'add_to_cart'
  | 'view_cart'
  | 'preview_order'
  | 'place_order'
  | 'track_order'
  | 'cancel_order'

export interface ChatMessage {
  id: string
  role: 'user' | 'assistant'
  content: string
}

export interface ToolTrace {
  id: string
  name: McpToolName
  args: Record<string, unknown>
  status: 'running' | 'success' | 'error'
  summary?: string
}
