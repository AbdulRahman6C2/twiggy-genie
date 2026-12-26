"""Run from backend/: python -m scripts.seed"""
import json
from pathlib import Path
from sqlalchemy import text
from app.db import Base, Dish, Restaurant, Session, engine

def seed():
    Base.metadata.create_all(engine)
    data = Path(__file__).resolve().parents[2] / "data"
    with Session() as db:
        for model, name in ((Restaurant, "restaurants"), (Dish, "dishes")):
            for row in json.loads((data / f"{name}.json").read_text(encoding="utf-8")):
                db.merge(model(**row))
            db.flush()
        if engine.dialect.name == "postgresql":  # block Supabase's public REST access
            for table in Base.metadata.tables:
                db.execute(text(f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY"))
        db.commit()

if __name__ == "__main__":
    seed(); print("Seeded")
