import os
from sqlalchemy import JSON, ForeignKey, Index, create_engine, text
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column as col, sessionmaker

engine = create_engine(os.getenv("DATABASE_URL", "sqlite:///twiggy.db"), pool_pre_ping=True)
Session = sessionmaker(engine, expire_on_commit=False)

class Base(DeclarativeBase): pass

class User(Base):
    __tablename__ = "users"
    id: Mapped[int] = col(primary_key=True)
    email: Mapped[str | None] = col(unique=True)
    password_hash: Mapped[str | None]
    token_hash: Mapped[str | None] = col(unique=True)
    token_expires: Mapped[float] = col(default=0)
    channel: Mapped[str]
    address: Mapped[str] = col(default="")
    diet: Mapped[str]
    allergens: Mapped[list] = col(JSON)
    city: Mapped[str]
    budget: Mapped[int | None]
    lat: Mapped[float | None]
    lng: Mapped[float | None]

class Restaurant(Base):
    __tablename__ = "restaurants"
    id: Mapped[str] = col(primary_key=True)
    name: Mapped[str]; city: Mapped[str]; cuisine: Mapped[str]; description: Mapped[str]
    lat: Mapped[float]; lng: Mapped[float]; rating: Mapped[float]
    open_hours: Mapped[str]; is_open: Mapped[bool]; price_band: Mapped[int]

class Dish(Base):
    __tablename__ = "dishes"
    id: Mapped[str] = col(primary_key=True)
    restaurant_id: Mapped[str] = col(ForeignKey("restaurants.id"), index=True)
    name: Mapped[str]; veg_type: Mapped[str]; jain_friendly: Mapped[bool]; spice_level: Mapped[int]
    allergens: Mapped[list] = col(JSON)
    price: Mapped[int]; prep_minutes: Mapped[int]; rating: Mapped[float]

class Cart(Base):
    __tablename__ = "carts"
    id: Mapped[int] = col(primary_key=True)
    user_id: Mapped[int] = col(ForeignKey("users.id"))
    restaurant_id: Mapped[str | None] = col(ForeignKey("restaurants.id"))
    status: Mapped[str] = col(default="active")
    __table_args__ = (Index("one_active_cart", "user_id", unique=True,
        sqlite_where=text("status='active'"), postgresql_where=text("status='active'")),)

class CartItem(Base):
    __tablename__ = "cart_items"
    cart_id: Mapped[int] = col(ForeignKey("carts.id"), primary_key=True)
    dish_id: Mapped[str] = col(ForeignKey("dishes.id"), primary_key=True)
    quantity: Mapped[int]

class Confirmation(Base):
    __tablename__ = "confirmation_tokens"
    id: Mapped[str] = col(primary_key=True)
    user_id: Mapped[int] = col(ForeignKey("users.id"))
    cart_id: Mapped[int] = col(ForeignKey("carts.id"))
    cart_hash: Mapped[str]; total: Mapped[int]; high_value: Mapped[bool]
    approved: Mapped[bool] = col(default=False)
    expires: Mapped[float]
    used_at: Mapped[float | None]

class Order(Base):
    __tablename__ = "orders"
    id: Mapped[int] = col(primary_key=True)
    user_id: Mapped[int] = col(ForeignKey("users.id"), index=True)
    confirmation_id: Mapped[str] = col(ForeignKey("confirmation_tokens.id"), unique=True)
    restaurant_id: Mapped[str] = col(ForeignKey("restaurants.id"))
    items: Mapped[list] = col(JSON)
    address: Mapped[str]; total: Mapped[int]; eta_minutes: Mapped[int]; prep_minutes: Mapped[int]
    placed_at: Mapped[float]
    cancelled_at: Mapped[float | None]
