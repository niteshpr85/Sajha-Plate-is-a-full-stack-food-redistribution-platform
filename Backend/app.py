import base64
import binascii
import csv
import io
import hmac
import json
import math
import os
import random
import re
import sqlite3
import string
import urllib.error
import urllib.request
from datetime import datetime
from dotenv import load_dotenv
from flask import Flask, Response, jsonify, request, session
from flask_cors import CORS
from itsdangerous import BadSignature, SignatureExpired, URLSafeTimedSerializer
from werkzeug.security import check_password_hash, generate_password_hash
from services.donation_matching import MATCH_WEIGHTS, rank_ngo_for_offer
from services.demand_prediction import forecast_monthly_need

load_dotenv()

app = Flask(__name__)
app.secret_key = os.getenv("FLASK_SECRET_KEY") or os.getenv("SECRET_KEY") or "local-demo-secret"
if os.getenv("RENDER") and app.secret_key == "local-demo-secret":
    raise RuntimeError("Set FLASK_SECRET_KEY in the deployment environment.")
app.config["MAX_CONTENT_LENGTH"] = 16 * 1024 * 1024
app.config.update(
    SESSION_COOKIE_HTTPONLY=True,
    SESSION_COOKIE_SAMESITE="Lax",
    SESSION_COOKIE_SECURE=bool(os.getenv("RENDER")),
)
token_serializer = URLSafeTimedSerializer(app.secret_key)

allowed_origins = [
    origin.strip().rstrip("/")
    for origin in os.getenv(
        "FRONTEND_ORIGINS",
        "http://localhost:5173,http://127.0.0.1:5173,https://sajha-plate-site.onrender.com",
    ).split(",")
    if origin.strip()
]
CORS(
    app,
    resources={r"/api/*": {"origins": allowed_origins}},
    supports_credentials=True,
    allow_headers=["Content-Type", "Authorization"],
    methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
)


IntegrityError = sqlite3.IntegrityError


class SQLiteCursor:
    def __init__(self, cursor, dictionary=False):
        self._cursor = cursor
        self.dictionary = dictionary

    def execute(self, query, params=None):
        query = query.replace("%s", "?")
        if params is None:
            return self._cursor.execute(query)
        return self._cursor.execute(query, params)

    def fetchone(self):
        row = self._cursor.fetchone()
        if row is None:
            return None
        if self.dictionary:
            return dict(zip([column[0] for column in self._cursor.description], row))
        return row

    def fetchall(self):
        rows = self._cursor.fetchall()
        if self.dictionary:
            columns = [column[0] for column in self._cursor.description]
            return [dict(zip(columns, row)) for row in rows]
        return rows

    @property
    def lastrowid(self):
        return self._cursor.lastrowid

    @property
    def rowcount(self):
        return self._cursor.rowcount

    def close(self):
        self._cursor.close()


class SQLiteConnection:
    def __init__(self, path):
        self._connection = sqlite3.connect(path, check_same_thread=False)
        self._connection.row_factory = sqlite3.Row
        self._connection.execute("PRAGMA foreign_keys = ON")
        self._connection.execute("PRAGMA busy_timeout = 5000")

    def cursor(self, dictionary=False):
        return SQLiteCursor(self._connection.cursor(), dictionary=dictionary)

    def commit(self):
        self._connection.commit()

    def rollback(self):
        self._connection.rollback()

    def close(self):
        self._connection.close()

    def is_connected(self):
        return True


def get_db_connection():
    db_path = os.getenv(
        "DATABASE_PATH",
        os.path.join(os.path.dirname(__file__), "sajha_plate.db"),
    )
    db_directory = os.path.dirname(db_path)
    if db_directory:
        os.makedirs(db_directory, exist_ok=True)
    return SQLiteConnection(db_path)


@app.before_request
def validate_api_json_payload():
    if not request.path.startswith("/api/") or request.method not in ("POST", "PUT", "PATCH"):
        return None
    if not request.is_json:
        return None
    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        return jsonify({"ok": False, "message": "The request body must be a valid JSON object."}), 400
    return None


@app.errorhandler(413)
def request_too_large(_error):
    return jsonify({"ok": False, "message": "The uploaded data exceeds the 16 MB request limit."}), 413


def validated_image_data(value):
    if not value:
        return None
    if not isinstance(value, str) or len(value) > 7_000_000:
        raise ValueError("Images must be smaller than 5 MB.")
    match = re.fullmatch(r"data:image/(jpeg|png|webp);base64,([A-Za-z0-9+/]+={0,2})", value)
    if not match:
        raise ValueError("Upload a valid JPEG, PNG, or WebP image.")
    try:
        decoded = base64.b64decode(match.group(2), validate=True)
    except (binascii.Error, ValueError):
        raise ValueError("The uploaded image data is invalid.")
    if not decoded or len(decoded) > 5 * 1024 * 1024:
        raise ValueError("Images must be smaller than 5 MB.")
    image_type = match.group(1)
    signatures = {
        "jpeg": decoded.startswith(b"\xff\xd8\xff"),
        "png": decoded.startswith(b"\x89PNG\r\n\x1a\n"),
        "webp": decoded.startswith(b"RIFF") and decoded[8:12] == b"WEBP",
    }
    if not signatures[image_type]:
        raise ValueError("The uploaded image does not match its file type.")
    return value


def record_pickup_event(cursor, request_id, actor_id, status, note=None):
    cursor.execute(
        "INSERT INTO pickup_events (request_id, actor_id, status, note) VALUES (%s, %s, %s, %s)",
        (request_id, actor_id, status, note),
    )


def create_notification(cursor, user_id, message, kind="info"):
    if user_id:
        cursor.execute(
            "INSERT INTO notifications (user_id, message, kind) VALUES (%s, %s, %s)",
            (user_id, message[:500], kind),
        )


def csv_safe_text(value):
    text = "" if value is None else str(value)
    if text.startswith(("=", "+", "-", "@", "\t", "\r")):
        return "'" + text
    return text


def parse_coordinates(lat, lng):
    if lat is None and lng is None:
        return None, None
    try:
        lat = float(lat)
        lng = float(lng)
    except (TypeError, ValueError):
        raise ValueError("Provide both latitude and longitude as valid numbers.")
    if not math.isfinite(lat) or not math.isfinite(lng) or not -90 <= lat <= 90 or not -180 <= lng <= 180:
        raise ValueError("Coordinates must be within valid latitude and longitude ranges.")
    return lat, lng


def sqlite_table_columns(cursor, table_name):
    cursor.execute(f"PRAGMA table_info({table_name})")
    return {row["name"]: row["type"] for row in cursor.fetchall()}


def ensure_sqlite_schema():
    connection = get_db_connection()
    cursor = connection.cursor()
    cursor.execute("PRAGMA foreign_keys = OFF")

    def ensure_column(table, column, type_definition):
        cursor.execute(f"PRAGMA table_info({table})")
        columns = {row[1] for row in cursor.fetchall()}
        if column not in columns:
            cursor.execute(f"ALTER TABLE {table} ADD COLUMN {column} {type_definition}")

    def remove_legacy_checks(table, required_marker):
        cursor.execute("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = %s", (table,))
        table_row = cursor.fetchone()
        table_sql = (table_row[0] or "").lower() if table_row else ""
        if "check" not in table_sql or required_marker in table_sql:
            return

        quote = lambda value: '"' + str(value).replace('"', '""') + '"'
        cursor.execute(f"PRAGMA table_info({table})")
        column_rows = cursor.fetchall()
        column_names = [row[1] for row in column_rows]
        cursor.execute(
            "SELECT sql FROM sqlite_master WHERE type = 'index' AND tbl_name = %s AND sql IS NOT NULL",
            (table,),
        )
        explicit_indexes = [row[0] for row in cursor.fetchall()]
        cursor.execute(
            "SELECT name, sql FROM sqlite_master WHERE type = 'trigger' AND tbl_name = %s AND sql IS NOT NULL",
            (table,),
        )
        triggers = [row[1] for row in cursor.fetchall()]
        cursor.execute(f"PRAGMA index_list({table})")
        indexes = cursor.fetchall()
        unique_columns = []
        for index in indexes:
            if index[2] and index[3] == "u":
                cursor.execute(f"PRAGMA index_xinfo({quote(index[1])})")
                unique_columns.append([
                    (row[2], row[4]) for row in cursor.fetchall()
                    if row[5] and row[2] is not None
                ])
        cursor.execute(f"PRAGMA foreign_key_list({table})")
        foreign_keys = cursor.fetchall()
        grouped_foreign_keys = {}
        for row in foreign_keys:
            grouped_foreign_keys.setdefault(row[0], []).append(row)

        definitions = []
        primary_key = [row[1] for row in sorted(column_rows, key=lambda item: item[5]) if row[5]]
        for row in column_rows:
            name, declared_type, not_null, default_value, is_primary = row[1], row[2], row[3], row[4], row[5]
            definition = f"{quote(name)} {declared_type or ''}".rstrip()
            if is_primary and len(primary_key) == 1:
                definition += " PRIMARY KEY"
                if name == "id" and "autoincrement" in table_sql:
                    definition += " AUTOINCREMENT"
            if not_null and not is_primary:
                definition += " NOT NULL"
            if default_value is not None:
                definition += f" DEFAULT {default_value}"
            definitions.append(definition)
        if len(primary_key) > 1:
            definitions.append(f"PRIMARY KEY ({', '.join(quote(name) for name in primary_key)})")
        for foreign_key in grouped_foreign_keys.values():
            foreign_key.sort(key=lambda item: item[1])
            local = ", ".join(quote(item[3]) for item in foreign_key)
            remote = ", ".join(quote(item[4]) for item in foreign_key)
            clause = f"FOREIGN KEY ({local}) REFERENCES {quote(foreign_key[0][2])} ({remote})"
            if foreign_key[0][5] != "NO ACTION":
                clause += f" ON UPDATE {foreign_key[0][5]}"
            if foreign_key[0][6] != "NO ACTION":
                clause += f" ON DELETE {foreign_key[0][6]}"
            definitions.append(clause)

        replacement = f"{table}__schema_{os.urandom(6).hex()}"
        cursor.execute(f"CREATE TABLE {quote(replacement)} ({', '.join(definitions)})")
        selected = ", ".join(quote(name) for name in column_names)
        cursor.execute(f"INSERT INTO {quote(replacement)} ({selected}) SELECT {selected} FROM {quote(table)}")
        cursor.execute(f"DROP TABLE {quote(table)}")
        cursor.execute(f"ALTER TABLE {quote(replacement)} RENAME TO {quote(table)}")
        for index_sql in explicit_indexes:
            cursor.execute(index_sql)
        for unique_number, unique_index in enumerate(unique_columns):
            fields = ", ".join(
                f"{quote(name)} COLLATE {collation}" if collation else quote(name)
                for name, collation in unique_index
            )
            index_name = f"idx_{table}_legacy_unique_{unique_number}"
            cursor.execute(f"CREATE UNIQUE INDEX {quote(index_name)} ON {quote(table)} ({fields})")
        for trigger_sql in triggers:
            cursor.execute(trigger_sql)

    cursor.execute("""
        CREATE TABLE IF NOT EXISTS users (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            role TEXT NOT NULL,
            name TEXT NOT NULL,
            organization TEXT NOT NULL,
            email TEXT NOT NULL UNIQUE,
            phone TEXT NOT NULL,
            area TEXT NOT NULL,
            password_hash TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'pending',
            status_note TEXT,
            volunteer_available INTEGER NOT NULL DEFAULT 1,
            lat REAL,
            lng REAL,
            created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        )
    """)
    cursor.execute("""
        CREATE TABLE IF NOT EXISTS food_offers (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            donor_id INTEGER NOT NULL,
            title TEXT NOT NULL,
            category TEXT NOT NULL,
            quantity REAL NOT NULL,
            unit TEXT NOT NULL,
            servings INTEGER DEFAULT 10,
            ready_at TEXT,
            pickup_deadline TEXT,
            area TEXT NOT NULL,
            address TEXT NOT NULL,
            storage_notes TEXT,
            allergens TEXT,
            photo_data TEXT,
            lat REAL,
            lng REAL,
            status TEXT NOT NULL DEFAULT 'available',
            created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        )
    """)
    cursor.execute("""
        CREATE TABLE IF NOT EXISTS food_needs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            ngo_id INTEGER NOT NULL,
            category TEXT NOT NULL,
            min_quantity REAL NOT NULL,
            max_quantity REAL NOT NULL,
            unit TEXT NOT NULL,
            needed_by TEXT,
            area TEXT NOT NULL,
            notes TEXT,
            status TEXT NOT NULL DEFAULT 'open',
            created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        )
    """)
    cursor.execute("""
        CREATE TABLE IF NOT EXISTS pickup_requests (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            offer_id INTEGER NOT NULL,
            ngo_id INTEGER NOT NULL,
            status TEXT NOT NULL DEFAULT 'pending',
            message TEXT,
            pickup_code TEXT,
            actual_qty REAL,
            actual_unit TEXT,
            handover_notes TEXT,
            ngo_greeting TEXT,
            proof_photo_data TEXT,
            record_code TEXT,
            volunteer_id INTEGER,
            completed_at TEXT,
            created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        )
    """)
    cursor.execute("""
        CREATE TABLE IF NOT EXISTS donation_records (
            id TEXT PRIMARY KEY,
            request_id INTEGER NOT NULL UNIQUE,
            offer_id INTEGER NOT NULL,
            donor_id INTEGER NOT NULL,
            ngo_id INTEGER NOT NULL,
            quantity REAL NOT NULL,
            unit TEXT NOT NULL,
            servings INTEGER DEFAULT 0,
            ngo_greeting TEXT,
            proof_photo_data TEXT,
            completed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        )
    """)
    ensure_column("users", "status_note", "TEXT")
    ensure_column("users", "volunteer_available", "INTEGER NOT NULL DEFAULT 1")
    ensure_column("users", "lat", "REAL")
    ensure_column("users", "lng", "REAL")
    ensure_column("food_offers", "address", "TEXT")
    ensure_column("food_offers", "storage_notes", "TEXT")
    ensure_column("food_offers", "photo_data", "TEXT")
    ensure_column("food_offers", "lat", "REAL")
    ensure_column("food_offers", "lng", "REAL")
    ensure_column("pickup_requests", "actual_qty", "REAL")
    ensure_column("pickup_requests", "actual_unit", "TEXT")
    ensure_column("pickup_requests", "handover_notes", "TEXT")
    ensure_column("pickup_requests", "ngo_greeting", "TEXT")
    ensure_column("pickup_requests", "proof_photo_data", "TEXT")
    ensure_column("pickup_requests", "record_code", "TEXT")
    ensure_column("pickup_requests", "volunteer_id", "INTEGER")
    ensure_column("pickup_requests", "completed_at", "TEXT")
    remove_legacy_checks("users", "'volunteer'")
    remove_legacy_checks("pickup_requests", "'volunteer_assigned'")
    offer_columns = sqlite_table_columns(cursor, "food_offers")
    if "exact_address" in offer_columns and "address" in offer_columns:
        cursor.execute(
            "UPDATE food_offers SET address = exact_address WHERE (address IS NULL OR address = '') AND exact_address IS NOT NULL"
        )
    request_columns = sqlite_table_columns(cursor, "pickup_requests")
    if "actual_quantity" in request_columns and "actual_qty" in request_columns:
        cursor.execute(
            "UPDATE pickup_requests SET actual_qty = actual_quantity WHERE actual_qty IS NULL AND actual_quantity IS NOT NULL"
        )
    cursor.execute("""
        CREATE TABLE IF NOT EXISTS pickup_events (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            request_id INTEGER NOT NULL,
            actor_id INTEGER,
            status TEXT NOT NULL,
            note TEXT,
            created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        )
    """)
    cursor.execute("""
        CREATE TABLE IF NOT EXISTS pickup_invitations (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            offer_id INTEGER NOT NULL,
            donor_id INTEGER NOT NULL,
            ngo_id INTEGER NOT NULL,
            status TEXT NOT NULL DEFAULT 'pending',
            message TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
            updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        )
    """)
    cursor.execute("""
        CREATE TABLE IF NOT EXISTS notifications (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER NOT NULL,
            message TEXT NOT NULL,
            kind TEXT NOT NULL DEFAULT 'info',
            read_at TEXT,
            created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        )
    """)
    cursor.execute("""
        CREATE TABLE IF NOT EXISTS audit_logs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            actor_id INTEGER,
            action TEXT NOT NULL,
            entity_type TEXT NOT NULL,
            entity_id TEXT,
            details TEXT,
            created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        )
    """)
    cursor.execute("""
        INSERT INTO pickup_events (request_id, status, note, created_at)
        SELECT pr.id, pr.status, 'Status recorded during schema migration', pr.created_at
        FROM pickup_requests pr
        WHERE NOT EXISTS (
            SELECT 1 FROM pickup_events pe WHERE pe.request_id = pr.id
        )
    """)
    cursor.execute("CREATE INDEX IF NOT EXISTS idx_offers_status_deadline ON food_offers(status, pickup_deadline)")
    cursor.execute("CREATE INDEX IF NOT EXISTS idx_needs_ngo_status ON food_needs(ngo_id, status)")
    cursor.execute("CREATE INDEX IF NOT EXISTS idx_requests_volunteer_status ON pickup_requests(volunteer_id, status)")
    cursor.execute("CREATE INDEX IF NOT EXISTS idx_requests_offer_status ON pickup_requests(offer_id, status)")
    cursor.execute("CREATE INDEX IF NOT EXISTS idx_invitations_ngo_status ON pickup_invitations(ngo_id, status)")
    cursor.execute("CREATE INDEX IF NOT EXISTS idx_invitations_offer_ngo ON pickup_invitations(offer_id, ngo_id)")
    cursor.execute(
        """
        CREATE UNIQUE INDEX IF NOT EXISTS idx_unique_pending_offer_invitation
        ON pickup_invitations(offer_id, ngo_id) WHERE status = 'pending'
        """
    )
    cursor.execute("CREATE INDEX IF NOT EXISTS idx_donations_completed ON donation_records(completed_at)")
    cursor.execute("SELECT id FROM users WHERE role = 'admin' LIMIT 1")
    if not cursor.fetchone():
        cursor.execute(
            """INSERT INTO users
               (role, name, organization, email, phone, area, password_hash, status, status_note)
               VALUES ('admin', 'Sajha Admin', 'Sajha Plate Admin',
                       ?, '9000000000', 'Gomti Nagar', ?, 'verified',
                       'System administrator')""",
            (
                os.getenv("ADMIN_EMAIL", "admin@sajhaplate.org"),
                generate_password_hash(os.getenv("ADMIN_PASSWORD", "admin12345")),
            ),
        )
    connection.commit()
    cursor.execute("PRAGMA foreign_keys = ON")
    cursor.close()
    connection.close()


def ensure_schema_and_admin():
    ensure_sqlite_schema()


def to_ms(val):
    if val is None:
        return 0
    if hasattr(val, "timestamp"):
        return int(val.timestamp() * 1000)
    if isinstance(val, str):
        try:
            parsed = datetime.fromisoformat(val.replace("Z", "+00:00"))
            return int(parsed.timestamp() * 1000)
        except Exception:
            return 0
    return 0


def ms_to_dt(ms_val, fallback_hours=0):
    if ms_val is None or ms_val == "":
        value = datetime.fromtimestamp(datetime.now().timestamp() + fallback_hours * 3600)
        return value.isoformat(sep=" ", timespec="seconds")
    try:
        timestamp = float(ms_val)
    except (TypeError, ValueError):
        raise ValueError("Pickup times must be valid dates.")
    if not math.isfinite(timestamp):
        raise ValueError("Pickup times must be valid dates.")
    try:
        value = datetime.fromtimestamp(timestamp / 1000.0)
    except (OverflowError, OSError, ValueError):
        raise ValueError("Pickup times must be valid dates.")
    return value.isoformat(sep=" ", timespec="seconds")


def gen_code(length=6):
    return "".join(random.choices(string.ascii_uppercase + string.digits, k=length))


def gen_record_id():
    year = datetime.now().year
    return f"SP-{year}-{gen_code(6)}"


def serialize_user(row):
    return {
        "id": str(row["id"]),
        "role": row["role"],
        "name": row["name"],
        "organization": row["organization"],
        "email": row["email"],
        "phone": row["phone"],
        "area": row["area"],
        "status": row["status"],
        "statusNote": row.get("status_note") or "",
        "lat": float(row["lat"]) if row.get("lat") is not None else None,
        "lng": float(row["lng"]) if row.get("lng") is not None else None,
        "createdAt": to_ms(row.get("created_at")),
        "offersCount": int(row.get("offers_count") or 0),
        "requestsCount": int(row.get("requests_count") or 0),
        "donationsCount": int(row.get("donations_count") or 0),
        "volunteerAvailable": bool(row.get("volunteer_available", 1)),
    }


def serialize_offer(row, include_exact_address=False):
    ready_col = row.get("ready_at") or row.get("ready_time") or row.get("created_at")
    deadline_col = row.get("pickup_deadline") or row.get("expires_at") or row.get("deadline")
    storage_val = row.get("storage_instructions") or row.get("storage") or row.get("storage_notes") or ""
    photo_val = row.get("photo_data") or row.get("photo_url") or row.get("photo") or ""
    return {
        "id": str(row["id"]),
        "donorId": str(row["donor_id"]),
        "donorName": row.get("donor_name") or "",
        "donorOrg": row.get("donor_org") or "",
        "donorPhone": (row.get("donor_phone") or "") if include_exact_address else "",
        "title": row.get("title") or "Surplus Food",
        "category": row.get("category") or "Cooked meal",
        "quantity": float(row.get("quantity") or 0),
        "unit": row.get("unit") or "kg",
        "servings": int(row.get("servings") or 10),
        "readyAt": to_ms(ready_col) or int(datetime.now().timestamp() * 1000),
        "pickupDeadline": to_ms(deadline_col) or int((datetime.now().timestamp() + 6 * 3600) * 1000),
        "area": row.get("area") or "Gomti Nagar",
        "address": (row.get("address") or row.get("pickup_address") or "") if include_exact_address else "",
        "storage": storage_val,
        "allergens": row.get("allergens") or "None declared",
        "photo": photo_val,
        "status": row.get("status") or "available",
        "createdAt": to_ms(row.get("created_at")) or int(datetime.now().timestamp() * 1000),
        "lat": float(row["lat"]) if row.get("lat") is not None else None,
        "lng": float(row["lng"]) if row.get("lng") is not None else None,
    }


def serialize_request(row, include_pickup_code=False):
    photo_val = row.get("proof_photo_data") or row.get("proof_photo") or ""
    rec_id = row.get("record_code") or row.get("dr_id") or ""
    return {
        "id": str(row["id"]),
        "offerId": str(row["offer_id"]),
        "offerTitle": row.get("offer_title") or "Food Offer",
        "offerArea": row.get("offer_area") or "",
        "offerAddress": row.get("offer_address") or "",
        "donorPhone": row.get("donor_phone") or "",
        "offerLat": float(row["offer_lat"]) if row.get("offer_lat") is not None else None,
        "offerLng": float(row["offer_lng"]) if row.get("offer_lng") is not None else None,
        "pickupDeadline": to_ms(row.get("offer_deadline")),
        "ngoId": str(row["ngo_id"]),
        "ngoName": row.get("ngo_name") or "",
        "ngoOrg": row.get("ngo_org") or "",
        "ngoPhone": row.get("ngo_phone") or "",
        "donorId": str(row.get("offer_donor_id") or row.get("donor_id") or ""),
        "donorOrg": row.get("donor_org") or "",
        "donorName": row.get("donor_name") or "",
        "status": row.get("status") or "pending",
        "message": row.get("message") or "",
        "pickupCode": (row.get("pickup_code") or "") if include_pickup_code else "",
        "volunteerId": str(row["volunteer_id"]) if row.get("volunteer_id") is not None else None,
        "actualQty": float(row["actual_qty"]) if row.get("actual_qty") is not None else (
            float(row["actual_quantity"]) if row.get("actual_quantity") is not None else 0
        ),
        "actualUnit": row.get("actual_unit") or row.get("offer_unit") or "kg",
        "handoverNotes": row.get("handover_notes") or "",
        "ngoGreeting": row.get("ngo_greeting") or "",
        "proofPhoto": photo_val,
        "createdAt": to_ms(row.get("created_at")) or int(datetime.now().timestamp() * 1000),
        "updatedAt": to_ms(row.get("updated_at") or row.get("created_at")),
        "completedAt": to_ms(row.get("completed_at")),
        "recordId": rec_id,
    }


def serialize_pickup_invitation(row):
    return {
        "id": str(row["id"]),
        "offerId": str(row["offer_id"]),
        "offerTitle": row.get("offer_title") or "Food offer",
        "category": row.get("offer_category") or "",
        "quantity": float(row["offer_quantity"]) if row.get("offer_quantity") is not None else None,
        "unit": row.get("offer_unit") or "",
        "servings": int(row["offer_servings"]) if row.get("offer_servings") is not None else None,
        "area": row.get("offer_area") or "",
        "pickupDeadline": to_ms(row.get("offer_deadline")),
        "donorId": str(row["donor_id"]),
        "donorName": row.get("donor_name") or "",
        "donorOrganization": row.get("donor_org") or "",
        "ngoId": str(row["ngo_id"]),
        "ngoName": row.get("ngo_name") or "",
        "ngoOrganization": row.get("ngo_org") or "",
        "status": row.get("status") or "pending",
        "message": row.get("message") or "",
        "createdAt": to_ms(row.get("created_at")),
        "updatedAt": to_ms(row.get("updated_at")),
    }


def get_logged_in_user(cursor):
    user_id = session.get("user_id")
    if not user_id:
        auth_header = request.headers.get("Authorization", "")
        if auth_header.startswith("Bearer "):
            raw_token = auth_header.split(" ", 1)[1].strip()
            try:
                payload = token_serializer.loads(raw_token, max_age=86400 * 7)
                user_id = payload.get("user_id")
            except (BadSignature, SignatureExpired):
                user_id = None

    if not user_id:
        return None

    cursor.execute(
        """
        SELECT id, role, name, organization, email, phone, area, status, status_note,
               volunteer_available, lat, lng, created_at
        FROM users
        WHERE id = %s
        """,
        (user_id,),
    )
    return cursor.fetchone()


@app.get("/api/health")
def health():
    connection = None
    cursor = None
    try:
        connection = get_db_connection()
        cursor = connection.cursor()
        cursor.execute("SELECT 1")
        cursor.fetchone()
        return jsonify({
            "ok": True,
            "message": "Connected to SQLite successfully",
            "database": "SQLite",
        })
    except Exception as error:
        return jsonify({"ok": False, "message": "Database connection failed", "error": str(error)}), 500
    finally:
        if cursor:
            cursor.close()
        if connection and connection.is_connected():
            connection.close()


@app.post("/api/chat")
def chat():
    api_key = os.getenv("GEMINI_API_KEY", "").strip()
    if not api_key:
        return jsonify({"ok": False, "message": "AI chat is not configured. Set GEMINI_API_KEY on the backend."}), 503

    if request.content_length and request.content_length > 32 * 1024:
        return jsonify({"ok": False, "message": "The chat request is too large."}), 413

    data = request.get_json(silent=True) or {}
    if not isinstance(data, dict):
        return jsonify({"ok": False, "message": "The chat request must be a JSON object."}), 400
    raw_messages = data.get("messages")
    if not isinstance(raw_messages, list) or not raw_messages or len(raw_messages) > 12:
        return jsonify({"ok": False, "message": "Send between 1 and 12 chat messages."}), 400

    messages = []
    for message in raw_messages:
        if not isinstance(message, dict):
            return jsonify({"ok": False, "message": "Each chat message must include a role and text."}), 400
        role = message.get("role")
        text = message.get("text")
        if role not in ("user", "assistant") or not isinstance(text, str) or not text.strip() or len(text) > 2000:
            return jsonify({"ok": False, "message": "Chat messages must have a valid role and contain 1 to 2000 characters."}), 400
        messages.append({
            "role": "user" if role == "user" else "model",
            "parts": [{"text": text.strip()}],
        })

    if messages[-1]["role"] != "user":
        return jsonify({"ok": False, "message": "The latest chat message must be from the user."}), 400

    role_context = "visitor"
    connection = None
    cursor = None
    try:
        connection = get_db_connection()
        cursor = connection.cursor(dictionary=True)
        current_user = get_logged_in_user(cursor)
        if current_user:
            role_context = current_user["role"]
    except Exception:
        app.logger.exception("Could not load optional chat role context")
    finally:
        if cursor:
            cursor.close()
        if connection and connection.is_connected():
            connection.close()

    model = os.getenv("GEMINI_MODEL", "gemini-2.5-flash").strip() or "gemini-2.5-flash"
    url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
    payload = {
        "systemInstruction": {
            "parts": [{
                "text": (
                    "You are Sajha Plate's helpful AI assistant. Answer general questions clearly and "
                    "help users understand this surplus-food coordination platform: donors post surplus "
                    "food, verified NGOs request pickups, donors approve requests and share pickup details, "
                    "and both parties confirm handover. Adapt practical guidance for the signed-in role "
                    f"({role_context}) without claiming access to private app records. Reply in English or "
                    "Hindi to match the user's language. Be honest when you do not know something. You "
                    "cannot see live offers, user accounts, or private app data. For food safety, give "
                    "cautious general information and direct users to local food-safety authorities; "
                    "never certify that a specific food item is safe."
                )
            }]
        },
        "contents": messages,
        "generationConfig": {"maxOutputTokens": 512, "temperature": 0.6},
    }
    upstream_request = urllib.request.Request(
        url,
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json", "x-goog-api-key": api_key},
        method="POST",
    )

    try:
        with urllib.request.urlopen(upstream_request, timeout=30) as response:
            result = json.loads(response.read().decode("utf-8"))
        answer = result["candidates"][0]["content"]["parts"][0]["text"].strip()
        if not answer:
            raise ValueError("Gemini returned an empty response.")
        return jsonify({"ok": True, "answer": answer})
    except (urllib.error.URLError, TimeoutError, KeyError, IndexError, TypeError, ValueError, AttributeError):
        app.logger.exception("Gemini chat request failed")
        return jsonify({"ok": False, "message": "The AI assistant could not respond. Please try again."}), 502


@app.post("/api/food-assistant/analyze-photo")
def analyze_food_photo():
    connection = None
    cursor = None
    try:
        connection = get_db_connection()
        cursor = connection.cursor(dictionary=True)
        me = get_logged_in_user(cursor)
        if not me or me["role"] != "donor" or me["status"] != "verified":
            return jsonify({"ok": False, "message": "A verified donor account is required."}), 403
    finally:
        if cursor:
            cursor.close()
        if connection and connection.is_connected():
            connection.close()

    api_key = os.getenv("GEMINI_API_KEY", "").strip()
    if not api_key:
        return jsonify({"ok": False, "message": "Photo assistance is unavailable because Gemini is not configured."}), 503
    data = request.get_json(silent=True) or {}
    try:
        photo = validated_image_data(data.get("photo"))
    except ValueError as error:
        return jsonify({"ok": False, "message": str(error)}), 400
    if not photo:
        return jsonify({"ok": False, "message": "Upload a food photo to request optional suggestions."}), 400
    match = re.fullmatch(r"data:image/(jpeg|png|webp);base64,([A-Za-z0-9+/]+={0,2})", photo)
    if not match:
        return jsonify({"ok": False, "message": "The uploaded image data is invalid."}), 400

    model = os.getenv("GEMINI_MODEL", "gemini-2.5-flash").strip() or "gemini-2.5-flash"
    url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
    payload = {
        "contents": [{
            "role": "user",
            "parts": [
                {
                    "text": (
                        "Look at this food donation photo and return a short, clearly tentative listing "
                        "suggestion: likely food title, broad category from Cooked meal/Rice & grains/"
                        "Vegetables/Fruits/Bakery/Dairy/Beverages/Packaged/Other, and visible serving "
                        "estimate only if reasonably inferable. Mention uncertainty. Do not judge hygiene, "
                        "freshness, allergens, or food safety, and do not claim the food is safe."
                    )
                },
                {"inline_data": {"mime_type": f"image/{match.group(1)}", "data": match.group(2)}},
            ],
        }],
        "generationConfig": {"maxOutputTokens": 256, "temperature": 0.2},
    }
    upstream_request = urllib.request.Request(
        url,
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json", "x-goog-api-key": api_key},
        method="POST",
    )
    try:
        with urllib.request.urlopen(upstream_request, timeout=30) as response:
            result = json.loads(response.read().decode("utf-8"))
        suggestion = result["candidates"][0]["content"]["parts"][0]["text"].strip()
        if not suggestion:
            raise ValueError("Gemini returned an empty suggestion.")
        return jsonify({
            "ok": True,
            "suggestion": suggestion,
            "notice": "AI suggestions may be inaccurate and do not assess freshness, hygiene, allergens, or food safety. Verify all details yourself.",
        })
    except (urllib.error.URLError, TimeoutError, KeyError, IndexError, TypeError, ValueError, AttributeError):
        app.logger.exception("Gemini food photo assistance failed")
        return jsonify({"ok": False, "message": "Photo suggestions could not be generated. Please try again."}), 502


@app.post("/api/register")
def register():
    data = request.get_json(silent=True) or {}
    role = str(data.get("role", "")).strip().lower()
    name = str(data.get("name", data.get("full_name", ""))).strip()
    organization = str(data.get("organization", data.get("organization_name", ""))).strip()
    email = str(data.get("email", "")).strip().lower()
    phone = str(data.get("phone", "")).strip()
    area = str(data.get("area", data.get("city", ""))).strip()
    password = str(data.get("password", ""))
    lat = data.get("lat")
    lng = data.get("lng")

    if role not in ("donor", "ngo", "volunteer"):
        return jsonify({"ok": False, "message": "Role must be donor, NGO, or volunteer."}), 400
    if role == "volunteer" and not organization:
        organization = "Independent Volunteer"
    if not all([name, organization, email, phone, area, password]):
        return jsonify({"ok": False, "message": "All fields are required."}), 400
    if not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", email) or len(email) > 254:
        return jsonify({"ok": False, "message": "Enter a valid email address."}), 400
    if len(name) > 120 or len(organization) > 180 or len(phone) > 32 or len(area) > 100:
        return jsonify({"ok": False, "message": "One or more profile fields are too long."}), 400
    if len(password) < 8 or len(password) > 128:
        return jsonify({"ok": False, "message": "Password must be between 8 and 128 characters long."}), 400
    try:
        lat = float(lat) if lat is not None else None
        lng = float(lng) if lng is not None else None
    except (TypeError, ValueError):
        return jsonify({"ok": False, "message": "Coordinates must be valid numbers."}), 400
    if (
        (lat is not None and (not math.isfinite(lat) or not -90 <= lat <= 90))
        or (lng is not None and (not math.isfinite(lng) or not -180 <= lng <= 180))
        or ((lat is None) != (lng is None))
    ):
        return jsonify({"ok": False, "message": "Provide both valid latitude and longitude values."}), 400

    connection = None
    cursor = None
    try:
        connection = get_db_connection()
        cursor = connection.cursor()
        password_hash = generate_password_hash(password)
        cursor.execute(
            """
            INSERT INTO users
                (role, name, organization, email, phone, area, password_hash, status, lat, lng)
            VALUES
                (%s, %s, %s, %s, %s, %s, %s, 'pending', %s, %s)
            """,
            (role, name, organization, email, phone, area, password_hash, lat, lng),
        )
        connection.commit()
        return jsonify({
            "ok": True,
            "message": "Registration submitted successfully. Pending admin verification.",
            "status": "pending",
        }), 201
    except IntegrityError:
        return jsonify({"ok": False, "message": "An account with this email already exists."}), 409
    except Exception as error:
        return jsonify({"ok": False, "message": str(error)}), 500
    finally:
        if cursor:
            cursor.close()
        if connection and connection.is_connected():
            connection.close()


@app.post("/api/login")
def login():
    data = request.get_json(silent=True) or {}
    email = str(data.get("email", "")).strip().lower()
    password = str(data.get("password", ""))

    if not email or not password:
        return jsonify({"ok": False, "message": "Email and password are required."}), 400

    connection = None
    cursor = None
    try:
        connection = get_db_connection()
        cursor = connection.cursor(dictionary=True)
        cursor.execute(
            """
            SELECT id, role, name, organization, email, phone, area,
                   password_hash, status, status_note, volunteer_available, lat, lng, created_at
            FROM users
            WHERE email = %s
            """,
            (email,),
        )
        user = cursor.fetchone()

        if not user or not check_password_hash(user["password_hash"], password):
            return jsonify({"ok": False, "message": "Invalid email or password."}), 401

        if user["status"] == "rejected":
            reason = f" Reason: {user['status_note']}" if user.get("status_note") else ""
            return jsonify({"ok": False, "message": f"Your account verification request was rejected.{reason}"}), 403

        session.clear()
        session["user_id"] = user["id"]
        token = token_serializer.dumps({"user_id": user["id"]})

        return jsonify({
            "ok": True,
            "message": "Login successful.",
            "token": token,
            "user": serialize_user(user),
        })
    except Exception as error:
        return jsonify({"ok": False, "message": str(error)}), 500
    finally:
        if cursor:
            cursor.close()
        if connection and connection.is_connected():
            connection.close()


@app.get("/api/me")
def current_user():
    connection = None
    cursor = None
    try:
        connection = get_db_connection()
        cursor = connection.cursor(dictionary=True)
        user = get_logged_in_user(cursor)
        if not user:
            session.clear()
            return jsonify({"ok": False, "message": "Not authenticated."}), 401
        return jsonify({"ok": True, "user": serialize_user(user)})
    except Exception as error:
        return jsonify({"ok": False, "message": str(error)}), 500
    finally:
        if cursor:
            cursor.close()
        if connection and connection.is_connected():
            connection.close()


@app.post("/api/logout")
def logout():
    session.clear()
    return jsonify({"ok": True, "message": "Logged out successfully."})


@app.get("/api/offers")
def list_offers():
    connection = None
    cursor = None
    try:
        connection = get_db_connection()
        cursor = connection.cursor(dictionary=True)
        me = get_logged_in_user(cursor)

        approved_offer_ids = set()
        if me and me["role"] == "ngo":
            cursor.execute(
                """
                SELECT offer_id FROM pickup_requests
                WHERE ngo_id = %s AND status IN (
                    'approved', 'volunteer_assigned', 'ready_for_pickup', 'picked_up', 'handover', 'completed'
                )
                """,
                (me["id"],),
            )
            approved_offer_ids = {row["offer_id"] for row in cursor.fetchall()}

        cursor.execute(
            """
            SELECT fo.*, u.name AS donor_name, u.organization AS donor_org, u.phone AS donor_phone
            FROM food_offers fo
            JOIN users u ON u.id = fo.donor_id
            ORDER BY fo.id DESC
            """
        )
        rows = cursor.fetchall()
        result = []
        for r in rows:
            can_see_addr = bool(
                me and (
                    me["role"] == "admin"
                    or int(r["donor_id"]) == int(me["id"])
                    or r["id"] in approved_offer_ids
                )
            )
            result.append(serialize_offer(r, include_exact_address=can_see_addr))

        return jsonify({"ok": True, "offers": result})
    except Exception as error:
        return jsonify({"ok": False, "message": str(error)}), 500
    finally:
        if cursor:
            cursor.close()
        if connection and connection.is_connected():
            connection.close()


@app.get("/api/offers/<int:offer_id>/recommendations")
@app.get("/api/matching/offers/<int:offer_id>")
@app.get("/api/matching/recommendations/<int:offer_id>")
def offer_recommendations(offer_id):
    connection = None
    cursor = None
    try:
        connection = get_db_connection()
        cursor = connection.cursor(dictionary=True)
        me = get_logged_in_user(cursor)
        if not me:
            return jsonify({"ok": False, "message": "Authentication is required."}), 401
        if me["role"] not in ("donor", "admin"):
            return jsonify({"ok": False, "message": "Donor access is required."}), 403

        cursor.execute("SELECT * FROM food_offers WHERE id = %s", (offer_id,))
        offer_row = cursor.fetchone()
        if not offer_row or (me["role"] == "donor" and int(offer_row["donor_id"]) != int(me["id"])):
            return jsonify({"ok": False, "message": "Food offer not found."}), 404
        if offer_row.get("status") != "available":
            return jsonify({"ok": False, "message": "This food offer is no longer available for matching."}), 409

        deadline = to_ms(
            offer_row.get("pickup_deadline") or offer_row.get("expires_at") or offer_row.get("deadline")
        )
        now_ms = int(datetime.now().timestamp() * 1000)
        if deadline is None or deadline < now_ms:
            return jsonify({"ok": False, "message": "This food offer has no valid upcoming pickup deadline."}), 409

        cursor.execute(
            """
            SELECT id, name, organization, area, lat, lng
            FROM users WHERE role = 'ngo' AND status = 'verified'
            """
        )
        ngos = cursor.fetchall()
        cursor.execute(
            """
            SELECT fn.id, fn.ngo_id, fn.category, fn.min_quantity, fn.max_quantity,
                   fn.unit, fn.needed_by, fn.area, fn.notes
            FROM food_needs fn
            JOIN users u ON u.id = fn.ngo_id
            WHERE fn.status = 'open' AND u.role = 'ngo' AND u.status = 'verified'
            """
        )
        all_needs = cursor.fetchall()
        cursor.execute(
            """
            SELECT ngo_id, COUNT(*) AS active_count
            FROM pickup_requests
            WHERE status IN (
                'pending', 'approved', 'volunteer_assigned', 'ready_for_pickup',
                'picked_up', 'handover'
            )
            GROUP BY ngo_id
            """
        )
        active_pickups = {int(row["ngo_id"]): int(row["active_count"]) for row in cursor.fetchall()}
        cursor.execute(
            """
            SELECT ngo_id FROM pickup_requests
            WHERE offer_id = %s AND status IN (
                'pending', 'approved', 'volunteer_assigned', 'ready_for_pickup',
                'picked_up', 'handover'
            )
            """,
            (offer_id,),
        )
        requested_ngo_ids = {int(row["ngo_id"]) for row in cursor.fetchall()}
        cursor.execute(
            """
            SELECT ngo_id, status FROM pickup_invitations
            WHERE offer_id = %s
            ORDER BY id DESC
            """,
            (offer_id,),
        )
        invitation_statuses = {}
        for row in cursor.fetchall():
            invitation_statuses.setdefault(int(row["ngo_id"]), row["status"])

        offer = {
            "category": offer_row.get("category") or "Cooked meal",
            "quantity": offer_row.get("quantity"),
            "unit": offer_row.get("unit"),
            "servings": offer_row.get("servings"),
            "ready_at_ms": to_ms(offer_row.get("ready_at") or offer_row.get("ready_time")),
            "area": offer_row.get("area") or "",
            "lat": offer_row.get("lat"),
            "lng": offer_row.get("lng"),
            "pickup_deadline_ms": deadline,
        }
        recommendations = []
        for ngo in ngos:
            ngo_id = int(ngo["id"])
            if ngo_id in requested_ngo_ids:
                continue
            ngo_needs = [
                {
                    **need,
                    "needed_by_ms": to_ms(need.get("needed_by")),
                }
                for need in all_needs
                if int(need["ngo_id"]) == ngo_id
            ]
            match = rank_ngo_for_offer(
                offer,
                ngo,
                ngo_needs,
                now_ms,
                active_pickup_count=active_pickups.get(ngo_id, 0),
            )
            requirements = [
                {
                    "id": str(need["id"]),
                    "category": need["category"],
                    "minQuantity": float(need["min_quantity"]),
                    "maxQuantity": float(need["max_quantity"]),
                    "unit": need["unit"],
                    "neededBy": to_ms(need.get("needed_by")),
                    "area": need["area"],
                    "notes": need["notes"] or "",
                }
                for need in ngo_needs
            ]
            recommendations.append({
                "ngoId": str(ngo_id),
                "ngoName": ngo["name"],
                "organization": ngo["organization"],
                "area": ngo["area"],
                "verified": True,
                "lat": float(ngo["lat"]) if ngo.get("lat") is not None else None,
                "lng": float(ngo["lng"]) if ngo.get("lng") is not None else None,
                "activePickupCount": active_pickups.get(ngo_id, 0),
                "invitationStatus": invitation_statuses.get(ngo_id),
                "requirements": requirements,
                **match,
            })
        recommendations.sort(key=lambda item: (-item["score"], item["organization"].casefold()))
        safe_offer = {
            "id": str(offer_row["id"]),
            "title": offer_row.get("title") or "Surplus Food",
            "category": offer.get("category"),
            "quantity": float(offer["quantity"]) if offer.get("quantity") is not None else None,
            "unit": offer.get("unit"),
            "servings": int(offer["servings"]) if offer.get("servings") is not None else None,
            "area": offer.get("area"),
            "lat": float(offer["lat"]) if offer.get("lat") is not None else None,
            "lng": float(offer["lng"]) if offer.get("lng") is not None else None,
            "readyAt": offer["ready_at_ms"],
            "pickupDeadline": deadline,
        }
        return jsonify({
            "ok": True,
            "offer": safe_offer,
            "recommendations": recommendations[:10],
            "weights": MATCH_WEIGHTS,
            "notice": "Recommendations are suggestions only. Donors must review and approve every pickup request.",
        })
    except Exception as error:
        app.logger.exception("Failed to rank NGO recommendations for offer %s", offer_id)
        return jsonify({"ok": False, "message": "Could not load recommendations."}), 500
    finally:
        if cursor:
            cursor.close()
        if connection and connection.is_connected():
            connection.close()


@app.get("/api/matching/invitations")
def list_matching_invitations():
    connection = None
    cursor = None
    try:
        connection = get_db_connection()
        cursor = connection.cursor(dictionary=True)
        me = get_logged_in_user(cursor)
        if not me:
            return jsonify({"ok": False, "message": "Authentication is required."}), 401
        if me["role"] not in ("donor", "ngo"):
            return jsonify({"ok": False, "message": "Donor or NGO access is required."}), 403
        if me["status"] != "verified":
            return jsonify({"ok": False, "message": "A verified account is required."}), 403

        actor_column = "ngo_id" if me["role"] == "ngo" else "donor_id"
        cursor.execute(
            f"""
            SELECT pi.id, pi.offer_id, pi.donor_id, pi.ngo_id, pi.status, pi.message,
                   pi.created_at, pi.updated_at, fo.title AS offer_title,
                   fo.category AS offer_category, fo.quantity AS offer_quantity,
                   fo.unit AS offer_unit, fo.servings AS offer_servings,
                   fo.area AS offer_area, fo.pickup_deadline AS offer_deadline,
                   fo.status AS offer_status,
                   donor.name AS donor_name, donor.organization AS donor_org,
                   ngo.name AS ngo_name, ngo.organization AS ngo_org
            FROM pickup_invitations pi
            JOIN food_offers fo ON fo.id = pi.offer_id
            JOIN users donor ON donor.id = pi.donor_id
            JOIN users ngo ON ngo.id = pi.ngo_id
            WHERE pi.{actor_column} = %s
            ORDER BY pi.created_at DESC
            LIMIT 100
            """,
            (me["id"],),
        )
        invitation_rows = cursor.fetchall()
        now_ms = int(datetime.now().timestamp() * 1000)
        for row in invitation_rows:
            deadline = to_ms(row.get("offer_deadline"))
            if (
                row["status"] == "pending"
                and (row.get("offer_status") != "available" or deadline is None or deadline < now_ms)
            ):
                cursor.execute(
                    "UPDATE pickup_invitations SET status = 'expired', updated_at = CURRENT_TIMESTAMP WHERE id = %s",
                    (row["id"],),
                )
                row["status"] = "expired"
        connection.commit()
        return jsonify({
            "ok": True,
            "invitations": [serialize_pickup_invitation(row) for row in invitation_rows],
        })
    except Exception:
        app.logger.exception("Failed to load pickup invitations")
        return jsonify({"ok": False, "message": "Could not load pickup invitations."}), 500
    finally:
        if cursor:
            cursor.close()
        if connection and connection.is_connected():
            connection.close()


@app.post("/api/matching/offers/<int:offer_id>/invitations")
def create_matching_invitation(offer_id):
    data = request.get_json(silent=True) or {}
    connection = None
    cursor = None
    try:
        connection = get_db_connection()
        cursor = connection.cursor(dictionary=True)
        me = get_logged_in_user(cursor)
        if not me:
            return jsonify({"ok": False, "message": "Authentication is required."}), 401
        if me["role"] != "donor":
            return jsonify({"ok": False, "message": "Only donors can invite an NGO to a food offer."}), 403
        if me["status"] != "verified":
            return jsonify({"ok": False, "message": "A verified donor account is required."}), 403

        try:
            ngo_id = int(data.get("ngoId"))
        except (TypeError, ValueError):
            return jsonify({"ok": False, "message": "Choose a valid NGO."}), 400
        message = str(data.get("message") or "").strip()
        if len(message) > 500:
            return jsonify({"ok": False, "message": "Invitation notes must be 500 characters or fewer."}), 400

        cursor.execute(
            "SELECT id, donor_id, status, pickup_deadline FROM food_offers WHERE id = %s",
            (offer_id,),
        )
        offer = cursor.fetchone()
        if not offer or int(offer["donor_id"]) != int(me["id"]):
            return jsonify({"ok": False, "message": "Food offer not found."}), 404
        if offer["status"] != "available":
            return jsonify({"ok": False, "message": "This food offer is no longer available for invitations."}), 409
        deadline = to_ms(offer.get("pickup_deadline"))
        if deadline is None or deadline < int(datetime.now().timestamp() * 1000):
            return jsonify({"ok": False, "message": "This food offer has no valid upcoming pickup deadline."}), 409

        cursor.execute("SELECT id FROM users WHERE id = %s AND role = 'ngo' AND status = 'verified'", (ngo_id,))
        if not cursor.fetchone():
            return jsonify({"ok": False, "message": "Only verified NGOs can receive pickup invitations."}), 404
        cursor.execute(
            """
            SELECT id FROM pickup_requests
            WHERE offer_id = %s AND ngo_id = %s
              AND status IN (
                  'pending', 'approved', 'volunteer_assigned', 'ready_for_pickup',
                  'picked_up', 'handover'
              )
            """,
            (offer_id, ngo_id),
        )
        if cursor.fetchone():
            return jsonify({"ok": False, "message": "This NGO already has an active pickup request for the offer."}), 409
        cursor.execute(
            "SELECT id FROM pickup_invitations WHERE offer_id = %s AND ngo_id = %s AND status = 'pending'",
            (offer_id, ngo_id),
        )
        if cursor.fetchone():
            return jsonify({"ok": False, "message": "A pickup invitation is already pending for this NGO."}), 409

        cursor.execute(
            """
            INSERT INTO pickup_invitations (offer_id, donor_id, ngo_id, message)
            VALUES (%s, %s, %s, %s)
            """,
            (offer_id, me["id"], ngo_id, message),
        )
        invitation_id = cursor.lastrowid
        create_notification(cursor, ngo_id, f"{me['organization']} invited your NGO to request a food pickup.", "info")
        connection.commit()
        return jsonify({
            "ok": True,
            "invitationId": str(invitation_id),
            "message": "Pickup invitation sent. The NGO must accept before a pickup request is created.",
        }), 201
    except Exception:
        app.logger.exception("Failed to create pickup invitation for offer %s", offer_id)
        return jsonify({"ok": False, "message": "Could not send pickup invitation."}), 500
    finally:
        if cursor:
            cursor.close()
        if connection and connection.is_connected():
            connection.close()


@app.patch("/api/matching/invitations/<int:invitation_id>")
def respond_to_matching_invitation(invitation_id):
    data = request.get_json(silent=True) or {}
    action = str(data.get("action") or "").strip().lower()
    if action not in ("accept", "decline"):
        return jsonify({"ok": False, "message": "Choose accept or decline."}), 400

    connection = None
    cursor = None
    try:
        connection = get_db_connection()
        cursor = connection.cursor(dictionary=True)
        me = get_logged_in_user(cursor)
        if not me:
            return jsonify({"ok": False, "message": "Authentication is required."}), 401
        if me["role"] != "ngo":
            return jsonify({"ok": False, "message": "Only the invited NGO can respond."}), 403
        if me["status"] != "verified":
            return jsonify({"ok": False, "message": "A verified NGO account is required."}), 403

        cursor.execute(
            """
            SELECT pi.*, fo.status AS offer_status, fo.pickup_deadline, fo.title AS offer_title,
                   donor.organization AS donor_org
            FROM pickup_invitations pi
            JOIN food_offers fo ON fo.id = pi.offer_id
            JOIN users donor ON donor.id = pi.donor_id
            WHERE pi.id = %s AND pi.ngo_id = %s
            """,
            (invitation_id, me["id"]),
        )
        invitation = cursor.fetchone()
        if not invitation:
            return jsonify({"ok": False, "message": "Pickup invitation not found."}), 404
        if invitation["status"] != "pending":
            return jsonify({"ok": False, "message": "This pickup invitation has already been answered."}), 409

        deadline = to_ms(invitation.get("pickup_deadline"))
        if (
            invitation.get("offer_status") != "available"
            or deadline is None
            or deadline < int(datetime.now().timestamp() * 1000)
        ):
            cursor.execute(
                "UPDATE pickup_invitations SET status = 'expired', updated_at = CURRENT_TIMESTAMP WHERE id = %s",
                (invitation_id,),
            )
            connection.commit()
            return jsonify({"ok": False, "message": "This offer is no longer available; the invitation has expired."}), 409

        if action == "decline":
            cursor.execute(
                "UPDATE pickup_invitations SET status = 'declined', updated_at = CURRENT_TIMESTAMP WHERE id = %s",
                (invitation_id,),
            )
            create_notification(
                cursor,
                invitation["donor_id"],
                f"{me['organization']} declined the pickup invitation for {invitation['offer_title']}.",
                "warning",
            )
            connection.commit()
            return jsonify({"ok": True, "message": "Pickup invitation declined."})

        cursor.execute(
            """
            SELECT id FROM pickup_requests
            WHERE offer_id = %s AND ngo_id = %s
              AND status IN (
                  'pending', 'approved', 'volunteer_assigned', 'ready_for_pickup',
                  'picked_up', 'handover'
              )
            """,
            (invitation["offer_id"], me["id"]),
        )
        if cursor.fetchone():
            cursor.execute(
                "UPDATE pickup_invitations SET status = 'expired', updated_at = CURRENT_TIMESTAMP WHERE id = %s",
                (invitation_id,),
            )
            connection.commit()
            return jsonify({"ok": False, "message": "An active pickup request already exists for this offer."}), 409

        cursor.execute(
            """
            INSERT INTO pickup_requests (offer_id, ngo_id, status, message)
            VALUES (%s, %s, 'pending', %s)
            """,
            (
                invitation["offer_id"],
                me["id"],
                invitation.get("message") or "Pickup request submitted after donor invitation.",
            ),
        )
        request_id = cursor.lastrowid
        record_pickup_event(cursor, request_id, me["id"], "pending", "Pickup request submitted after donor invitation")
        cursor.execute(
            "UPDATE pickup_invitations SET status = 'accepted', updated_at = CURRENT_TIMESTAMP WHERE id = %s",
            (invitation_id,),
        )
        create_notification(
            cursor,
            invitation["donor_id"],
            f"{me['organization']} accepted your pickup invitation. Review the pending request for {invitation['offer_title']}.",
            "info",
        )
        connection.commit()
        return jsonify({
            "ok": True,
            "requestId": str(request_id),
            "message": "Invitation accepted. A pending pickup request was sent to the donor for review.",
        })
    except Exception:
        app.logger.exception("Failed to respond to pickup invitation %s", invitation_id)
        if connection:
            connection.rollback()
        return jsonify({"ok": False, "message": "Could not update pickup invitation."}), 500
    finally:
        if cursor:
            cursor.close()
        if connection and connection.is_connected():
            connection.close()


@app.post("/api/offers")
def create_offer_api():
    data = request.get_json(silent=True) or {}
    connection = None
    cursor = None
    try:
        connection = get_db_connection()
        cursor = connection.cursor(dictionary=True)
        me = get_logged_in_user(cursor)
        if not me or me["role"] != "donor":
            return jsonify({"ok": False, "message": "Only donors can post surplus food offers."}), 403
        if me["status"] != "verified":
            return jsonify({"ok": False, "message": "Your account must be verified by an admin before posting offers."}), 403

        title = str(data.get("title", "")).strip()
        category = str(data.get("category", "Cooked meal")).strip()
        quantity = float(data.get("quantity") or 0)
        unit = str(data.get("unit", "kg")).strip()
        servings = int(data.get("servings") or 10)
        ready_dt = ms_to_dt(data.get("readyAt"), 0)
        deadline_dt = ms_to_dt(data.get("pickupDeadline"), 6)
        area = str(data.get("area") or me["area"] or "Gomti Nagar").strip()
        address = str(data.get("address", "")).strip()
        storage = str(data.get("storage", "")).strip()
        allergens = str(data.get("allergens", "None declared")).strip()
        photo = validated_image_data(data.get("photo"))
        lat, lng = parse_coordinates(data.get("lat"), data.get("lng"))

        if (
            not title or len(title) > 140 or not category or len(category) > 80
            or not unit or len(unit) > 30 or not area or len(area) > 100
            or not address or len(address) > 500
            or not math.isfinite(quantity) or quantity <= 0 or quantity > 100000
            or servings < 0 or servings > 1000000
            or ready_dt > deadline_dt
        ):
            return jsonify({"ok": False, "message": "Enter a valid title, category, quantity, unit, pickup location, and deadline."}), 400

        fo_cols = sqlite_table_columns(cursor, "food_offers")
        insert_map = {
            "donor_id": me["id"],
            "title": title,
            "category": category,
            "quantity": quantity,
            "unit": unit,
            "area": area,
            "status": "available",
        }
        if "servings" in fo_cols:
            insert_map["servings"] = servings
        if "ready_at" in fo_cols:
            insert_map["ready_at"] = ready_dt
        elif "ready_time" in fo_cols:
            insert_map["ready_time"] = ready_dt
        if "pickup_deadline" in fo_cols:
            insert_map["pickup_deadline"] = deadline_dt
        elif "expires_at" in fo_cols:
            insert_map["expires_at"] = deadline_dt
        if "address" in fo_cols:
            insert_map["address"] = address
        elif "pickup_address" in fo_cols:
            insert_map["pickup_address"] = address
        if "storage_instructions" in fo_cols:
            insert_map["storage_instructions"] = storage
        elif "storage" in fo_cols:
            insert_map["storage"] = storage
        elif "storage_notes" in fo_cols:
            insert_map["storage_notes"] = storage
        if "allergens" in fo_cols:
            insert_map["allergens"] = allergens
        if "photo_data" in fo_cols:
            insert_map["photo_data"] = photo
        if "lat" in fo_cols:
            insert_map["lat"] = lat
        if "lng" in fo_cols:
            insert_map["lng"] = lng

        col_names = ", ".join(insert_map.keys())
        placeholders = ", ".join(["%s"] * len(insert_map))
        cursor.execute(
            f"INSERT INTO food_offers ({col_names}) VALUES ({placeholders})",
            tuple(insert_map.values()),
        )
        offer_id = cursor.lastrowid
        connection.commit()
        return jsonify({
            "ok": True,
            "offerId": str(offer_id),
            "message": "Surplus food offer published successfully.",
        }), 201
    except ValueError as error:
        return jsonify({"ok": False, "message": str(error)}), 400
    except Exception as error:
        app.logger.exception("Failed to create food offer")
        return jsonify({"ok": False, "message": str(error)}), 500
    finally:
        if cursor:
            cursor.close()
        if connection and connection.is_connected():
            connection.close()


@app.put("/api/offers/<int:offer_id>")
def update_offer_api(offer_id):
    data = request.get_json(silent=True) or {}
    connection = None
    cursor = None
    try:
        connection = get_db_connection()
        cursor = connection.cursor(dictionary=True)
        me = get_logged_in_user(cursor)
        if not me or me["role"] != "donor":
            return jsonify({"ok": False, "message": "Unauthorized."}), 403

        fo_cols = sqlite_table_columns(cursor, "food_offers")
        updates = {
            "title": str(data.get("title", "")).strip(),
            "category": str(data.get("category", "Cooked meal")).strip(),
            "quantity": float(data.get("quantity") or 1),
            "unit": str(data.get("unit", "kg")).strip(),
            "area": str(data.get("area", me["area"])).strip(),
        }
        if "servings" in fo_cols:
            updates["servings"] = int(data.get("servings") or 10)
        if "ready_at" in fo_cols and data.get("readyAt"):
            updates["ready_at"] = ms_to_dt(data.get("readyAt"))
        if "pickup_deadline" in fo_cols and data.get("pickupDeadline"):
            updates["pickup_deadline"] = ms_to_dt(data.get("pickupDeadline"))
        if "address" in fo_cols:
            updates["address"] = str(data.get("address", "")).strip()
        elif "pickup_address" in fo_cols:
            updates["pickup_address"] = str(data.get("address", "")).strip()
        if "storage_instructions" in fo_cols:
            updates["storage_instructions"] = str(data.get("storage", "")).strip()
        elif "storage" in fo_cols:
            updates["storage"] = str(data.get("storage", "")).strip()
        elif "storage_notes" in fo_cols:
            updates["storage_notes"] = str(data.get("storage", "")).strip()
        if "allergens" in fo_cols:
            updates["allergens"] = str(data.get("allergens", "None declared")).strip()
        if "photo_data" in fo_cols and data.get("photo") is not None:
            updates["photo_data"] = validated_image_data(data.get("photo"))
        lat, lng = parse_coordinates(data.get("lat"), data.get("lng"))
        if "lat" in fo_cols:
            updates["lat"] = lat
        if "lng" in fo_cols:
            updates["lng"] = lng

        if (
            not updates["title"] or len(updates["title"]) > 140
            or not updates["category"] or len(updates["category"]) > 80
            or not updates["unit"] or len(updates["unit"]) > 30
            or not math.isfinite(updates["quantity"]) or updates["quantity"] <= 0
            or updates["quantity"] > 100000
        ):
            return jsonify({"ok": False, "message": "Enter a valid title, category, quantity, and unit."}), 400

        set_clause = ", ".join([f"{k} = %s" for k in updates.keys()])
        cursor.execute(
            f"UPDATE food_offers SET {set_clause} WHERE id = %s AND donor_id = %s",
            (*updates.values(), offer_id, me["id"]),
        )
        if cursor.rowcount != 1:
            return jsonify({"ok": False, "message": "Food offer not found."}), 404
        connection.commit()
        return jsonify({"ok": True, "message": "Food offer updated successfully."})
    except ValueError as error:
        return jsonify({"ok": False, "message": str(error)}), 400
    except Exception as error:
        return jsonify({"ok": False, "message": str(error)}), 500
    finally:
        if cursor:
            cursor.close()
        if connection and connection.is_connected():
            connection.close()


@app.patch("/api/offers/<int:offer_id>/cancel")
def cancel_offer_api(offer_id):
    connection = None
    cursor = None
    try:
        connection = get_db_connection()
        cursor = connection.cursor(dictionary=True)
        me = get_logged_in_user(cursor)
        if not me or me["role"] not in ("donor", "admin"):
            return jsonify({"ok": False, "message": "Donor or administrator access is required."}), 403

        if me["role"] == "admin":
            cursor.execute("UPDATE food_offers SET status = 'closed' WHERE id = %s", (offer_id,))
        else:
            cursor.execute(
                "UPDATE food_offers SET status = 'cancelled' WHERE id = %s AND donor_id = %s",
                (offer_id, me["id"]),
            )
        if cursor.rowcount != 1:
            return jsonify({"ok": False, "message": "Food offer not found."}), 404
        cursor.execute(
            """
            UPDATE pickup_invitations
            SET status = 'cancelled', updated_at = CURRENT_TIMESTAMP
            WHERE offer_id = %s AND status = 'pending'
            """,
            (offer_id,),
        )
        connection.commit()
        return jsonify({"ok": True, "message": "Food offer cancelled."})
    except Exception as error:
        return jsonify({"ok": False, "message": str(error)}), 500
    finally:
        if cursor:
            cursor.close()
        if connection and connection.is_connected():
            connection.close()


@app.get("/api/needs")
def list_needs():
    connection = None
    cursor = None
    try:
        connection = get_db_connection()
        cursor = connection.cursor(dictionary=True)
        cursor.execute(
            """
            SELECT fn.*, u.name AS ngo_name, u.organization AS ngo_org
            FROM food_needs fn
            JOIN users u ON u.id = fn.ngo_id
            ORDER BY fn.id DESC
            """
        )
        rows = cursor.fetchall()
        needs = []
        for r in rows:
            needs.append({
                "id": str(r["id"]),
                "ngoId": str(r["ngo_id"]),
                "ngoName": r.get("ngo_name") or "",
                "ngoOrg": r.get("ngo_org") or "",
                "category": r.get("category") or "Cooked meal",
                "minQty": float(r.get("min_quantity") or 1),
                "maxQty": float(r.get("max_quantity") or 10),
                "unit": r.get("unit") or "kg",
                "neededBy": to_ms(r.get("needed_by")),
                "area": r.get("area") or "Gomti Nagar",
                "notes": r.get("notes") or "",
                "status": r.get("status") or "open",
                "createdAt": to_ms(r.get("created_at")),
            })
        return jsonify({"ok": True, "needs": needs})
    except Exception as error:
        return jsonify({"ok": False, "message": str(error)}), 500
    finally:
        if cursor:
            cursor.close()
        if connection and connection.is_connected():
            connection.close()


@app.get("/api/needs/predictions")
def need_predictions():
    connection = None
    cursor = None
    try:
        connection = get_db_connection()
        cursor = connection.cursor(dictionary=True)
        me = get_logged_in_user(cursor)
        if not me or me["role"] != "ngo":
            return jsonify({"ok": False, "message": "NGO access is required."}), 403
        cursor.execute(
            """
            SELECT category, unit, max_quantity, created_at
            FROM food_needs WHERE ngo_id = %s
            ORDER BY created_at DESC
            LIMIT 500
            """,
            (me["id"],),
        )
        return jsonify({"ok": True, **forecast_monthly_need(cursor.fetchall())})
    except Exception:
        app.logger.exception("Failed to build NGO demand forecast")
        return jsonify({"ok": False, "message": "Could not build the demand forecast."}), 500
    finally:
        if cursor:
            cursor.close()
        if connection and connection.is_connected():
            connection.close()


@app.post("/api/needs")
def create_need_api():
    data = request.get_json(silent=True) or {}
    connection = None
    cursor = None
    try:
        connection = get_db_connection()
        cursor = connection.cursor(dictionary=True)
        me = get_logged_in_user(cursor)
        if not me or me["role"] != "ngo":
            return jsonify({"ok": False, "message": "Only NGOs can post food needs."}), 403
        if me["status"] != "verified":
            return jsonify({"ok": False, "message": "Your NGO account must be verified before posting food needs."}), 403

        category = str(data.get("category", "Cooked meal")).strip()
        unit = str(data.get("unit", "kg")).strip()
        area = str(data.get("area") or me["area"] or "Gomti Nagar").strip()
        notes = str(data.get("notes", "")).strip()
        min_quantity = float(data.get("minQty") or 1)
        max_quantity = float(data.get("maxQty") or 10)
        if (
            not category or len(category) > 80 or not unit or len(unit) > 30
            or not area or len(area) > 100 or len(notes) > 1000
            or not math.isfinite(min_quantity) or not math.isfinite(max_quantity)
            or min_quantity <= 0 or max_quantity < min_quantity or max_quantity > 100000
        ):
            return jsonify({"ok": False, "message": "Enter a valid need category, quantity range, unit, and area."}), 400
        needed_by = ms_to_dt(data.get("neededBy"), 24)

        cursor.execute(
            """
            INSERT INTO food_needs (ngo_id, category, min_quantity, max_quantity, unit, needed_by, area, notes, status)
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s, 'open')
            """,
            (
                me["id"],
                category,
                min_quantity,
                max_quantity,
                unit,
                needed_by,
                area,
                notes,
            ),
        )
        connection.commit()
        return jsonify({"ok": True, "message": "Food need published successfully."}), 201
    except ValueError as error:
        return jsonify({"ok": False, "message": str(error)}), 400
    except Exception as error:
        return jsonify({"ok": False, "message": str(error)}), 500
    finally:
        if cursor:
            cursor.close()
        if connection and connection.is_connected():
            connection.close()


@app.get("/api/requests")
def list_requests_api():
    connection = None
    cursor = None
    try:
        connection = get_db_connection()
        cursor = connection.cursor(dictionary=True)
        me = get_logged_in_user(cursor)
        if not me:
            return jsonify({"ok": False, "message": "Authentication required."}), 401

        where_sql = ""
        params = ()
        if me["role"] == "donor":
            where_sql = "WHERE fo.donor_id = %s"
            params = (me["id"],)
        elif me["role"] == "ngo":
            where_sql = "WHERE pr.ngo_id = %s"
            params = (me["id"],)
        elif me["role"] == "volunteer":
            where_sql = "WHERE pr.volunteer_id = %s"
            params = (me["id"],)

        cursor.execute(
            f"""
            SELECT pr.*,
                   ngo.name AS ngo_name, ngo.organization AS ngo_org, ngo.phone AS ngo_phone,
                   fo.title AS offer_title, fo.unit AS offer_unit, fo.donor_id AS offer_donor_id,
                   fo.area AS offer_area, fo.pickup_deadline AS offer_deadline,
                   donor.name AS donor_name, donor.organization AS donor_org,
                   dr.id AS dr_id
            FROM pickup_requests pr
            JOIN users ngo ON ngo.id = pr.ngo_id
            JOIN food_offers fo ON fo.id = pr.offer_id
            JOIN users donor ON donor.id = fo.donor_id
            LEFT JOIN donation_records dr ON dr.request_id = pr.id
            {where_sql}
            ORDER BY pr.id DESC
            """,
            params,
        )
        rows = cursor.fetchall()
        return jsonify({
            "ok": True,
            "requests": [
                serialize_request(r, include_pickup_code=me["role"] in ("donor", "admin"))
                for r in rows
            ],
        })
    except Exception as error:
        return jsonify({"ok": False, "message": str(error)}), 500
    finally:
        if cursor:
            cursor.close()
        if connection and connection.is_connected():
            connection.close()


@app.get("/api/requests/<int:req_id>/events")
def request_events_api(req_id):
    connection = None
    cursor = None
    try:
        connection = get_db_connection()
        cursor = connection.cursor(dictionary=True)
        me = get_logged_in_user(cursor)
        if not me:
            return jsonify({"ok": False, "message": "Authentication required."}), 401
        cursor.execute(
            """
            SELECT pr.ngo_id, pr.volunteer_id, fo.donor_id
            FROM pickup_requests pr JOIN food_offers fo ON fo.id = pr.offer_id
            WHERE pr.id = %s
            """,
            (req_id,),
        )
        participants = cursor.fetchone()
        if not participants:
            return jsonify({"ok": False, "message": "Pickup request not found."}), 404
        participant_ids = {
            int(participants["ngo_id"]),
            int(participants["donor_id"]),
            int(participants["volunteer_id"]) if participants.get("volunteer_id") is not None else -1,
        }
        if me["role"] != "admin" and int(me["id"]) not in participant_ids:
            return jsonify({"ok": False, "message": "You cannot view this pickup timeline."}), 403
        cursor.execute(
            """
            SELECT pe.id, pe.status, pe.note, pe.created_at, u.name AS actor_name
            FROM pickup_events pe LEFT JOIN users u ON u.id = pe.actor_id
            WHERE pe.request_id = %s ORDER BY pe.id ASC
            """,
            (req_id,),
        )
        events = [
            {
                "id": str(row["id"]),
                "status": row["status"],
                "note": row.get("note") or "",
                "actorName": row.get("actor_name") or "",
                "createdAt": to_ms(row.get("created_at")),
            }
            for row in cursor.fetchall()
        ]
        return jsonify({"ok": True, "events": events})
    except Exception:
        app.logger.exception("Failed to load pickup timeline for request %s", req_id)
        return jsonify({"ok": False, "message": "Could not load pickup timeline."}), 500
    finally:
        if cursor:
            cursor.close()
        if connection and connection.is_connected():
            connection.close()


@app.get("/api/notifications")
def list_notifications_api():
    connection = None
    cursor = None
    try:
        connection = get_db_connection()
        cursor = connection.cursor(dictionary=True)
        me = get_logged_in_user(cursor)
        if not me:
            return jsonify({"ok": False, "message": "Authentication required."}), 401
        cursor.execute(
            """
            SELECT id, message, kind, read_at, created_at
            FROM notifications WHERE user_id = %s
            ORDER BY id DESC LIMIT 50
            """,
            (me["id"],),
        )
        return jsonify({
            "ok": True,
            "notifications": [
                {
                    "id": str(row["id"]),
                    "userId": str(me["id"]),
                    "text": row["message"],
                    "kind": row["kind"],
                    "read": row["read_at"] is not None,
                    "createdAt": to_ms(row.get("created_at")),
                }
                for row in cursor.fetchall()
            ],
        })
    except Exception:
        app.logger.exception("Failed to load notifications")
        return jsonify({"ok": False, "message": "Could not load notifications."}), 500
    finally:
        if cursor:
            cursor.close()
        if connection and connection.is_connected():
            connection.close()


@app.patch("/api/notifications/read")
def mark_notifications_read_api():
    connection = None
    cursor = None
    try:
        connection = get_db_connection()
        cursor = connection.cursor(dictionary=True)
        me = get_logged_in_user(cursor)
        if not me:
            return jsonify({"ok": False, "message": "Authentication required."}), 401
        cursor.execute(
            "UPDATE notifications SET read_at = CURRENT_TIMESTAMP WHERE user_id = %s AND read_at IS NULL",
            (me["id"],),
        )
        connection.commit()
        return jsonify({"ok": True})
    except Exception:
        app.logger.exception("Failed to mark notifications as read")
        return jsonify({"ok": False, "message": "Could not update notifications."}), 500
    finally:
        if cursor:
            cursor.close()
        if connection and connection.is_connected():
            connection.close()


@app.delete("/api/notifications/<int:notification_id>")
def delete_notification_api(notification_id):
    connection = None
    cursor = None
    try:
        connection = get_db_connection()
        cursor = connection.cursor(dictionary=True)
        me = get_logged_in_user(cursor)
        if not me:
            return jsonify({"ok": False, "message": "Authentication required."}), 401
        cursor.execute(
            "DELETE FROM notifications WHERE id = %s AND user_id = %s",
            (notification_id, me["id"]),
        )
        if cursor.rowcount != 1:
            return jsonify({"ok": False, "message": "Notification not found."}), 404
        connection.commit()
        return jsonify({"ok": True})
    except Exception:
        app.logger.exception("Failed to dismiss notification %s", notification_id)
        return jsonify({"ok": False, "message": "Could not dismiss notification."}), 500
    finally:
        if cursor:
            cursor.close()
        if connection and connection.is_connected():
            connection.close()


@app.post("/api/requests")
def create_request_api():
    data = request.get_json(silent=True) or {}
    connection = None
    cursor = None
    try:
        connection = get_db_connection()
        cursor = connection.cursor(dictionary=True)
        me = get_logged_in_user(cursor)
        if not me or me["role"] != "ngo":
            return jsonify({"ok": False, "message": "Only NGOs can submit pickup requests."}), 403
        if me["status"] != "verified":
            return jsonify({"ok": False, "message": "Your NGO account must be verified before requesting food."}), 403

        offer_id = int(data.get("offerId") or 0)
        message = str(data.get("message", "")).strip()
        if len(message) > 1000:
            return jsonify({"ok": False, "message": "Pickup notes must be 1000 characters or fewer."}), 400

        cursor.execute(
            "SELECT id, donor_id, status, pickup_deadline FROM food_offers WHERE id = %s",
            (offer_id,),
        )
        offer = cursor.fetchone()
        if not offer or offer["status"] not in ("available", "matched"):
            return jsonify({"ok": False, "message": "This food offer is no longer available."}), 400
        if int(offer["donor_id"]) == int(me["id"]):
            return jsonify({"ok": False, "message": "You cannot request your own offer."}), 400
        deadline = to_ms(offer.get("pickup_deadline"))
        if deadline and deadline < int(datetime.now().timestamp() * 1000):
            return jsonify({"ok": False, "message": "The pickup deadline for this offer has passed."}), 400

        cursor.execute(
            """
            SELECT id FROM pickup_requests
            WHERE offer_id = %s AND ngo_id = %s
              AND status IN ('pending', 'approved', 'volunteer_assigned', 'ready_for_pickup', 'picked_up', 'handover')
            """,
            (offer_id, me["id"]),
        )
        if cursor.fetchone():
            return jsonify({"ok": False, "message": "You already have an active pickup request for this offer."}), 409

        pr_cols = sqlite_table_columns(cursor, "pickup_requests")
        insert_map = {
            "offer_id": offer_id,
            "ngo_id": me["id"],
            "status": "pending",
        }
        if "donor_id" in pr_cols:
            insert_map["donor_id"] = offer["donor_id"]
        if "message" in pr_cols:
            insert_map["message"] = message

        col_names = ", ".join(insert_map.keys())
        placeholders = ", ".join(["%s"] * len(insert_map))
        cursor.execute(
            f"INSERT INTO pickup_requests ({col_names}) VALUES ({placeholders})",
            tuple(insert_map.values()),
        )
        request_id = cursor.lastrowid
        record_pickup_event(cursor, request_id, me["id"], "pending", "Pickup request submitted")
        cursor.execute(
            """
            UPDATE pickup_invitations
            SET status = 'accepted', updated_at = CURRENT_TIMESTAMP
            WHERE offer_id = %s AND ngo_id = %s AND status = 'pending'
            """,
            (offer_id, me["id"]),
        )
        create_notification(cursor, offer["donor_id"], f"{me['organization']} requested your food offer.", "info")
        connection.commit()
        return jsonify({"ok": True, "message": "Pickup request sent to the donor."}), 201
    except ValueError as error:
        return jsonify({"ok": False, "message": str(error)}), 400
    except Exception as error:
        return jsonify({"ok": False, "message": str(error)}), 500
    finally:
        if cursor:
            cursor.close()
        if connection and connection.is_connected():
            connection.close()


@app.get("/api/volunteer/tasks")
def volunteer_tasks():
    connection = None
    cursor = None
    try:
        connection = get_db_connection()
        cursor = connection.cursor(dictionary=True)
        me = get_logged_in_user(cursor)
        if not me or me["role"] != "volunteer":
            return jsonify({"ok": False, "message": "Volunteer access is required."}), 403
        if me["status"] != "verified":
            return jsonify({"ok": False, "message": "Your volunteer account must be verified before viewing tasks."}), 403
        cursor.execute(
            """
            SELECT pr.*,
                   ngo.name AS ngo_name, ngo.organization AS ngo_org, ngo.phone AS ngo_phone,
                   fo.title AS offer_title, fo.unit AS offer_unit, fo.area AS offer_area,
                   fo.pickup_deadline AS offer_deadline, fo.donor_id AS offer_donor_id,
                   fo.address AS offer_address, fo.lat AS offer_lat, fo.lng AS offer_lng,
                   donor.phone AS donor_phone,
                   donor.name AS donor_name, donor.organization AS donor_org,
                   dr.id AS dr_id
            FROM pickup_requests pr
            JOIN users ngo ON ngo.id = pr.ngo_id
            JOIN food_offers fo ON fo.id = pr.offer_id
            JOIN users donor ON donor.id = fo.donor_id
            LEFT JOIN donation_records dr ON dr.request_id = pr.id
            WHERE (
                pr.volunteer_id = %s
                OR (pr.volunteer_id IS NULL AND pr.status IN ('approved', 'ready_for_pickup'))
            )
            ORDER BY CASE WHEN pr.volunteer_id = %s THEN 0 ELSE 1 END, pr.id DESC
            LIMIT 100
            """,
            (me["id"], me["id"]),
        )
        tasks = []
        for row in cursor.fetchall():
            task = serialize_request(row, include_pickup_code=row.get("volunteer_id") == me["id"])
            task["assignedToMe"] = row.get("volunteer_id") == me["id"]
            if not task["assignedToMe"]:
                task["pickupCode"] = ""
                task["offerAddress"] = ""
                task["donorPhone"] = ""
                task["offerLat"] = None
                task["offerLng"] = None
            tasks.append(task)
        return jsonify({"ok": True, "available": bool(me.get("volunteer_available", 1)), "tasks": tasks})
    except Exception:
        app.logger.exception("Failed to load volunteer tasks")
        return jsonify({"ok": False, "message": "Could not load volunteer tasks."}), 500
    finally:
        if cursor:
            cursor.close()
        if connection and connection.is_connected():
            connection.close()


@app.patch("/api/volunteer/availability")
def set_volunteer_availability():
    data = request.get_json(silent=True) or {}
    available = data.get("available")
    if not isinstance(available, bool):
        return jsonify({"ok": False, "message": "Availability must be true or false."}), 400
    connection = None
    cursor = None
    try:
        connection = get_db_connection()
        cursor = connection.cursor(dictionary=True)
        me = get_logged_in_user(cursor)
        if not me or me["role"] != "volunteer":
            return jsonify({"ok": False, "message": "Volunteer access is required."}), 403
        cursor.execute("UPDATE users SET volunteer_available = %s WHERE id = %s", (int(available), me["id"]))
        connection.commit()
        return jsonify({"ok": True, "available": available})
    except Exception:
        app.logger.exception("Failed to update volunteer availability")
        return jsonify({"ok": False, "message": "Could not update availability."}), 500
    finally:
        if cursor:
            cursor.close()
        if connection and connection.is_connected():
            connection.close()


@app.patch("/api/requests/<int:req_id>/assign-volunteer")
def assign_volunteer(req_id):
    connection = None
    cursor = None
    try:
        connection = get_db_connection()
        cursor = connection.cursor(dictionary=True)
        me = get_logged_in_user(cursor)
        if not me or me["role"] != "volunteer" or me["status"] != "verified":
            return jsonify({"ok": False, "message": "A verified volunteer account is required."}), 403
        if not me.get("volunteer_available", 1):
            return jsonify({"ok": False, "message": "Set your availability to on before accepting a task."}), 409
        cursor.execute(
            """
            SELECT pr.id, pr.status, pr.ngo_id, fo.donor_id
            FROM pickup_requests pr JOIN food_offers fo ON fo.id = pr.offer_id
            WHERE pr.id = %s AND pr.volunteer_id IS NULL
              AND pr.status IN ('approved', 'ready_for_pickup')
            """,
            (req_id,),
        )
        row = cursor.fetchone()
        if not row:
            return jsonify({"ok": False, "message": "This pickup task is no longer available."}), 409
        next_status = "ready_for_pickup" if row["status"] == "ready_for_pickup" else "volunteer_assigned"
        cursor.execute(
            """
            UPDATE pickup_requests SET volunteer_id = %s, status = %s
            WHERE id = %s AND volunteer_id IS NULL AND status IN ('approved', 'ready_for_pickup')
            """,
            (me["id"], next_status, req_id),
        )
        if cursor.rowcount != 1:
            connection.rollback()
            return jsonify({"ok": False, "message": "Another volunteer accepted this task first."}), 409
        record_pickup_event(cursor, req_id, me["id"], next_status, "Volunteer accepted the pickup task")
        create_notification(cursor, row["donor_id"], f"{me['name']} accepted a pickup task.", "info")
        create_notification(cursor, row["ngo_id"], f"{me['name']} accepted your pickup task.", "info")
        connection.commit()
        return jsonify({"ok": True, "message": "Pickup task assigned to you.", "status": next_status})
    except Exception:
        app.logger.exception("Failed to assign volunteer to request %s", req_id)
        return jsonify({"ok": False, "message": "Could not accept this pickup task."}), 500
    finally:
        if cursor:
            cursor.close()
        if connection and connection.is_connected():
            connection.close()


@app.patch("/api/requests/<int:req_id>/volunteer-pickup")
def volunteer_confirm_pickup(req_id):
    data = request.get_json(silent=True) or {}
    entered_code = str(data.get("code", "")).strip().upper()
    connection = None
    cursor = None
    try:
        connection = get_db_connection()
        cursor = connection.cursor(dictionary=True)
        me = get_logged_in_user(cursor)
        if not me or me["role"] != "volunteer" or me["status"] != "verified":
            return jsonify({"ok": False, "message": "A verified volunteer account is required."}), 403
        cursor.execute(
            """
            SELECT pr.status, pr.pickup_code, pr.ngo_id, fo.donor_id
            FROM pickup_requests pr JOIN food_offers fo ON fo.id = pr.offer_id
            WHERE pr.id = %s AND pr.volunteer_id = %s
            """,
            (req_id, me["id"]),
        )
        row = cursor.fetchone()
        if not row:
            return jsonify({"ok": False, "message": "Assigned pickup task not found."}), 404
        expected_code = str(row.get("pickup_code") or "").strip().upper()
        if row["status"] != "ready_for_pickup":
            return jsonify({"ok": False, "message": "The donor must mark the food ready before collection."}), 409
        if not expected_code or not hmac.compare_digest(entered_code, expected_code):
            return jsonify({"ok": False, "message": "Pickup code does not match."}), 400
        cursor.execute(
            "UPDATE pickup_requests SET status = 'picked_up' WHERE id = %s AND volunteer_id = %s AND status = 'ready_for_pickup'",
            (req_id, me["id"]),
        )
        if cursor.rowcount != 1:
            connection.rollback()
            return jsonify({"ok": False, "message": "Pickup status changed. Refresh and try again."}), 409
        record_pickup_event(cursor, req_id, me["id"], "picked_up", "Volunteer confirmed collection with pickup code")
        create_notification(cursor, row["donor_id"], "Your food offer has been collected by the assigned volunteer.", "success")
        create_notification(cursor, row["ngo_id"], "The assigned volunteer confirmed collection.", "success")
        connection.commit()
        return jsonify({"ok": True, "message": "Collection confirmed."})
    except Exception:
        app.logger.exception("Failed to confirm volunteer pickup for request %s", req_id)
        return jsonify({"ok": False, "message": "Could not confirm this pickup."}), 500
    finally:
        if cursor:
            cursor.close()
        if connection and connection.is_connected():
            connection.close()


@app.patch("/api/requests/<int:req_id>/ready")
def mark_request_ready(req_id):
    connection = None
    cursor = None
    try:
        connection = get_db_connection()
        cursor = connection.cursor(dictionary=True)
        me = get_logged_in_user(cursor)
        if not me or me["role"] != "donor" or me["status"] != "verified":
            return jsonify({"ok": False, "message": "Only the donor can mark food ready."}), 403
        cursor.execute(
            """
            SELECT pr.status, pr.ngo_id, pr.volunteer_id, fo.donor_id
            FROM pickup_requests pr JOIN food_offers fo ON fo.id = pr.offer_id
            WHERE pr.id = %s
            """,
            (req_id,),
        )
        row = cursor.fetchone()
        if not row or int(row["donor_id"]) != int(me["id"]):
            return jsonify({"ok": False, "message": "Pickup request not found."}), 404
        if row["status"] not in ("approved", "volunteer_assigned"):
            return jsonify({"ok": False, "message": "This pickup cannot be marked ready in its current state."}), 409
        cursor.execute("UPDATE pickup_requests SET status = 'ready_for_pickup' WHERE id = %s", (req_id,))
        record_pickup_event(cursor, req_id, me["id"], "ready_for_pickup", "Donor marked food ready")
        create_notification(cursor, row["ngo_id"], "The donated food is ready for pickup.", "success")
        create_notification(cursor, row["volunteer_id"], "The food is ready for your assigned pickup.", "success")
        connection.commit()
        return jsonify({"ok": True, "message": "Food marked ready for pickup."})
    except Exception:
        app.logger.exception("Failed to mark request %s ready", req_id)
        return jsonify({"ok": False, "message": "Could not update pickup readiness."}), 500
    finally:
        if cursor:
            cursor.close()
        if connection and connection.is_connected():
            connection.close()


@app.patch("/api/requests/<int:req_id>/approve")
def approve_request_api(req_id):
    connection = None
    cursor = None
    try:
        connection = get_db_connection()
        cursor = connection.cursor(dictionary=True)
        me = get_logged_in_user(cursor)
        if not me or me["role"] != "donor" or me["status"] != "verified":
            return jsonify({"ok": False, "message": "Only the donor can approve pickup requests."}), 403

        cursor.execute(
            """
            SELECT pr.id, pr.offer_id, pr.ngo_id, pr.status, fo.donor_id
            FROM pickup_requests pr
            JOIN food_offers fo ON fo.id = pr.offer_id
            WHERE pr.id = %s
            """,
            (req_id,),
        )
        row = cursor.fetchone()
        if not row or int(row["donor_id"]) != int(me["id"]):
            return jsonify({"ok": False, "message": "Pickup request not found."}), 404
        if row["status"] != "pending":
            return jsonify({"ok": False, "message": "Only pending requests can be approved."}), 409
        cursor.execute(
            """
            SELECT id FROM pickup_requests
            WHERE offer_id = %s AND id != %s
              AND status IN ('approved', 'volunteer_assigned', 'ready_for_pickup', 'picked_up', 'handover')
            LIMIT 1
            """,
            (row["offer_id"], req_id),
        )
        if cursor.fetchone():
            return jsonify({"ok": False, "message": "Another pickup request for this offer is already approved."}), 409

        code = gen_code(6)
        cursor.execute(
            "UPDATE pickup_requests SET status = 'approved', pickup_code = %s WHERE id = %s",
            (code, req_id),
        )
        cursor.execute("UPDATE food_offers SET status = 'matched' WHERE id = %s", (row["offer_id"],))
        cursor.execute(
            """
            UPDATE pickup_invitations
            SET status = 'cancelled', updated_at = CURRENT_TIMESTAMP
            WHERE offer_id = %s AND status = 'pending'
            """,
            (row["offer_id"],),
        )
        record_pickup_event(cursor, req_id, me["id"], "approved", "Donor approved pickup request")
        create_notification(cursor, row["ngo_id"], "Your pickup request was approved.", "success")
        cursor.execute(
            "SELECT id, ngo_id FROM pickup_requests WHERE offer_id = %s AND id != %s AND status = 'pending'",
            (row["offer_id"], req_id),
        )
        other_requests = cursor.fetchall()
        cursor.execute(
            "UPDATE pickup_requests SET status = 'declined' WHERE offer_id = %s AND id != %s AND status = 'pending'",
            (row["offer_id"], req_id),
        )
        for other in other_requests:
            record_pickup_event(cursor, other["id"], me["id"], "declined", "Another NGO was approved for this offer")
            create_notification(cursor, other["ngo_id"], "Another NGO was approved for this food offer.", "warning")
        connection.commit()
        return jsonify({"ok": True, "pickupCode": code, "message": "Pickup request approved."})
    except Exception as error:
        return jsonify({"ok": False, "message": str(error)}), 500
    finally:
        if cursor:
            cursor.close()
        if connection and connection.is_connected():
            connection.close()


@app.patch("/api/requests/<int:req_id>/decline")
def decline_request_api(req_id):
    connection = None
    cursor = None
    try:
        connection = get_db_connection()
        cursor = connection.cursor(dictionary=True)
        me = get_logged_in_user(cursor)
        if not me or me["role"] != "donor":
            return jsonify({"ok": False, "message": "Unauthorized."}), 403

        cursor.execute(
            """
            SELECT pr.ngo_id, pr.status FROM pickup_requests pr
            JOIN food_offers fo ON fo.id = pr.offer_id
            WHERE pr.id = %s AND fo.donor_id = %s
            """,
            (req_id, me["id"]),
        )
        row = cursor.fetchone()
        if not row or row["status"] != "pending":
            return jsonify({"ok": False, "message": "Pending pickup request not found."}), 404
        cursor.execute("UPDATE pickup_requests SET status = 'declined' WHERE id = %s", (req_id,))
        record_pickup_event(cursor, req_id, me["id"], "declined", "Donor declined pickup request")
        create_notification(cursor, row["ngo_id"], "Your pickup request was declined.", "warning")
        connection.commit()
        return jsonify({"ok": True, "message": "Pickup request declined."})
    except Exception as error:
        return jsonify({"ok": False, "message": str(error)}), 500
    finally:
        if cursor:
            cursor.close()
        if connection and connection.is_connected():
            connection.close()


@app.patch("/api/requests/<int:req_id>/cancel")
def cancel_request_api(req_id):
    connection = None
    cursor = None
    try:
        connection = get_db_connection()
        cursor = connection.cursor(dictionary=True)
        me = get_logged_in_user(cursor)
        if not me or me["role"] != "ngo":
            return jsonify({"ok": False, "message": "Unauthorized."}), 403

        cursor.execute(
            "SELECT offer_id, status, volunteer_id FROM pickup_requests WHERE id = %s AND ngo_id = %s",
            (req_id, me["id"]),
        )
        row = cursor.fetchone()
        if not row:
            return jsonify({"ok": False, "message": "Pickup request not found."}), 404

        cursor.execute("UPDATE pickup_requests SET status = 'cancelled' WHERE id = %s", (req_id,))
        if row["status"] == "approved":
            cursor.execute("UPDATE food_offers SET status = 'available' WHERE id = %s", (row["offer_id"],))
        record_pickup_event(cursor, req_id, me["id"], "cancelled", "NGO cancelled pickup request")
        create_notification(cursor, row.get("volunteer_id"), "An assigned pickup task was cancelled.", "warning")
        connection.commit()
        return jsonify({"ok": True, "message": "Pickup request cancelled."})
    except Exception as error:
        return jsonify({"ok": False, "message": str(error)}), 500
    finally:
        if cursor:
            cursor.close()
        if connection and connection.is_connected():
            connection.close()


@app.patch("/api/requests/<int:req_id>/handover")
def submit_handover_api(req_id):
    data = request.get_json(silent=True) or {}
    connection = None
    cursor = None
    try:
        connection = get_db_connection()
        cursor = connection.cursor(dictionary=True)
        me = get_logged_in_user(cursor)
        if not me or me["role"] != "ngo" or me["status"] != "verified":
            return jsonify({"ok": False, "message": "Only the receiving NGO can submit handover details."}), 403

        cursor.execute("SELECT * FROM pickup_requests WHERE id = %s AND ngo_id = %s", (req_id, me["id"]))
        req_row = cursor.fetchone()
        if not req_row:
            return jsonify({"ok": False, "message": "Pickup request not found."}), 404
        if req_row["status"] not in ("approved", "ready_for_pickup", "picked_up"):
            return jsonify({"ok": False, "message": "This request is not ready for handover."}), 409
        if req_row.get("volunteer_id") is not None and req_row["status"] != "picked_up":
            return jsonify({"ok": False, "message": "The assigned volunteer must confirm collection first."}), 409

        entered_code = str(data.get("code", "")).strip().upper()
        expected_code = str(req_row.get("pickup_code") or "").strip().upper()
        if expected_code and not hmac.compare_digest(entered_code, expected_code):
            return jsonify({"ok": False, "message": "Pickup code does not match. Please verify the code shared by the donor."}), 400

        qty = float(data.get("qty") or 0)
        if not math.isfinite(qty) or qty <= 0 or qty > 100000:
            return jsonify({"ok": False, "message": "Actual collected quantity must be greater than zero."}), 400

        unit = str(data.get("unit", "kg")).strip()
        notes = str(data.get("notes", "")).strip()
        greeting = str(data.get("greeting", "")).strip()
        photo = validated_image_data(data.get("photo"))

        pr_cols = sqlite_table_columns(cursor, "pickup_requests")
        updates = {
            "status": "handover",
            "actual_qty": qty,
            "actual_unit": unit,
            "handover_notes": notes,
            "ngo_greeting": greeting,
            "proof_photo_data": photo,
        }
        if "actual_quantity" in pr_cols:
            updates["actual_quantity"] = qty

        set_sql = ", ".join([f"{k} = %s" for k in updates.keys()])
        cursor.execute(f"UPDATE pickup_requests SET {set_sql} WHERE id = %s", (*updates.values(), req_id))
        record_pickup_event(cursor, req_id, me["id"], "handover", "NGO submitted handover details")
        cursor.execute("SELECT donor_id FROM food_offers WHERE id = %s", (req_row["offer_id"],))
        offer_row = cursor.fetchone()
        create_notification(cursor, offer_row["donor_id"], "The NGO submitted handover details for your confirmation.", "success")
        connection.commit()
        return jsonify({"ok": True, "message": "Handover details, photo, and appreciation note submitted."})
    except ValueError as error:
        return jsonify({"ok": False, "message": str(error)}), 400
    except Exception as error:
        return jsonify({"ok": False, "message": str(error)}), 500
    finally:
        if cursor:
            cursor.close()
        if connection and connection.is_connected():
            connection.close()


@app.patch("/api/requests/<int:req_id>/complete")
def complete_request_api(req_id):
    connection = None
    cursor = None
    try:
        connection = get_db_connection()
        cursor = connection.cursor(dictionary=True)
        me = get_logged_in_user(cursor)
        if not me or me["role"] != "donor" or me["status"] != "verified":
            return jsonify({"ok": False, "message": "Only the donor can confirm handover completion."}), 403

        cursor.execute(
            """
            SELECT pr.*, fo.donor_id, fo.quantity AS offer_qty, fo.unit AS offer_unit, fo.servings AS offer_servings
            FROM pickup_requests pr
            JOIN food_offers fo ON fo.id = pr.offer_id
            WHERE pr.id = %s
            """,
            (req_id,),
        )
        row = cursor.fetchone()
        if not row or int(row["donor_id"]) != int(me["id"]):
            return jsonify({"ok": False, "message": "Pickup request not found."}), 404
        if row["status"] != "handover":
            return jsonify({"ok": False, "message": "The NGO must submit handover details before completion."}), 409

        rec_id = gen_record_id()
        now_dt = datetime.now()
        final_qty = float(row.get("actual_qty") or row.get("offer_qty") or 1)
        final_unit = row.get("actual_unit") or row.get("offer_unit") or "kg"
        servings = int(row.get("offer_servings") or 10)

        cursor.execute(
            """
            UPDATE pickup_requests
            SET status = 'completed', record_code = %s, completed_at = %s
            WHERE id = %s
            """,
            (rec_id, now_dt, req_id),
        )
        cursor.execute("UPDATE food_offers SET status = 'closed' WHERE id = %s", (row["offer_id"],))

        cursor.execute(
            """
            INSERT INTO donation_records
                (id, request_id, offer_id, donor_id, ngo_id, quantity, unit, servings, ngo_greeting, proof_photo_data)
            VALUES
                (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
            """,
            (
                rec_id,
                req_id,
                row["offer_id"],
                me["id"],
                row["ngo_id"],
                final_qty,
                final_unit,
                servings,
                row.get("ngo_greeting") or "",
                row.get("proof_photo_data"),
            ),
        )
        record_pickup_event(cursor, req_id, me["id"], "completed", "Donor confirmed completed donation")
        create_notification(cursor, row["ngo_id"], "The donor confirmed the donation as completed.", "success")
        create_notification(cursor, row.get("volunteer_id"), "Your pickup task is recorded as completed.", "success")
        connection.commit()
        return jsonify({
            "ok": True,
            "recordId": rec_id,
            "message": "Donation completed and appreciation certificate generated.",
        })
    except Exception as error:
        return jsonify({"ok": False, "message": str(error)}), 500
    finally:
        if cursor:
            cursor.close()
        if connection and connection.is_connected():
            connection.close()


@app.get("/api/records")
def list_records_api():
    connection = None
    cursor = None
    try:
        connection = get_db_connection()
        cursor = connection.cursor(dictionary=True)
        cursor.execute(
            """
            SELECT dr.*,
                   fo.title, fo.category, fo.servings AS offer_servings,
                   donor.name AS donor_name, donor.organization AS donor_org,
                   ngo.name AS ngo_name, ngo.organization AS ngo_org
            FROM donation_records dr
            JOIN food_offers fo ON fo.id = dr.offer_id
            JOIN users donor ON donor.id = dr.donor_id
            JOIN users ngo ON ngo.id = dr.ngo_id
            ORDER BY dr.completed_at DESC
            """
        )
        rows = cursor.fetchall()
        records = []
        for r in rows:
            records.append({
                "id": str(r["id"]),
                "offerId": str(r["offer_id"]),
                "donorId": str(r["donor_id"]),
                "donorOrg": r.get("donor_org") or "",
                "donorName": r.get("donor_name") or "",
                "ngoId": str(r["ngo_id"]),
                "ngoOrg": r.get("ngo_org") or "",
                "ngoName": r.get("ngo_name") or "",
                "quantity": float(r.get("quantity") or 0),
                "unit": r.get("unit") or "kg",
                "servings": int(r.get("servings") or r.get("offer_servings") or 10),
                "completedAt": to_ms(r.get("completed_at")),
                "title": r.get("title") or "Food Donation",
                "category": r.get("category") or "Cooked meal",
                "ngoGreeting": r.get("ngo_greeting") or "",
                "proofPhoto": r.get("proof_photo_data") or "",
            })
        return jsonify({"ok": True, "records": records})
    except Exception as error:
        return jsonify({"ok": False, "message": str(error)}), 500
    finally:
        if cursor:
            cursor.close()
        if connection and connection.is_connected():
            connection.close()


@app.get("/api/admin/overview")
def admin_overview():
    connection = None
    cursor = None
    try:
        connection = get_db_connection()
        cursor = connection.cursor(dictionary=True)
        me = get_logged_in_user(cursor)
        if not me or me["role"] != "admin":
            return jsonify({"ok": False, "message": "Administrator access required."}), 403

        cursor.execute(
            """
            SELECT u.id, u.role, u.name, u.organization, u.email, u.phone, u.area,
                   u.status, u.status_note, u.lat, u.lng, u.created_at,
                   (SELECT COUNT(*) FROM food_offers fo WHERE fo.donor_id = u.id) AS offers_count,
                   (SELECT COUNT(*) FROM pickup_requests pr
                     WHERE pr.ngo_id = u.id OR pr.volunteer_id = u.id
                        OR pr.offer_id IN (SELECT id FROM food_offers WHERE donor_id = u.id)
                   ) AS requests_count,
                   (SELECT COUNT(*) FROM donation_records dr
                     WHERE dr.donor_id = u.id OR dr.ngo_id = u.id
                   ) AS donations_count
            FROM users u
            WHERE u.role != 'admin'
            ORDER BY u.created_at DESC, u.id DESC
            """
        )
        users_rows = cursor.fetchall()

        cursor.execute(
            """
            SELECT fo.*, u.name AS donor_name, u.organization AS donor_org
            FROM food_offers fo
            JOIN users u ON u.id = fo.donor_id
            ORDER BY fo.id DESC
            LIMIT 50
            """
        )
        offers = [serialize_offer(r, include_exact_address=True) for r in cursor.fetchall()]

        cursor.execute(
            """
            SELECT pr.*,
                   ngo.name AS ngo_name, ngo.organization AS ngo_org,
                   fo.title AS offer_title, fo.unit AS offer_unit, fo.donor_id AS offer_donor_id,
                   donor.organization AS donor_org, donor.name AS donor_name,
                   dr.id AS dr_id
            FROM pickup_requests pr
            JOIN users ngo ON ngo.id = pr.ngo_id
            JOIN food_offers fo ON fo.id = pr.offer_id
            JOIN users donor ON donor.id = fo.donor_id
            LEFT JOIN donation_records dr ON dr.request_id = pr.id
            ORDER BY pr.id DESC
            LIMIT 50
            """
        )
        requests_list = [serialize_request(r, include_pickup_code=True) for r in cursor.fetchall()]

        cursor.execute("SELECT COUNT(*) AS total FROM food_needs")
        needs_count = int((cursor.fetchone() or {}).get("total") or 0)

        cursor.execute("SELECT COUNT(*) AS total FROM donation_records")
        records_count = int((cursor.fetchone() or {}).get("total") or 0)

        cursor.execute(
            """
            SELECT strftime('%Y-%m', completed_at) AS month, COUNT(*) AS donations
            FROM donation_records
            WHERE completed_at IS NOT NULL
            GROUP BY month ORDER BY month DESC LIMIT 12
            """
        )
        monthly = list(reversed(cursor.fetchall()))
        cursor.execute(
            """
            SELECT fo.category, COUNT(*) AS donations, SUM(dr.quantity) AS quantity
            FROM donation_records dr JOIN food_offers fo ON fo.id = dr.offer_id
            GROUP BY category ORDER BY donations DESC LIMIT 10
            """
        )
        categories = cursor.fetchall()

        return jsonify({
            "ok": True,
            "users": [serialize_user(u) for u in users_rows],
            "offers": offers,
            "requests": requests_list,
            "needsCount": needs_count,
            "recordsCount": records_count,
            "analytics": {
                "monthly": monthly,
                "categories": categories,
            },
        })
    except Exception as error:
        return jsonify({"ok": False, "message": str(error)}), 500
    finally:
        if cursor:
            cursor.close()
        if connection and connection.is_connected():
            connection.close()


@app.get("/api/admin/report.csv")
def admin_report_csv():
    connection = None
    cursor = None
    try:
        connection = get_db_connection()
        cursor = connection.cursor(dictionary=True)
        me = get_logged_in_user(cursor)
        if not me or me["role"] != "admin":
            return jsonify({"ok": False, "message": "Administrator access required."}), 403
        cursor.execute(
            """
            SELECT dr.id AS record_id, dr.completed_at, fo.title, fo.category,
                   dr.quantity, dr.unit, dr.servings,
                   donor.organization AS donor_organization,
                   ngo.organization AS ngo_organization
            FROM donation_records dr
            JOIN food_offers fo ON fo.id = dr.offer_id
            JOIN users donor ON donor.id = dr.donor_id
            JOIN users ngo ON ngo.id = dr.ngo_id
            ORDER BY dr.completed_at DESC
            """
        )
        output = io.StringIO()
        writer = csv.writer(output)
        writer.writerow([
            "record_id", "completed_at", "food_title", "category",
            "quantity", "unit", "estimated_servings", "donor_organization", "ngo_organization",
        ])
        for row in cursor.fetchall():
            writer.writerow([
                csv_safe_text(row["record_id"]), row["completed_at"],
                csv_safe_text(row["title"]), csv_safe_text(row["category"]),
                row["quantity"], row["unit"], row["servings"],
                csv_safe_text(row["donor_organization"]), csv_safe_text(row["ngo_organization"]),
            ])
        return Response(
            output.getvalue(),
            mimetype="text/csv",
            headers={"Content-Disposition": "attachment; filename=sajha-plate-donations.csv"},
        )
    except Exception:
        app.logger.exception("Failed to export admin donation report")
        return jsonify({"ok": False, "message": "Could not export the donation report."}), 500
    finally:
        if cursor:
            cursor.close()
        if connection and connection.is_connected():
            connection.close()


@app.get("/api/admin/users")
def admin_list_users():
    return admin_overview()


@app.patch("/api/admin/users/<int:target_id>/status")
def admin_update_user_status(target_id):
    data = request.get_json(silent=True) or {}
    new_status = str(data.get("status", "")).strip().lower()
    note = str(data.get("note", "")).strip()

    if new_status not in ("verified", "rejected", "pending"):
        return jsonify({"ok": False, "message": "Invalid status."}), 400
    if new_status == "rejected" and not note:
        return jsonify({"ok": False, "message": "Please provide a reason for rejecting this account."}), 400

    connection = None
    cursor = None
    try:
        connection = get_db_connection()
        cursor = connection.cursor(dictionary=True)
        me = get_logged_in_user(cursor)
        if not me or me["role"] != "admin":
            return jsonify({"ok": False, "message": "Administrator access required."}), 403

        if new_status == "verified" and not note:
            note = "Verified by Sajha Plate Admin"

        cursor.execute(
            "UPDATE users SET status = %s, status_note = %s WHERE id = %s AND role != 'admin'",
            (new_status, note, target_id),
        )
        if cursor.rowcount == 0:
            return jsonify({"ok": False, "message": "Account not found."}), 404
        cursor.execute(
            """
            INSERT INTO audit_logs (actor_id, action, entity_type, entity_id, details)
            VALUES (%s, %s, 'user', %s, %s)
            """,
            (me["id"], f"user_status_{new_status}", str(target_id), note),
        )
        create_notification(cursor, target_id, f"Your Sajha Plate account status is now {new_status}.", "success" if new_status == "verified" else "warning")
        connection.commit()

        cursor.execute(
            """
            SELECT id, role, name, organization, email, phone, area, status, status_note,
                   volunteer_available, lat, lng, created_at
            FROM users WHERE id = %s
            """,
            (target_id,),
        )
        return jsonify({"ok": True, "user": serialize_user(cursor.fetchone())})
    except Exception as error:
        return jsonify({"ok": False, "message": str(error)}), 500
    finally:
        if cursor:
            cursor.close()
        if connection and connection.is_connected():
            connection.close()


ensure_schema_and_admin()

if __name__ == "__main__":
    app.run(debug=True, port=5000)
