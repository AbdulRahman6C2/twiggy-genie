from contextlib import asynccontextmanager
import os
from typing import Literal
from fastapi import Depends, FastAPI, Header, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from mcp.server.transport_security import TransportSecuritySettings
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import select, text
from sqlalchemy.exc import SQLAlchemyError
from . import core
from .db import Base, Session, User, engine
from .mcp_server import mcp

Diet = Literal["veg", "jain", "eggetarian", "nonveg"]
City = Literal["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"]

class Profile(BaseModel):
    diet: Diet
    allergens: list[str]
    city: City
    budget: int | None = Field(None, gt=0)

    @field_validator("allergens")
    @classmethod
    def normalize_allergens(cls, values: list[str]) -> list[str]:
        normalized = []
        for value in values:
            allergen = core.normalize_allergen(value)
            if allergen is None:
                raise ValueError(f"Unsupported allergen: {value}")
            if allergen not in normalized:
                normalized.append(allergen)
        return normalized

class FullProfile(Profile):
    address: str = Field(min_length=3)
    lat: float | None = Field(None, ge=-90, le=90)
    lng: float | None = Field(None, ge=-180, le=180)

class Login(BaseModel):
    email: str
    password: str = Field(min_length=8)

class Signup(FullProfile, Login): pass
class Item(BaseModel):
    dish_id: str
    quantity: int = 1
class Place(BaseModel):
    confirmation_id: str
    confirm_high_value: bool = False

# Host check is off so the server works behind a hosted domain; every request still needs a token.
mcp_app = mcp.streamable_http_app(stateless_http=True,
    transport_security=TransportSecuritySettings(enable_dns_rebinding_protection=False))

@asynccontextmanager
async def lifespan(_):
    Base.metadata.create_all(engine)
    async with mcp.session_manager.run():
        yield

app = FastAPI(title="Twiggy Commerce API", lifespan=lifespan)
allowed_origins = [origin.strip() for origin in os.getenv("FRONTEND_ORIGINS", "*").split(",") if origin.strip()]
app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins,
    allow_methods=["*"],
    allow_headers=["*"],
)

def error(e): return JSONResponse({"error": e.code, "message": e.message}, e.status)

@app.get("/health")
def health():
    try:
        with engine.connect() as connection:
            connection.execute(text("SELECT 1"))
    except SQLAlchemyError:
        return JSONResponse({"status": "unavailable", "database": "unavailable"}, status_code=503)
    return {"status": "ok", "database": "ok"}

@app.exception_handler(core.Rule)
def on_rule(_, e): return error(e)

@app.middleware("http")
async def mcp_auth(request: Request, call_next):
    if request.url.path.startswith("/mcp") and request.method != "OPTIONS":
        with Session() as db:
            try: core.authenticate(db, request.headers.get("authorization"))
            except core.Rule as e: return error(e)
    return await call_next(request)

def db_session():
    with Session() as db: yield db

def current(authorization: str = Header(""), db=Depends(db_session)):
    return db, core.authenticate(db, authorization)

@app.post("/api/eval/token")
def eval_token(p: Profile, db=Depends(db_session)):
    return {"token": core.issue_token(db, User(channel="eval", address="Eval address", **p.model_dump()))}

@app.post("/api/auth/signup", status_code=201)
def signup(p: Signup, db=Depends(db_session)):
    if db.scalar(select(User).where(User.email == p.email.lower())):
        raise core.Rule("EMAIL_TAKEN", "Email already registered")
    user = User(channel="web", email=p.email.lower(), password_hash=core.hash_password(p.password),
                **p.model_dump(exclude={"email", "password"}))
    return {"token": core.issue_token(db, user)}

@app.post("/api/auth/login")
def login(p: Login, db=Depends(db_session)):
    u = db.scalar(select(User).where(User.email == p.email.lower()))
    if not u or core.hash_password(p.password, u.password_hash.split("$")[0]) != u.password_hash:
        raise core.Rule("UNAUTHORIZED", "Wrong email or password", 401)
    return {"token": core.issue_token(db, u)}

@app.get("/api/me")
def me(c=Depends(current)):
    return {k: getattr(c[1], k) for k in FullProfile.model_fields}

@app.put("/api/me")
def update_me(p: FullProfile, c=Depends(current)):
    for k, v in p.model_dump().items(): setattr(c[1], k, v)
    c[0].commit()
    return p

@app.get("/api/restaurants")
def restaurants(
    query: str = "",
    cuisine: str = "",
    max_price: int | None = Query(None, ge=0),
    min_rating: float | None = Query(None, ge=0, le=5),
    veg: bool = False,
    max_spice: int | None = Query(None, ge=1, le=5),
    min_spice: int | None = Query(None, ge=1, le=5),
    max_minutes: int | None = Query(None, ge=1),
    limit: int = Query(10, ge=1, le=20),
    c=Depends(current),
):
    return core.search(*c, query=query, cuisine=cuisine, max_price=max_price,
                       max_spice=max_spice, min_spice=min_spice, max_minutes=max_minutes,
                       limit=limit, min_rating=min_rating, veg_only=veg)

@app.get("/api/restaurants/{rid}/menu")
def menu(rid: str, c=Depends(current)): return core.menu(*c, rid)

@app.get("/api/cart")
def cart(c=Depends(current)): return core.view_cart(*c)

@app.post("/api/cart/items")
def add(i: Item, c=Depends(current)): return core.add_to_cart(*c, i.dish_id, i.quantity)

@app.post("/api/orders/preview")
def preview(c=Depends(current)): return core.preview_order(*c)

@app.post("/api/confirmations/{cid}/approve")
def approve(cid: str, c=Depends(current)): return core.approve(*c, cid)

@app.post("/api/orders")
def place(p: Place, c=Depends(current)): return core.place_order(*c, p.confirmation_id, p.confirm_high_value)

@app.get("/api/orders")
def orders(c=Depends(current)): return core.list_orders(*c)

@app.get("/api/orders/{oid}")
def track(oid: int, c=Depends(current)): return core.track_order(*c, oid)

@app.post("/api/orders/{oid}/cancel")
def cancel(oid: int, c=Depends(current)): return core.cancel_order(*c, oid)

app.mount("/", mcp_app)  # serves /mcp; must stay last
