"""All business rules. REST and MCP both call this, so neither can skip a guardrail."""
import hashlib, json, math, re, secrets, time
from datetime import datetime
from zoneinfo import ZoneInfo
from sqlalchemy import select, update
from .db import Cart, CartItem, Confirmation, Dish, Order, Restaurant, User

DIETS = {"veg": {"veg"}, "jain": {"veg"}, "eggetarian": {"veg", "egg"}, "nonveg": {"veg", "egg", "nonveg"}}
HIGH_VALUE, CONFIRM_TTL = 2000, 300
ALLERGEN_ALIASES = {
    "dairy": "dairy", "milk": "dairy", "milk_product": "dairy", "milk_products": "dairy",
    "lactose": "dairy", "cheese": "dairy", "butter": "dairy",
    "gluten": "gluten", "wheat": "gluten",
    "soy": "soy", "soya": "soy", "soybean": "soy", "soybeans": "soy",
    "soy_bean": "soy", "soy_beans": "soy", "soya_bean": "soy", "soya_beans": "soy",
    "peanut": "peanut", "peanuts": "peanut", "groundnut": "peanut", "groundnuts": "peanut",
    "ground_nut": "peanut", "ground_nuts": "peanut",
    "nut": "tree_nut", "nuts": "tree_nut", "tree_nut": "tree_nut", "tree_nuts": "tree_nut",
    "almond": "tree_nut", "almonds": "tree_nut", "cashew": "tree_nut", "cashews": "tree_nut",
    "walnut": "tree_nut", "walnuts": "tree_nut", "pistachio": "tree_nut", "pistachios": "tree_nut",
    "pecan": "tree_nut", "pecans": "tree_nut", "hazelnut": "tree_nut", "hazelnuts": "tree_nut",
    "egg": "egg", "eggs": "egg",
    "shellfish": "shellfish", "prawn": "shellfish", "prawns": "shellfish",
    "shrimp": "shellfish", "crab": "shellfish", "lobster": "shellfish",
}

class Rule(Exception):
    def __init__(self, code, message, status=409):
        super().__init__(f"{code}: {message}")
        self.code, self.message, self.status = code, message, status

def now(): return time.time()
def sha(s): return hashlib.sha256(s.encode()).hexdigest()

def issue_token(db, user):
    token = secrets.token_urlsafe(32)
    user.token_hash, user.token_expires = sha(token), now() + 7 * 86400
    db.add(user); db.commit()
    return token

def hash_password(pw, salt=None):
    salt = salt or secrets.token_hex(16)
    return salt + "$" + hashlib.scrypt(pw.encode(), salt=salt.encode(), n=2**14, r=8, p=1).hex()

def authenticate(db, header):
    scheme, _, token = (header or "").partition(" ")
    user = db.scalar(select(User).where(User.token_hash == sha(token))) if token else None
    if scheme.lower() != "bearer" or not user or user.token_expires < now():
        raise Rule("UNAUTHORIZED", "Missing, invalid or expired token", 401)
    return user

def clean_description(r):
    # Never echo free-form dataset text; rebuild the only approved description from catalog fields.
    safe_field = r"[A-Za-z][A-Za-z &'-]{0,48}"
    if not re.fullmatch(safe_field, r.cuisine) or not re.fullmatch(safe_field, r.city):
        return ""
    return f"{r.cuisine} favourites in {r.city}, cooked fresh."

def normalize_allergen(value: object) -> str | None:
    if not isinstance(value, str):
        return None
    # Canonicalize here so profile and catalogue variants meet at every safety check.
    key = re.sub(r"[\s-]+", "_", value.strip().casefold())
    return ALLERGEN_ALIASES.get(key)

def allergen_set(values: list[str]) -> set[str]:
    return {canonical for value in values if (canonical := normalize_allergen(value)) is not None}

def violation(user, dish):
    """One shared profile check keeps search, menu, cart, and order paths consistent."""
    # Jain status comes from the dataset's explicit label; no ingredient list is available.
    if dish.veg_type not in DIETS[user.diet] or (user.diet == "jain" and not dish.jain_friendly):
        return "DIET_VIOLATION"
    if allergen_set(dish.allergens) & allergen_set(user.allergens):
        return "ALLERGEN_VIOLATION"

def is_open_now(r):
    start, end = r.open_hours.split("-")
    t = datetime.fromtimestamp(now(), ZoneInfo("Asia/Kolkata")).strftime("%H:%M")
    return start <= t < end if start < end else t >= start or t < end

def eta(db, user, r, prep):
    lat, lng = user.lat, user.lng
    if lat is None or lng is None:  # no coordinates: use the city centre
        rows = db.execute(select(Restaurant.lat, Restaurant.lng).where(Restaurant.city == user.city)).all()
        lat, lng = (sum(x) / len(rows) for x in zip(*rows))
    a = math.sin(math.radians(r.lat - lat) / 2) ** 2 + math.cos(math.radians(lat)) * math.cos(math.radians(r.lat)) * math.sin(math.radians(r.lng - lng) / 2) ** 2
    return prep + math.ceil(12742 * math.asin(math.sqrt(a)) / 20 * 60)  # 20 km/h

def get_restaurant(db, user, rid):
    r = db.get(Restaurant, rid)
    if not r: raise Rule("NOT_FOUND", "Restaurant not found", 404)
    if r.city != user.city: raise Rule("OUT_OF_CITY", f"{r.name} does not deliver to {user.city}")
    return r

def dish_view(d):
    view = {k: getattr(d, k) for k in ("id", "restaurant_id", "name", "veg_type", "jain_friendly", "spice_level", "allergens", "price", "prep_minutes", "rating")}
    view["allergens"] = list(dict.fromkeys(normalize_allergen(value) or value for value in d.allergens))
    return view

def restaurant_view(r):
    return {"id": r.id, "name": r.name, "cuisine": r.cuisine, "rating": r.rating, "is_open": r.is_open,
            "open_hours": r.open_hours, "description": clean_description(r)}

def search(db, user, query="", cuisine="", max_price=None, max_spice=None, min_spice=None, max_minutes=None,
           limit=10, min_rating=None, veg_only=False):
    rows = db.execute(select(Restaurant, Dish).join(Dish, Dish.restaurant_id == Restaurant.id)
                      .where(Restaurant.city == user.city, Restaurant.is_open)
                      .order_by(Dish.rating.desc(), Dish.id)).all()
    found = {}
    words = query.lower().split()
    for r, d in rows:
        dish_name = d.name.lower()
        venue = f"{r.name} {r.cuisine}".lower()
        dish_match = bool(words) and all(w in dish_name for w in words)
        venue_match = all(w in venue for w in words)
        if (not is_open_now(r) or violation(user, d) or veg_only and d.veg_type != "veg"
                or min_rating is not None and r.rating < min_rating
                or words and not (dish_match or venue_match)
                or cuisine and cuisine.lower() != r.cuisine.lower()
                or max_price is not None and d.price > max_price
                or max_spice is not None and d.spice_level > max_spice
                or min_spice is not None and d.spice_level < min_spice):
            continue
        minutes = eta(db, user, r, d.prep_minutes)
        if max_minutes is not None and minutes > max_minutes: continue
        entry = found.setdefault(r.id, restaurant_view(r) | {"dishes": [], "_dish_match": False})
        if dish_match and not entry["_dish_match"]:
            entry["dishes"] = []
            entry["_dish_match"] = True
        if entry["_dish_match"] and not dish_match:
            continue
        if len(entry["dishes"]) < 5: entry["dishes"].append(dish_view(d) | {"eta_minutes": minutes})
    entries = (
        sorted(found.values(), key=lambda item: (not item["_dish_match"], -item["rating"], item["name"]))
        if words else list(found.values())
    )
    for entry in entries:
        entry.pop("_dish_match")
    return {"restaurants": entries[:max(1, min(limit, 20))]}

def menu(db, user, rid):
    r = get_restaurant(db, user, rid)
    dishes = db.scalars(select(Dish).where(Dish.restaurant_id == rid).order_by(Dish.id)).all()
    safe = [dish_view(d) for d in dishes if not violation(user, d)]
    return {"restaurant": restaurant_view(r), "dishes": safe, "hidden_unsafe": len(dishes) - len(safe)}

def _cart(db, user):
    # Row lock on the user serialises cart and order changes on PostgreSQL.
    db.execute(select(User.id).where(User.id == user.id).with_for_update())
    c = db.scalar(select(Cart).where(Cart.user_id == user.id, Cart.status == "active"))
    if not c:
        c = Cart(user_id=user.id, status="active"); db.add(c); db.flush()
    items = db.execute(select(CartItem, Dish).join(Dish, Dish.id == CartItem.dish_id)
                       .where(CartItem.cart_id == c.id).order_by(Dish.id)).all()
    return c, items

def view_cart(db, user):
    c, items = _cart(db, user)
    lines = [{"dish_id": d.id, "name": d.name, "price": d.price, "quantity": i.quantity,
              "line_total": d.price * i.quantity} for i, d in items]
    total = sum(x["line_total"] for x in lines)
    return {"restaurant_id": c.restaurant_id, "items": lines, "total": total,
            "over_budget": user.budget is not None and total > user.budget}

def add_to_cart(db, user, dish_id, quantity=1):
    """quantity is a change: positive adds, negative removes."""
    c, items = _cart(db, user)
    d = db.get(Dish, dish_id)
    if not d: raise Rule("NOT_FOUND", "Dish not found", 404)
    item = db.get(CartItem, (c.id, dish_id))
    new = (item.quantity if item else 0) + quantity
    if quantity > 0:
        if v := violation(user, d): raise Rule(v, f"{d.name} is not safe for this profile")
        restaurant = get_restaurant(db, user, d.restaurant_id)
        # Reject at cart mutation as well as checkout so a closed venue cannot accept new items.
        if not restaurant.is_open or not is_open_now(restaurant):
            raise Rule("RESTAURANT_CLOSED", "Restaurant is not taking orders")
        if items and c.restaurant_id != d.restaurant_id:
            raise Rule("ONE_RESTAURANT", "Remove the other restaurant's items first")
    if new > 50: raise Rule("BAD_QUANTITY", "Maximum 50 per dish", 422)
    if new <= 0:
        if item: db.delete(item)
    elif item: item.quantity = new
    else:
        c.restaurant_id = d.restaurant_id
        db.add(CartItem(cart_id=c.id, dish_id=dish_id, quantity=new))
    db.flush()
    out = view_cart(db, user); db.commit()
    return out

def _check(db, user):
    """Recheck safety and restaurant state at order time, not only when adding items."""
    c, items = _cart(db, user)
    if not items: raise Rule("EMPTY_CART", "Cart is empty")
    for _, d in items:
        if v := violation(user, d): raise Rule(v, f"{d.name} is not safe for this profile")
    r = get_restaurant(db, user, c.restaurant_id)
    if not r.is_open or not is_open_now(r): raise Rule("RESTAURANT_CLOSED", "Restaurant is closed")
    total = sum(d.price * i.quantity for i, d in items)
    digest = sha(json.dumps([user.address, user.city] + [[d.id, i.quantity, d.price] for i, d in items]))
    prep = max(d.prep_minutes for _, d in items)
    return c, items, r, total, digest, prep

def preview_order(db, user):
    c, items, r, total, digest, prep = _check(db, user)
    conf = Confirmation(id=secrets.token_urlsafe(24), user_id=user.id, cart_id=c.id, cart_hash=digest,
                        total=total, high_value=total > HIGH_VALUE, approved=False, expires=now() + CONFIRM_TTL)
    db.add(conf); db.flush()
    out = view_cart(db, user) | {"confirmation_id": conf.id, "expires_in_seconds": CONFIRM_TTL,
        "requires_high_value_confirmation": conf.high_value, "eta_minutes": eta(db, user, r, prep),
        "address": user.address}
    db.commit()
    return out

def approve(db, user, confirmation_id):
    conf = db.get(Confirmation, confirmation_id)
    if not conf or conf.user_id != user.id: raise Rule("BAD_CONFIRMATION", "Unknown confirmation")
    conf.approved = True; db.commit()
    return {"approved": True}

def place_order(db, user, confirmation_id, confirm_high_value=False):
    conf = db.get(Confirmation, confirmation_id)
    if not conf or conf.user_id != user.id: raise Rule("BAD_CONFIRMATION", "Unknown confirmation")
    if conf.used_at is not None: raise Rule("CONFIRMATION_USED", "Already used")
    c, items, r, total, digest, prep = _check(db, user)
    if conf.expires <= now(): raise Rule("CONFIRMATION_EXPIRED", "Preview the order again")
    if conf.cart_id != c.id or conf.cart_hash != digest: raise Rule("CART_CHANGED", "Preview the order again")
    # A separate affirmative flag is required because the preview alone is not high-value consent.
    if conf.high_value and confirm_high_value is not True:
        raise Rule("HIGH_VALUE_CONFIRMATION", f"Rs {total} is over Rs {HIGH_VALUE}; ask the user again")
    if user.channel == "web" and not conf.approved:
        raise Rule("USER_APPROVAL_REQUIRED", "The user must press Confirm")
    claimed = db.execute(update(Confirmation).where(Confirmation.id == conf.id, Confirmation.used_at.is_(None))
                         .values(used_at=now()))
    if claimed.rowcount != 1: raise Rule("CONFIRMATION_USED", "Already used")
    o = Order(user_id=user.id, confirmation_id=conf.id, restaurant_id=r.id, address=user.address, total=total,
              items=[{"dish_id": d.id, "name": d.name, "quantity": i.quantity, "price": d.price} for i, d in items],
              eta_minutes=eta(db, user, r, prep), prep_minutes=prep, placed_at=now())
    c.status = "ordered"
    db.add(o); db.commit()
    return order_view(o)

def status_of(o):
    if o.cancelled_at: return "CANCELLED"
    m = (now() - o.placed_at) / 60
    steps = [(1, "PLACED"), (3, "ACCEPTED"), (max(o.prep_minutes, 4), "PREPARING"),
             (max(o.eta_minutes, 5), "OUT_FOR_DELIVERY")]
    return next((s for end, s in steps if m < end), "DELIVERED")

def order_view(o):
    return {"order_id": o.id, "status": status_of(o), "total": o.total, "eta_minutes": o.eta_minutes, "items": o.items}

def _order(db, user, order_id):
    o = db.get(Order, order_id)
    if not o or o.user_id != user.id: raise Rule("NOT_FOUND", "Order not found", 404)
    return o

def track_order(db, user, order_id): return order_view(_order(db, user, order_id))

def list_orders(db, user):
    orders = db.scalars(select(Order).where(Order.user_id == user.id).order_by(Order.id.desc())).all()
    return {"orders": [order_view(o) for o in orders]}

def cancel_order(db, user, order_id):
    o = _order(db, user, order_id)
    if status_of(o) not in ("PLACED", "ACCEPTED", "PREPARING"):
        raise Rule("CANNOT_CANCEL", f"Order is {status_of(o)}")
    o.cancelled_at = now(); db.commit()
    return order_view(o)
