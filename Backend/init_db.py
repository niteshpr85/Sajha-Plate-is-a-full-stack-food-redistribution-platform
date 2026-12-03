import sqlite3
from pathlib import Path

db_path = Path(__file__).resolve().with_name("sajha_plate.db")

schema = """
CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    role TEXT NOT NULL,
    name TEXT NOT NULL,
    organization TEXT NOT NULL,
    email TEXT NOT NULL COLLATE NOCASE UNIQUE,
    phone TEXT NOT NULL,
    area TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    status_note TEXT,
    volunteer_available INTEGER NOT NULL DEFAULT 1,
    lat REAL,
    lng REAL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS food_offers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    donor_id INTEGER NOT NULL REFERENCES users(id),
    title TEXT NOT NULL,
    category TEXT NOT NULL,
    quantity REAL NOT NULL,
    unit TEXT NOT NULL,
    servings INTEGER DEFAULT 0,
    ready_at TEXT NOT NULL,
    pickup_deadline TEXT NOT NULL,
    area TEXT NOT NULL,
    exact_address TEXT NOT NULL,
    storage TEXT,
    allergens TEXT,
    photo_path TEXT,
    status TEXT NOT NULL DEFAULT 'available'
        CHECK (status IN ('available', 'matched', 'closed', 'expired', 'cancelled')),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS pickup_requests (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    offer_id INTEGER NOT NULL REFERENCES food_offers(id),
    ngo_id INTEGER NOT NULL REFERENCES users(id),
    status TEXT NOT NULL DEFAULT 'pending',
    message TEXT,
    pickup_code TEXT,
    actual_quantity REAL,
    actual_unit TEXT,
    handover_notes TEXT,
    proof_photo_path TEXT,
    proof_photo_data TEXT,
    ngo_greeting TEXT,
    record_code TEXT,
    volunteer_id INTEGER,
    completed_at TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
"""

with sqlite3.connect(db_path) as connection:
    connection.executescript(schema)

print(f"Database ban gaya: {db_path}")