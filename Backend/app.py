import base64
import binascii
import csv
import io
import hashlib
import hmac
import json
import math
import os
import random
import re
import secrets
import sqlite3
import string
import urllib.error
import urllib.request
import wave
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError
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


def new_verification_code():
    return "".join(secrets.choice(string.ascii_uppercase + string.digits) for _ in range(8))


def verification_code_hash(code):
    return hmac.new(
        str(app.secret_key).encode("utf-8"),
        code.strip().upper().encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()


def issue_verification_code(cursor, request_id, kind):
    code = new_verification_code()
    expires = datetime.now() + timedelta(hours=24)
    if kind == "pickup":
        cursor.execute(
            """
            SELECT fo.pickup_deadline FROM pickup_requests pr
            JOIN food_offers fo ON fo.id = pr.offer_id WHERE pr.id = %s
            """,
            (request_id,),
        )
        offer_row = cursor.fetchone()
        deadline = to_ms(offer_row.get("pickup_deadline")) if offer_row else 0
        if deadline:
            expires = min(expires, datetime.fromtimestamp(deadline / 1000))
    expires_at = expires.isoformat(sep=" ", timespec="seconds")
    cursor.execute(
        """
        INSERT INTO verification_codes (request_id, kind, code_hash, expires_at, attempts, used_at)
        VALUES (%s, %s, %s, %s, 0, NULL)
        ON CONFLICT(request_id, kind) DO UPDATE SET
            code_hash = excluded.code_hash,
            expires_at = excluded.expires_at,
            attempts = 0,
            used_at = NULL,
            created_at = CURRENT_TIMESTAMP
        """,
        (request_id, kind, verification_code_hash(code), expires_at),
    )
    return code


def verify_one_time_code(cursor, request_id, kind, entered_code):
    cursor.execute(
        "SELECT code_hash, expires_at, used_at, attempts FROM verification_codes WHERE request_id = %s AND kind = %s",
        (request_id, kind),
    )
    row = cursor.fetchone()
    if not row or row.get("used_at") or int(row.get("attempts") or 0) >= 5:
        return False
    expiry = to_ms(row.get("expires_at"))
    if not expiry or expiry < int(datetime.now().timestamp() * 1000):
        return False
    matches = hmac.compare_digest(
        str(row.get("code_hash") or ""),
        verification_code_hash(entered_code),
    )
    if matches:
        cursor.execute(
            "UPDATE verification_codes SET used_at = CURRENT_TIMESTAMP WHERE request_id = %s AND kind = %s AND used_at IS NULL",
            (request_id, kind),
        )
        return cursor.rowcount == 1
    cursor.execute(
        "UPDATE verification_codes SET attempts = attempts + 1 WHERE request_id = %s AND kind = %s AND used_at IS NULL",
        (request_id, kind),
    )
    return False


def validate_string_choices(values, choices, label, maximum):
    if not isinstance(values, list) or len(values) > maximum:
        raise ValueError(f"{label} must be a list with no more than {maximum} selections.")
    if any(not isinstance(value, str) or value not in choices for value in values):
        raise ValueError(f"{label} contains an unsupported choice.")
    if len(set(values)) != len(values):
        raise ValueError(f"{label} cannot contain duplicates.")
    return values


def create_notification(cursor, user_id, message, kind="info", message_key=None, message_params=None):
    if user_id:
        cursor.execute(
            """
            INSERT INTO notifications (user_id, message, kind, message_key, message_params)
            VALUES (%s, %s, %s, %s, %s)
            """,
            (
                user_id,
                message[:500],
                kind,
                message_key,
                json.dumps(message_params or {}, ensure_ascii=False),
            ),
        )


def notify_approaching_pickup_deadlines(cursor):
    now_ms = int(datetime.now().timestamp() * 1000)
    window_end = now_ms + 2 * 60 * 60 * 1000
    cursor.execute(
        """
        SELECT pr.id, pr.ngo_id, pr.volunteer_id, fo.donor_id, fo.pickup_deadline
        FROM pickup_requests pr
        JOIN food_offers fo ON fo.id = pr.offer_id
        WHERE pr.deadline_notified_at IS NULL
          AND pr.status IN (
              'approved', 'volunteer_assigned', 'ready_for_pickup',
              'heading_to_pickup', 'arrived_at_donor', 'picked_up',
              'in_transit', 'arrived_at_ngo'
          )
        """
    )
    notified = False
    for row in cursor.fetchall():
        deadline = to_ms(row.get("pickup_deadline"))
        if not deadline or not now_ms < deadline <= window_end:
            continue
        cursor.execute(
            "UPDATE pickup_requests SET deadline_notified_at = CURRENT_TIMESTAMP WHERE id = %s AND deadline_notified_at IS NULL",
            (row["id"],),
        )
        if cursor.rowcount != 1:
            continue
        message = "A pickup deadline is approaching. Check the latest pickup status."
        key = "notifications.messages.deadlineApproaching"
        create_notification(cursor, row["donor_id"], message, "warning", key)
        create_notification(cursor, row["ngo_id"], message, "warning", key)
        create_notification(cursor, row.get("volunteer_id"), message, "warning", key)
        notified = True
    return notified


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


def haversine_km(lat1, lng1, lat2, lng2):
    values = (lat1, lng1, lat2, lng2)
    try:
        numeric_values = tuple(float(value) for value in values)
    except (TypeError, ValueError):
        return None
    if any(not math.isfinite(value) for value in numeric_values):
        return None
    lat1, lng1, lat2, lng2 = numeric_values
    if not -90 <= lat1 <= 90 or not -90 <= lat2 <= 90 or not -180 <= lng1 <= 180 or not -180 <= lng2 <= 180:
        return None
    earth_radius_km = 6371.0
    latitude_delta = math.radians(lat2 - lat1)
    longitude_delta = math.radians(lng2 - lng1)
    value = math.sin(latitude_delta / 2) ** 2 + math.cos(math.radians(lat1)) * math.cos(math.radians(lat2)) * math.sin(longitude_delta / 2) ** 2
    return earth_radius_km * 2 * math.atan2(math.sqrt(value), math.sqrt(1 - value))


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
        CREATE TABLE IF NOT EXISTS volunteer_profiles (
            user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
            preferred_days TEXT NOT NULL DEFAULT '[]',
            time_slots TEXT NOT NULL DEFAULT '[]',
            photo_data TEXT,
            updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        )
    """)
    cursor.execute("""
        CREATE TABLE IF NOT EXISTS volunteer_assignments (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            request_id INTEGER NOT NULL REFERENCES pickup_requests(id),
            volunteer_id INTEGER NOT NULL REFERENCES users(id),
            status TEXT NOT NULL CHECK (status IN ('active', 'cancelled', 'completed')),
            cancellation_reason TEXT,
            assigned_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
            cancelled_at TEXT,
            completed_at TEXT
        )
    """)
    cursor.execute("""
        CREATE TABLE IF NOT EXISTS volunteer_responses (
            request_id INTEGER NOT NULL REFERENCES pickup_requests(id),
            volunteer_id INTEGER NOT NULL REFERENCES users(id),
            status TEXT NOT NULL CHECK (status = 'declined'),
            reason TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (request_id, volunteer_id)
        )
    """)
    cursor.execute("""
        CREATE TABLE IF NOT EXISTS verification_codes (
            request_id INTEGER NOT NULL REFERENCES pickup_requests(id),
            kind TEXT NOT NULL CHECK (kind IN ('pickup', 'delivery')),
            code_hash TEXT NOT NULL,
            expires_at TEXT NOT NULL,
            attempts INTEGER NOT NULL DEFAULT 0,
            used_at TEXT,
            created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (request_id, kind)
        )
    """)
    cursor.execute("""
        CREATE TABLE IF NOT EXISTS handover_proofs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            request_id INTEGER NOT NULL REFERENCES pickup_requests(id),
            uploader_id INTEGER NOT NULL REFERENCES users(id),
            kind TEXT NOT NULL CHECK (kind IN ('pickup', 'delivery')),
            photo_data TEXT NOT NULL,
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
    ensure_column("pickup_requests", "donor_ready_at", "TEXT")
    ensure_column("pickup_requests", "deadline_notified_at", "TEXT")
    ensure_column("donation_records", "volunteer_id", "INTEGER")
    remove_legacy_checks("users", "'volunteer'")
    remove_legacy_checks("pickup_requests", "'arrived_at_ngo'")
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
    ensure_column("notifications", "message_key", "TEXT")
    ensure_column("notifications", "message_params", "TEXT")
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
    cursor.execute(
        "CREATE UNIQUE INDEX IF NOT EXISTS idx_one_active_assignment_per_request "
        "ON volunteer_assignments(request_id) WHERE status = 'active'"
    )
    cursor.execute("CREATE INDEX IF NOT EXISTS idx_assignments_volunteer_status ON volunteer_assignments(volunteer_id, status)")
    cursor.execute("CREATE INDEX IF NOT EXISTS idx_assignments_status ON volunteer_assignments(status, assigned_at)")
    cursor.execute("CREATE INDEX IF NOT EXISTS idx_verification_expiry ON verification_codes(expires_at, used_at)")
    cursor.execute("CREATE INDEX IF NOT EXISTS idx_handover_proofs_request ON handover_proofs(request_id, kind, created_at)")
    cursor.execute(
        "CREATE INDEX IF NOT EXISTS idx_volunteer_responses_volunteer ON volunteer_responses(volunteer_id, created_at)"
    )
    cursor.execute(
        """
        INSERT INTO volunteer_assignments (request_id, volunteer_id, status, assigned_at, completed_at, cancelled_at)
        SELECT pr.id, pr.volunteer_id,
               CASE WHEN pr.status = 'completed' THEN 'completed'
                    WHEN pr.status = 'cancelled' THEN 'cancelled'
                    ELSE 'active' END,
               pr.created_at,
               CASE WHEN pr.status = 'completed' THEN pr.completed_at ELSE NULL END,
               CASE WHEN pr.status = 'cancelled' THEN CURRENT_TIMESTAMP ELSE NULL END
        FROM pickup_requests pr
        WHERE pr.volunteer_id IS NOT NULL
          AND NOT EXISTS (
              SELECT 1 FROM volunteer_assignments va
              WHERE va.request_id = pr.id AND va.volunteer_id = pr.volunteer_id
          )
        """
    )
    cursor.execute(
        """
        UPDATE donation_records
        SET volunteer_id = (
            SELECT pr.volunteer_id FROM pickup_requests pr
            WHERE pr.id = donation_records.request_id
        )
        WHERE volunteer_id IS NULL
          AND EXISTS (
              SELECT 1 FROM pickup_requests pr
              WHERE pr.id = donation_records.request_id AND pr.volunteer_id IS NOT NULL
          )
        """
    )
    cursor.execute(
        "SELECT id, pickup_code FROM pickup_requests WHERE pickup_code IS NOT NULL AND pickup_code != ''"
    )
    legacy_codes = cursor.fetchall()
    legacy_expiry = (datetime.now() + timedelta(hours=24)).isoformat(sep=" ", timespec="seconds")
    for request_id, pickup_code in legacy_codes:
        cursor.execute(
            """
            INSERT OR IGNORE INTO verification_codes
                (request_id, kind, code_hash, expires_at, attempts)
            VALUES (%s, 'pickup', %s, %s, 0)
            """,
            (request_id, verification_code_hash(pickup_code), legacy_expiry),
        )
    if legacy_codes:
        cursor.execute("UPDATE pickup_requests SET pickup_code = NULL WHERE pickup_code IS NOT NULL")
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
    return "".join(secrets.choice(string.ascii_uppercase + string.digits) for _ in range(length))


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


def serialize_request(row, include_pickup_code=False, include_private_details=False):
    photo_val = row.get("proof_photo_data") or row.get("proof_photo") or ""
    rec_id = row.get("record_code") or row.get("dr_id") or ""
    return {
        "id": str(row["id"]),
        "offerId": str(row["offer_id"]),
        "offerTitle": row.get("offer_title") or "Food Offer",
        "category": row.get("offer_category") or "",
        "quantity": float(row["offer_quantity"]) if row.get("offer_quantity") is not None else None,
        "unit": row.get("offer_unit") or "",
        "servings": int(row["offer_servings"]) if row.get("offer_servings") is not None else None,
        "offerArea": row.get("offer_area") or "",
        "offerAddress": (row.get("offer_address") or "") if include_private_details else "",
        "donorPhone": (row.get("donor_phone") or "") if include_private_details else "",
        "offerLat": float(row["offer_lat"]) if include_private_details and row.get("offer_lat") is not None else None,
        "offerLng": float(row["offer_lng"]) if include_private_details and row.get("offer_lng") is not None else None,
        "pickupDeadline": to_ms(row.get("offer_deadline")),
        "ngoId": str(row["ngo_id"]),
        "ngoName": row.get("ngo_name") or "",
        "ngoOrg": row.get("ngo_org") or "",
        "ngoPhone": (row.get("ngo_phone") or "") if include_private_details else "",
        "ngoArea": row.get("ngo_area") or "",
        "ngoLat": float(row["ngo_lat"]) if include_private_details and row.get("ngo_lat") is not None else None,
        "ngoLng": float(row["ngo_lng"]) if include_private_details and row.get("ngo_lng") is not None else None,
        "donorId": str(row.get("offer_donor_id") or row.get("donor_id") or ""),
        "donorOrg": row.get("donor_org") or "",
        "donorName": row.get("donor_name") or "",
        "status": row.get("status") or "pending",
        "message": row.get("message") or "",
        "pickupCode": "",
        "donorReadyAt": to_ms(row.get("donor_ready_at")),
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


@app.post("/api/food-assistant/transcribe")
def transcribe_donation_audio():
    if request.content_length and request.content_length > 6 * 1024 * 1024:
        return jsonify({"ok": False, "message": "The audio clip is too large. Record a shorter message."}), 413

    connection = None
    cursor = None
    try:
        connection = get_db_connection()
        cursor = connection.cursor(dictionary=True)
        donor = get_logged_in_user(cursor)
        if not donor or donor["role"] != "donor":
            return jsonify({"ok": False, "message": "Only signed-in donors can use voice transcription."}), 403
        if donor["status"] != "verified":
            return jsonify({"ok": False, "message": "Your account must be verified before creating a donation."}), 403
    except Exception:
        app.logger.exception("Could not authorize donation audio transcription")
        return jsonify({"ok": False, "message": "Could not verify your account."}), 500
    finally:
        if cursor:
            cursor.close()
        if connection and connection.is_connected():
            connection.close()

    api_key = os.getenv("GEMINI_API_KEY", "").strip()
    if not api_key:
        return jsonify({"ok": False, "message": "Gemini transcription is unavailable because it is not configured on the backend."}), 503

    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify({"ok": False, "message": "The transcription request must be a JSON object."}), 400
    language = data.get("language")
    if language not in ("en", "hi"):
        return jsonify({"ok": False, "message": "Choose English or Hindi."}), 400
    audio_data = data.get("audioData")
    if not isinstance(audio_data, str) or not audio_data or len(audio_data) > 5_800_000:
        return jsonify({"ok": False, "message": "Record an audio clip shorter than 30 seconds."}), 400
    try:
        audio_bytes = base64.b64decode(audio_data, validate=True)
        with wave.open(io.BytesIO(audio_bytes), "rb") as audio_file:
            sample_rate = audio_file.getframerate()
            duration_seconds = audio_file.getnframes() / sample_rate if sample_rate else 0
            valid_audio = (
                audio_file.getnchannels() == 1
                and audio_file.getsampwidth() == 2
                and audio_file.getcomptype() == "NONE"
                and 8000 <= sample_rate <= 48000
                and 0 < duration_seconds <= 30
            )
        if not valid_audio:
            return jsonify({"ok": False, "message": "Audio must be a mono PCM clip no longer than 30 seconds."}), 400
    except (binascii.Error, EOFError, TypeError, ValueError, wave.Error):
        return jsonify({"ok": False, "message": "The audio clip is invalid. Record it again or type your answer."}), 400

    language_name = "Hindi" if language == "hi" else "English"
    model = os.getenv("GEMINI_MODEL", "gemini-2.5-flash").strip() or "gemini-2.5-flash"
    url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
    payload = {
        "contents": [{
            "role": "user",
            "parts": [
                {
                    "text": (
                        f"Transcribe this short donor voice message verbatim in {language_name}. "
                        "Return only the words that were spoken, with no translation, summary, "
                        "or added details. If a word is unclear, mark only that portion as [unclear]."
                    )
                },
                {"inlineData": {"mimeType": "audio/wav", "data": audio_data}},
            ],
        }],
        "generationConfig": {"maxOutputTokens": 1024, "temperature": 0.1},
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
        transcript = result["candidates"][0]["content"]["parts"][0]["text"].strip()
        if not transcript:
            return jsonify({"ok": False, "message": "No speech was detected. Record again or type your answer."}), 422
        return jsonify({"ok": True, "transcript": transcript[:1500]})
    except (urllib.error.URLError, TimeoutError, KeyError, IndexError, TypeError, ValueError, AttributeError):
        app.logger.exception("Gemini donation audio transcription failed")
        return jsonify({"ok": False, "message": "Audio could not be transcribed. Try again or type your answer."}), 502


@app.post("/api/food-assistant/voice-donation")
def voice_donation_assistant():
    if request.content_length and request.content_length > 64 * 1024:
        return jsonify({"ok": False, "message": "The voice assistant request is too large."}), 413

    connection = None
    cursor = None
    try:
        connection = get_db_connection()
        cursor = connection.cursor(dictionary=True)
        donor = get_logged_in_user(cursor)
        if not donor or donor["role"] != "donor":
            return jsonify({"ok": False, "message": "Only signed-in donors can use the donation assistant."}), 403
        if donor["status"] != "verified":
            return jsonify({"ok": False, "message": "Your account must be verified before creating a donation."}), 403
    except Exception:
        app.logger.exception("Could not authorize voice donation assistant")
        return jsonify({"ok": False, "message": "Could not verify your account."}), 500
    finally:
        if cursor:
            cursor.close()
        if connection and connection.is_connected():
            connection.close()

    api_key = os.getenv("GEMINI_API_KEY", "").strip()
    if not api_key:
        return jsonify({"ok": False, "message": "The donation assistant is unavailable because Gemini is not configured."}), 503

    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify({"ok": False, "message": "The assistant request must be a JSON object."}), 400
    raw_messages = data.get("messages")
    if not isinstance(raw_messages, list) or not raw_messages or len(raw_messages) > 30:
        return jsonify({"ok": False, "message": "Send between 1 and 30 conversation messages."}), 400
    language = data.get("language")
    if language not in ("en", "hi"):
        return jsonify({"ok": False, "message": "Choose English or Hindi."}), 400
    current_fields = data.get("currentFields", {})
    if not isinstance(current_fields, dict):
        return jsonify({"ok": False, "message": "Current donation details must be an object."}), 400

    messages = []
    for message in raw_messages:
        if not isinstance(message, dict):
            return jsonify({"ok": False, "message": "Each conversation message must include a role and text."}), 400
        role = message.get("role")
        text = message.get("text")
        if role not in ("user", "assistant") or not isinstance(text, str) or not text.strip() or len(text) > 1500:
            return jsonify({"ok": False, "message": "Conversation messages must contain a valid role and 1 to 1500 characters."}), 400
        messages.append({
            "role": "user" if role == "user" else "model",
            "parts": [{"text": text.strip()}],
        })
    if messages[-1]["role"] != "user":
        return jsonify({"ok": False, "message": "The latest conversation message must be from the donor."}), 400

    time_zone = data.get("timeZone", "UTC")
    if not isinstance(time_zone, str) or len(time_zone) > 100:
        return jsonify({"ok": False, "message": "The selected time zone is invalid."}), 400
    try:
        local_now = datetime.now(ZoneInfo(time_zone)).isoformat()
    except (ZoneInfoNotFoundError, ValueError):
        return jsonify({"ok": False, "message": "The selected time zone is invalid."}), 400

    categories = [
        "Cooked meal", "Rice & grains", "Vegetables", "Fruits", "Bakery",
        "Dairy", "Beverages", "Packaged", "Other",
    ]
    units = ["kg", "litres", "portions", "boxes", "trays"]
    areas = [
        "Gomti Nagar", "Hazratganj", "Indira Nagar", "Aliganj", "Alambagh",
        "Mahanagar", "Aminabad", "Jankipuram", "Chinhat", "Charbagh",
    ]
    fields = {
        "title": None,
        "category": None,
        "quantity": None,
        "unit": None,
        "servings": None,
        "readyAt": None,
        "pickupDeadline": None,
        "area": None,
        "address": None,
        "storage": None,
        "allergens": None,
    }

    def clean_text(value, max_length):
        if not isinstance(value, str):
            return None
        value = value.strip()
        return value[:max_length] if value else None

    def clean_choice(value, choices):
        if not isinstance(value, str):
            return None
        return next((choice for choice in choices if choice.casefold() == value.strip().casefold()), None)

    def clean_number(value, integer=False):
        if isinstance(value, bool) or not isinstance(value, (int, float)):
            return None
        number = float(value)
        if not math.isfinite(number) or number <= 0:
            return None
        if integer and not number.is_integer():
            return None
        return int(number) if integer else number

    def clean_timestamp(value):
        if isinstance(value, bool):
            return None
        if isinstance(value, (int, float)):
            return int(value) if math.isfinite(value) and value > 0 else None
        if not isinstance(value, str):
            return None
        try:
            parsed = datetime.fromisoformat(value.strip().replace("Z", "+00:00"))
            if parsed.tzinfo is None:
                return None
            timestamp = parsed.timestamp() * 1000
            return int(timestamp) if math.isfinite(timestamp) and timestamp > 0 else None
        except (OverflowError, OSError, TypeError, ValueError):
            return None

    def normalize_fields(raw, previous):
        raw = raw if isinstance(raw, dict) else {}
        previous = previous if isinstance(previous, dict) else {}
        return {
            "title": clean_text(raw.get("title"), 140) or clean_text(previous.get("title"), 140),
            "category": clean_choice(raw.get("category"), categories) or clean_choice(previous.get("category"), categories),
            "quantity": clean_number(raw.get("quantity")) or clean_number(previous.get("quantity")),
            "unit": clean_choice(raw.get("unit"), units) or clean_choice(previous.get("unit"), units),
            "servings": clean_number(raw.get("servings"), integer=True) or clean_number(previous.get("servings"), integer=True),
            "readyAt": clean_timestamp(raw.get("readyAt")) or clean_timestamp(previous.get("readyAt")),
            "pickupDeadline": clean_timestamp(raw.get("pickupDeadline")) or clean_timestamp(previous.get("pickupDeadline")),
            "area": clean_choice(raw.get("area"), areas) or clean_choice(previous.get("area"), areas),
            "address": clean_text(raw.get("address"), 500) or clean_text(previous.get("address"), 500),
            "storage": clean_text(raw.get("storage"), 1000) or clean_text(previous.get("storage"), 1000),
            "allergens": clean_text(raw.get("allergens"), 500) or clean_text(previous.get("allergens"), 500),
        }

    draft = normalize_fields(current_fields, {})
    system_instruction = (
        "You are Sajha Plate's bilingual food donation form assistant. Extract only details explicitly "
        "provided by the donor in the conversation or in the current draft. Never invent a food name, "
        "quantity, serving count, date, location, storage condition, or allergen status. Do not infer "
        "that allergens are absent: the donor must explicitly say 'none' or list them. If a date or time "
        "is ambiguous, leave it null. Relative dates should be resolved using the current local time "
        f"{local_now} in time zone {time_zone}; return ISO 8601 timestamps with an explicit UTC offset. "
        "Keep the current draft values unless the donor explicitly corrects them. The category must be "
        f"exactly one of {json.dumps(categories)}; unit exactly one of {json.dumps(units)}; and area "
        f"exactly one of {json.dumps(areas)}. Do not substitute an unlisted area; ask the donor to select "
        "a supported locality. The title should be the actual food name, not a generic placeholder. "
        "Return only a JSON object shaped as {\"fields\": {\"title\": string|null, "
        "\"category\": string|null, \"quantity\": number|null, \"unit\": string|null, "
        "\"servings\": integer|null, \"readyAt\": ISO-8601 string|null, "
        "\"pickupDeadline\": ISO-8601 string|null, \"area\": string|null, \"address\": string|null, "
        "\"storage\": string|null, \"allergens\": string|null}}. Extract every field clearly stated. "
        "The current draft, which may contain earlier extracted information, is: "
        f"{json.dumps(draft, ensure_ascii=False)}"
    )
    model = os.getenv("GEMINI_MODEL", "gemini-2.5-flash").strip() or "gemini-2.5-flash"
    url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
    payload = {
        "systemInstruction": {"parts": [{"text": system_instruction}]},
        "contents": messages,
        "generationConfig": {
            "maxOutputTokens": 800,
            "temperature": 0.1,
            "responseMimeType": "application/json",
        },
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
        extracted = json.loads(result["candidates"][0]["content"]["parts"][0]["text"])
        fields = normalize_fields(extracted.get("fields"), draft)
    except (urllib.error.URLError, TimeoutError, KeyError, IndexError, TypeError, ValueError, AttributeError):
        app.logger.exception("Gemini voice donation extraction failed")
        return jsonify({"ok": False, "message": "Donation details could not be understood. Please try again or use the manual form."}), 502

    if fields["readyAt"] and fields["pickupDeadline"] and fields["pickupDeadline"] <= fields["readyAt"]:
        fields["pickupDeadline"] = None

    required_order = [
        "title", "category", "quantity", "unit", "servings", "readyAt",
        "pickupDeadline", "area", "address", "storage", "allergens",
    ]
    missing = next((name for name in required_order if fields[name] is None), None)
    questions = {
        "en": {
            "title": "What food would you like to donate?",
            "category": f"What category best describes it: {', '.join(categories)}?",
            "quantity": "How much food is available?",
            "unit": f"What unit should I use: {', '.join(units)}?",
            "servings": "Approximately how many people can this serve?",
            "readyAt": "When will the food be ready for pickup? Please include a date and time.",
            "pickupDeadline": "What is the latest date and time the food should be picked up?",
            "area": f"Which supported locality is the pickup in: {', '.join(areas)}?",
            "address": "What is the exact pickup address or a clear collection point?",
            "storage": "How has the food been stored, and what storage instructions should the NGO know?",
            "allergens": "Which allergens are present? If you know there are none, please say “none declared.”",
        },
        "hi": {
            "title": "आप कौन सा खाना दान करना चाहते हैं?",
            "category": f"यह किस श्रेणी में आता है: {', '.join(categories)}?",
            "quantity": "कितना खाना उपलब्ध है?",
            "unit": f"मात्रा की इकाई क्या होगी: {', '.join(units)}?",
            "servings": "यह खाना लगभग कितने लोगों के लिए पर्याप्त है?",
            "readyAt": "खाना पिकअप के लिए किस तारीख और समय पर तैयार होगा?",
            "pickupDeadline": "खाना पिकअप करने की आख़िरी तारीख और समय क्या है?",
            "area": f"पिकअप किस उपलब्ध क्षेत्र में है: {', '.join(areas)}?",
            "address": "पिकअप का पूरा पता या मिलने की स्पष्ट जगह क्या है?",
            "storage": "खाना कैसे रखा गया है और NGO को रखने के बारे में क्या बताना चाहिए?",
            "allergens": "खाने में कौन से एलर्जेन हैं? अगर आपको पता है कि कोई नहीं है, तो “कोई घोषित नहीं” कहें।",
        },
    }
    return jsonify({
        "ok": True,
        "fields": fields,
        "complete": missing is None,
        "nextQuestion": None if missing is None else questions[language][missing],
    })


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
    preferred_days = data.get("preferredDays", [])
    time_slots = data.get("timeSlots", [])
    photo_data = data.get("photoData")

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
    valid_days = {"Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"}
    valid_slots = {"morning", "afternoon", "evening"}
    if role == "volunteer":
        try:
            preferred_days = validate_string_choices(preferred_days, valid_days, "Preferred days", 7)
            time_slots = validate_string_choices(time_slots, valid_slots, "Time slots", 3)
        except ValueError as error:
            return jsonify({"ok": False, "message": str(error)}), 400
        if photo_data:
            try:
                photo_data = validated_image_data(photo_data)
            except ValueError as error:
                return jsonify({"ok": False, "message": str(error)}), 400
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
        if role == "volunteer":
            cursor.execute(
                """
                INSERT INTO volunteer_profiles (user_id, preferred_days, time_slots, photo_data)
                VALUES (%s, %s, %s, %s)
                """,
                (cursor.lastrowid, json.dumps(preferred_days), json.dumps(time_slots), photo_data),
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
                    'approved', 'volunteer_assigned', 'ready_for_pickup', 'heading_to_pickup',
                    'arrived_at_donor', 'picked_up', 'in_transit', 'arrived_at_ngo', 'handover', 'completed'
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
                'heading_to_pickup', 'arrived_at_donor', 'picked_up', 'in_transit', 'arrived_at_ngo', 'handover'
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
                'heading_to_pickup', 'arrived_at_donor', 'picked_up', 'in_transit', 'arrived_at_ngo', 'handover'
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
                  'heading_to_pickup', 'arrived_at_donor', 'picked_up', 'in_transit', 'arrived_at_ngo', 'handover'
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
                  'heading_to_pickup', 'arrived_at_donor', 'picked_up', 'in_transit', 'arrived_at_ngo', 'handover'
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

        if notify_approaching_pickup_deadlines(cursor):
            connection.commit()
        cursor.execute(
            f"""
            SELECT pr.*,
                   ngo.name AS ngo_name, ngo.organization AS ngo_org, ngo.phone AS ngo_phone,
                   ngo.area AS ngo_area, ngo.lat AS ngo_lat, ngo.lng AS ngo_lng,
                   fo.title AS offer_title, fo.unit AS offer_unit, fo.donor_id AS offer_donor_id,
                   fo.area AS offer_area, fo.pickup_deadline AS offer_deadline,
                   fo.category AS offer_category, fo.quantity AS offer_quantity,
                   fo.servings AS offer_servings, fo.address AS offer_address,
                   fo.lat AS offer_lat, fo.lng AS offer_lng,
                   donor.name AS donor_name, donor.organization AS donor_org, donor.phone AS donor_phone,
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
                serialize_request(
                    r,
                    include_private_details=(
                        me["role"] in ("donor", "admin")
                        or (me["role"] == "ngo" and r["status"] not in ("pending", "declined", "cancelled"))
                        or (me["role"] == "volunteer" and str(r.get("volunteer_id")) == str(me["id"]))
                    ),
                )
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
        cursor.execute(
            "SELECT 1 FROM volunteer_assignments WHERE request_id = %s AND volunteer_id = %s LIMIT 1",
            (req_id, me["id"]),
        )
        has_historical_assignment = cursor.fetchone() is not None
        if me["role"] != "admin" and int(me["id"]) not in participant_ids and not has_historical_assignment:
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
            SELECT id, message, message_key, message_params, kind, read_at, created_at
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
                    "messageKey": row.get("message_key") or "",
                    "messageParams": json.loads(row.get("message_params") or "{}"),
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
              AND status IN (
                  'pending', 'approved', 'volunteer_assigned', 'ready_for_pickup',
                  'heading_to_pickup', 'arrived_at_donor', 'picked_up', 'in_transit',
                  'arrived_at_ngo', 'handover'
              )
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


@app.route("/api/volunteer/profile", methods=["GET", "PUT"])
def volunteer_profile_api():
    connection = None
    cursor = None
    try:
        connection = get_db_connection()
        cursor = connection.cursor(dictionary=True)
        me = get_logged_in_user(cursor)
        if not me or me["role"] != "volunteer":
            return jsonify({"ok": False, "message": "Volunteer access is required."}), 403
        cursor.execute("SELECT * FROM volunteer_profiles WHERE user_id = %s", (me["id"],))
        profile = cursor.fetchone() or {}
        if request.method == "GET":
            return jsonify({
                "ok": True,
                "profile": {
                    "name": me["name"],
                    "email": me["email"],
                    "phone": me["phone"],
                    "area": me["area"],
                    "preferredDays": json.loads(profile.get("preferred_days") or "[]"),
                    "timeSlots": json.loads(profile.get("time_slots") or "[]"),
                    "photoData": profile.get("photo_data") or "",
                    "lat": me.get("lat"),
                    "lng": me.get("lng"),
                    "available": bool(me.get("volunteer_available", 1)),
                },
            })

        data = request.get_json(silent=True) or {}
        name = str(data.get("name", me["name"])).strip()
        email = str(data.get("email", me["email"])).strip().lower()
        phone = str(data.get("phone", me["phone"])).strip()
        area = str(data.get("area", me["area"])).strip()
        if not all((name, email, phone, area)) or len(name) > 120 or len(email) > 254 or len(phone) > 32 or len(area) > 100:
            return jsonify({"ok": False, "message": "Name, email, phone, and service area are required and must be within length limits."}), 400
        if not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", email):
            return jsonify({"ok": False, "message": "Enter a valid email address."}), 400
        days = validate_string_choices(
            data.get("preferredDays", json.loads(profile.get("preferred_days") or "[]")),
            {"Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"},
            "Preferred days",
            7,
        )
        slots = validate_string_choices(
            data.get("timeSlots", json.loads(profile.get("time_slots") or "[]")),
            {"morning", "afternoon", "evening"},
            "Time slots",
            3,
        )
        lat, lng = me.get("lat"), me.get("lng")
        if "lat" in data or "lng" in data:
            lat, lng = parse_coordinates(data.get("lat"), data.get("lng"))
        photo = profile.get("photo_data")
        if "photoData" in data:
            photo = validated_image_data(data.get("photoData")) if data.get("photoData") else None
        cursor.execute(
            "UPDATE users SET name = %s, email = %s, phone = %s, area = %s, lat = %s, lng = %s WHERE id = %s",
            (name, email, phone, area, lat, lng, me["id"]),
        )
        cursor.execute(
            """
            INSERT INTO volunteer_profiles (user_id, preferred_days, time_slots, photo_data)
            VALUES (%s, %s, %s, %s)
            ON CONFLICT(user_id) DO UPDATE SET
                preferred_days = excluded.preferred_days,
                time_slots = excluded.time_slots,
                photo_data = excluded.photo_data,
                updated_at = CURRENT_TIMESTAMP
            """,
            (me["id"], json.dumps(days), json.dumps(slots), photo),
        )
        connection.commit()
        return jsonify({"ok": True, "message": "Volunteer profile updated."})
    except ValueError as error:
        return jsonify({"ok": False, "message": str(error)}), 400
    except IntegrityError:
        if connection:
            connection.rollback()
        return jsonify({"ok": False, "message": "That email address is already in use."}), 409
    except Exception:
        app.logger.exception("Failed to load or update volunteer profile")
        return jsonify({"ok": False, "message": "Could not update volunteer profile."}), 500
    finally:
        if cursor:
            cursor.close()
        if connection and connection.is_connected():
            connection.close()


@app.get("/api/volunteer/dashboard")
def volunteer_dashboard_api():
    connection = None
    cursor = None
    try:
        connection = get_db_connection()
        cursor = connection.cursor(dictionary=True)
        me = get_logged_in_user(cursor)
        if not me or me["role"] != "volunteer":
            return jsonify({"ok": False, "message": "Volunteer access is required."}), 403
        cursor.execute(
            """
            SELECT COUNT(*) AS deliveries, COALESCE(SUM(servings), 0) AS servings
            FROM donation_records WHERE volunteer_id = %s
            """,
            (me["id"],),
        )
        totals = cursor.fetchone() or {}
        cursor.execute(
            """
            SELECT va.id, va.request_id, va.status, va.cancellation_reason,
                   va.assigned_at, va.cancelled_at, va.completed_at,
                   fo.title AS offer_title, ngo.organization AS ngo_org
            FROM volunteer_assignments va
            JOIN pickup_requests pr ON pr.id = va.request_id
            JOIN food_offers fo ON fo.id = pr.offer_id
            JOIN users ngo ON ngo.id = pr.ngo_id
            WHERE va.volunteer_id = %s
            ORDER BY va.id DESC LIMIT 50
            """,
            (me["id"],),
        )
        activity = [
            {
                "id": str(row["id"]),
                "requestId": str(row["request_id"]),
                "status": row["status"],
                "reason": row.get("cancellation_reason") or "",
                "offerTitle": row.get("offer_title") or "",
                "ngoOrganization": row.get("ngo_org") or "",
                "assignedAt": to_ms(row.get("assigned_at")),
                "cancelledAt": to_ms(row.get("cancelled_at")),
                "completedAt": to_ms(row.get("completed_at")),
            }
            for row in cursor.fetchall()
        ]
        return jsonify({
            "ok": True,
            "totalDeliveries": int(totals.get("deliveries") or 0),
            "totalServings": int(totals.get("servings") or 0),
            "activeAssignments": sum(item["status"] == "active" for item in activity),
            "activity": activity,
        })
    except Exception:
        app.logger.exception("Failed to load volunteer dashboard")
        return jsonify({"ok": False, "message": "Could not load volunteer dashboard."}), 500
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
                   ngo.area AS ngo_area, ngo.lat AS ngo_lat, ngo.lng AS ngo_lng,
                   fo.title AS offer_title, fo.unit AS offer_unit, fo.area AS offer_area,
                   fo.category AS offer_category, fo.quantity AS offer_quantity,
                   fo.servings AS offer_servings,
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
            AND NOT (
                pr.volunteer_id IS NULL AND EXISTS (
                    SELECT 1 FROM volunteer_responses vr
                    WHERE vr.request_id = pr.id AND vr.volunteer_id = %s AND vr.status = 'declined'
                )
            )
            ORDER BY CASE WHEN pr.volunteer_id = %s THEN 0 ELSE 1 END, pr.id DESC
            LIMIT 100
            """,
            (me["id"], me["id"], me["id"]),
        )
        tasks = []
        for row in cursor.fetchall():
            task = serialize_request(
                row,
                include_private_details=row.get("volunteer_id") == me["id"],
            )
            task["assignedToMe"] = row.get("volunteer_id") == me["id"]
            task["ngoArea"] = row.get("ngo_area") or ""
            if not task["assignedToMe"]:
                task["pickupCode"] = ""
                task["offerAddress"] = ""
                task["donorPhone"] = ""
                task["donorName"] = ""
                task["ngoPhone"] = ""
                task["ngoName"] = ""
                task["offerLat"] = None
                task["offerLng"] = None
                task["ngoLat"] = None
                task["ngoLng"] = None
            else:
                task["ngoLat"] = float(row["ngo_lat"]) if row.get("ngo_lat") is not None else None
                task["ngoLng"] = float(row["ngo_lng"]) if row.get("ngo_lng") is not None else None
            if me.get("lat") is not None and me.get("lng") is not None and row.get("offer_lat") is not None and row.get("offer_lng") is not None:
                task["distanceKm"] = round(haversine_km(me["lat"], me["lng"], row["offer_lat"], row["offer_lng"]), 1)
            else:
                task["distanceKm"] = None
            tasks.append(task)
        category = request.args.get("category", "").strip()
        if category:
            tasks = [task for task in tasks if task.get("assignedToMe") or task.get("category") == category]
        urgency = request.args.get("urgency", "").strip().lower()
        if urgency == "urgent":
            tasks = [
                task for task in tasks
                if task.get("assignedToMe") or (
                    task.get("pickupDeadline")
                    and task["pickupDeadline"] <= int((datetime.now() + timedelta(hours=2)).timestamp() * 1000)
                )
            ]
        elif urgency == "not_urgent":
            tasks = [
                task for task in tasks
                if task.get("assignedToMe") or (
                    task.get("pickupDeadline")
                    and task["pickupDeadline"] > int((datetime.now() + timedelta(hours=2)).timestamp() * 1000)
                )
            ]
        max_distance = request.args.get("maxDistance")
        if max_distance:
            try:
                max_distance = float(max_distance)
            except ValueError:
                return jsonify({"ok": False, "message": "Distance filter must be a number."}), 400
            if not math.isfinite(max_distance) or max_distance <= 0:
                return jsonify({"ok": False, "message": "Distance filter must be greater than zero."}), 400
            tasks = [
                task for task in tasks
                if task.get("assignedToMe")
                or (task.get("distanceKm") is not None and task["distanceKm"] <= max_distance)
            ]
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
        cursor.execute("BEGIN IMMEDIATE")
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
        cursor.execute(
            "INSERT INTO volunteer_assignments (request_id, volunteer_id, status) VALUES (%s, %s, 'active')",
            (req_id, me["id"]),
        )
        cursor.execute(
            "DELETE FROM volunteer_responses WHERE request_id = %s AND volunteer_id = %s",
            (req_id, me["id"]),
        )
        record_pickup_event(cursor, req_id, me["id"], "volunteer_assigned", "Volunteer accepted the pickup task")
        create_notification(
            cursor, row["donor_id"], f"{me['name']} accepted a pickup task.", "info",
            "notifications.messages.volunteerAccepted", {"name": me["name"]},
        )
        create_notification(
            cursor, row["ngo_id"], f"{me['name']} accepted your pickup task.", "info",
            "notifications.messages.volunteerAccepted", {"name": me["name"]},
        )
        connection.commit()
        return jsonify({"ok": True, "message": "Pickup task assigned to you.", "status": next_status})
    except Exception:
        if connection:
            connection.rollback()
        app.logger.exception("Failed to assign volunteer to request %s", req_id)
        return jsonify({"ok": False, "message": "Could not accept this pickup task."}), 500
    finally:
        if cursor:
            cursor.close()
        if connection and connection.is_connected():
            connection.close()


@app.patch("/api/requests/<int:req_id>/decline-volunteer")
def decline_volunteer_assignment(req_id):
    data = request.get_json(silent=True) or {}
    reason = str(data.get("reason", "")).strip()
    if len(reason) > 500:
        return jsonify({"ok": False, "message": "The decline reason must be 500 characters or fewer."}), 400
    connection = None
    cursor = None
    try:
        connection = get_db_connection()
        cursor = connection.cursor(dictionary=True)
        me = get_logged_in_user(cursor)
        if not me or me["role"] != "volunteer" or me["status"] != "verified":
            return jsonify({"ok": False, "message": "A verified volunteer account is required."}), 403
        cursor.execute("BEGIN IMMEDIATE")
        cursor.execute(
            """
            SELECT pr.status, pr.volunteer_id, pr.ngo_id, fo.donor_id
            FROM pickup_requests pr JOIN food_offers fo ON fo.id = pr.offer_id
            WHERE pr.id = %s
            """,
            (req_id,),
        )
        row = cursor.fetchone()
        if not row or row["volunteer_id"] is not None or row["status"] not in ("approved", "ready_for_pickup"):
            return jsonify({"ok": False, "message": "This pickup is no longer available to decline."}), 409
        cursor.execute(
            """
            INSERT INTO volunteer_responses (request_id, volunteer_id, status, reason)
            VALUES (%s, %s, 'declined', %s)
            ON CONFLICT(request_id, volunteer_id) DO UPDATE SET
                status = 'declined', reason = excluded.reason, created_at = CURRENT_TIMESTAMP
            """,
            (req_id, me["id"], reason),
        )
        record_pickup_event(cursor, req_id, me["id"], "volunteer_declined", reason or "Volunteer declined the assignment")
        key = "notifications.messages.volunteerDeclined"
        create_notification(cursor, row["donor_id"], "A volunteer declined an available pickup assignment.", "info", key)
        create_notification(cursor, row["ngo_id"], "A volunteer declined an available pickup assignment.", "info", key)
        connection.commit()
        return jsonify({"ok": True, "message": "Pickup assignment declined."})
    except Exception:
        if connection:
            connection.rollback()
        app.logger.exception("Failed to decline volunteer assignment for request %s", req_id)
        return jsonify({"ok": False, "message": "Could not decline this assignment."}), 500
    finally:
        if cursor:
            cursor.close()
        if connection and connection.is_connected():
            connection.close()


@app.patch("/api/requests/<int:req_id>/volunteer-cancel")
def cancel_volunteer_assignment(req_id):
    data = request.get_json(silent=True) or {}
    reason = str(data.get("reason", "")).strip()
    if len(reason) < 3 or len(reason) > 500:
        return jsonify({"ok": False, "message": "Enter a cancellation reason between 3 and 500 characters."}), 400
    connection = None
    cursor = None
    try:
        connection = get_db_connection()
        cursor = connection.cursor(dictionary=True)
        me = get_logged_in_user(cursor)
        if not me or me["role"] != "volunteer" or me["status"] != "verified":
            return jsonify({"ok": False, "message": "A verified volunteer account is required."}), 403
        cursor.execute("BEGIN IMMEDIATE")
        cursor.execute(
            """
            SELECT pr.status, pr.donor_ready_at, pr.ngo_id, fo.donor_id
            FROM pickup_requests pr JOIN food_offers fo ON fo.id = pr.offer_id
            JOIN volunteer_assignments va ON va.request_id = pr.id
            WHERE pr.id = %s AND pr.volunteer_id = %s AND va.volunteer_id = %s AND va.status = 'active'
            """,
            (req_id, me["id"], me["id"]),
        )
        row = cursor.fetchone()
        if not row:
            return jsonify({"ok": False, "message": "Active assignment not found."}), 404
        if row["status"] in ("picked_up", "in_transit", "arrived_at_ngo", "handover", "completed"):
            return jsonify({"ok": False, "message": "Contact the administrator to resolve a cancellation after collection."}), 409
        replacement_status = "ready_for_pickup" if row.get("donor_ready_at") else "approved"
        cursor.execute(
            "UPDATE pickup_requests SET volunteer_id = NULL, status = %s WHERE id = %s AND volunteer_id = %s",
            (replacement_status, req_id, me["id"]),
        )
        if cursor.rowcount != 1:
            connection.rollback()
            return jsonify({"ok": False, "message": "Assignment changed. Refresh and try again."}), 409
        cursor.execute(
            """
            UPDATE volunteer_assignments SET status = 'cancelled', cancellation_reason = %s,
                cancelled_at = CURRENT_TIMESTAMP
            WHERE request_id = %s AND volunteer_id = %s AND status = 'active'
            """,
            (reason, req_id, me["id"]),
        )
        record_pickup_event(cursor, req_id, me["id"], "volunteer_cancelled", reason)
        key = "notifications.messages.volunteerCancelled"
        create_notification(cursor, row["donor_id"], "The assigned volunteer cancelled; the pickup is available for reassignment.", "warning", key)
        create_notification(cursor, row["ngo_id"], "The assigned volunteer cancelled; the pickup is available for reassignment.", "warning", key)
        connection.commit()
        return jsonify({"ok": True, "message": "Assignment cancelled and made available for reassignment."})
    except Exception:
        if connection:
            connection.rollback()
        app.logger.exception("Failed to cancel volunteer assignment for request %s", req_id)
        return jsonify({"ok": False, "message": "Could not cancel this assignment."}), 500
    finally:
        if cursor:
            cursor.close()
        if connection and connection.is_connected():
            connection.close()


@app.patch("/api/requests/<int:req_id>/volunteer-status")
def update_volunteer_pickup_status(req_id):
    data = request.get_json(silent=True) or {}
    next_status = str(data.get("status", "")).strip()
    allowed_previous = {
        "heading_to_pickup": {"approved", "volunteer_assigned", "ready_for_pickup"},
        "arrived_at_donor": {"heading_to_pickup"},
        "in_transit": {"picked_up"},
        "arrived_at_ngo": {"in_transit"},
    }
    if next_status not in allowed_previous:
        return jsonify({"ok": False, "message": "That pickup status transition is not supported."}), 400
    connection = None
    cursor = None
    try:
        connection = get_db_connection()
        cursor = connection.cursor(dictionary=True)
        me = get_logged_in_user(cursor)
        if not me or me["role"] != "volunteer" or me["status"] != "verified":
            return jsonify({"ok": False, "message": "A verified volunteer account is required."}), 403
        cursor.execute("BEGIN IMMEDIATE")
        cursor.execute(
            """
            SELECT pr.status, pr.ngo_id, pr.donor_ready_at, fo.donor_id
            FROM pickup_requests pr JOIN food_offers fo ON fo.id = pr.offer_id
            WHERE pr.id = %s AND pr.volunteer_id = %s
            """,
            (req_id, me["id"]),
        )
        row = cursor.fetchone()
        if not row:
            return jsonify({"ok": False, "message": "Assigned pickup task not found."}), 404
        if row["status"] not in allowed_previous[next_status]:
            return jsonify({"ok": False, "message": "Pickup status changed. Refresh and try again."}), 409
        if next_status == "in_transit" and row["status"] != "picked_up":
            return jsonify({"ok": False, "message": "Confirm collection before reporting transit."}), 409
        cursor.execute(
            "UPDATE pickup_requests SET status = %s WHERE id = %s AND volunteer_id = %s AND status = %s",
            (next_status, req_id, me["id"], row["status"]),
        )
        if cursor.rowcount != 1:
            connection.rollback()
            return jsonify({"ok": False, "message": "Pickup status changed. Refresh and try again."}), 409
        record_pickup_event(cursor, req_id, me["id"], next_status, "Volunteer reported pickup progress")
        message = f"Volunteer reported pickup status: {next_status.replace('_', ' ')}."
        key = "notifications.messages.pickupProgress"
        create_notification(cursor, row["donor_id"], message, "info", key)
        create_notification(cursor, row["ngo_id"], message, "info", key)
        connection.commit()
        return jsonify({"ok": True, "status": next_status})
    except Exception:
        if connection:
            connection.rollback()
        app.logger.exception("Failed to update volunteer pickup status for request %s", req_id)
        return jsonify({"ok": False, "message": "Could not update pickup status."}), 500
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
        cursor.execute("BEGIN IMMEDIATE")
        cursor.execute(
            """
            SELECT pr.status, pr.donor_ready_at, pr.ngo_id, fo.donor_id
            FROM pickup_requests pr JOIN food_offers fo ON fo.id = pr.offer_id
            WHERE pr.id = %s AND pr.volunteer_id = %s
            """,
            (req_id, me["id"]),
        )
        row = cursor.fetchone()
        if not row:
            return jsonify({"ok": False, "message": "Assigned pickup task not found."}), 404
        if row["status"] != "arrived_at_donor" or not row.get("donor_ready_at"):
            return jsonify({"ok": False, "message": "Report arrival at the donor and wait for the donor to mark the food ready."}), 409
        if not verify_one_time_code(cursor, req_id, "pickup", entered_code):
            connection.commit()
            return jsonify({"ok": False, "message": "Pickup code does not match or has expired."}), 400
        cursor.execute(
            "UPDATE pickup_requests SET status = 'picked_up' WHERE id = %s AND volunteer_id = %s AND status = %s",
            (req_id, me["id"], row["status"]),
        )
        if cursor.rowcount != 1:
            connection.rollback()
            return jsonify({"ok": False, "message": "Pickup status changed. Refresh and try again."}), 409
        record_pickup_event(cursor, req_id, me["id"], "picked_up", "Volunteer confirmed collection with pickup code")
        issue_verification_code(cursor, req_id, "delivery")
        key = "notifications.messages.foodCollected"
        create_notification(cursor, row["donor_id"], "Your food offer has been collected by the assigned volunteer.", "success", key)
        create_notification(cursor, row["ngo_id"], "The assigned volunteer confirmed collection.", "success", key)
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
        cursor.execute("BEGIN IMMEDIATE")
        cursor.execute(
            """
            SELECT pr.status, pr.ngo_id, pr.volunteer_id, pr.donor_ready_at, fo.donor_id
            FROM pickup_requests pr JOIN food_offers fo ON fo.id = pr.offer_id
            WHERE pr.id = %s
            """,
            (req_id,),
        )
        row = cursor.fetchone()
        if not row or int(row["donor_id"]) != int(me["id"]):
            return jsonify({"ok": False, "message": "Pickup request not found."}), 404
        if row["status"] not in ("approved", "volunteer_assigned", "heading_to_pickup", "arrived_at_donor", "ready_for_pickup"):
            return jsonify({"ok": False, "message": "This pickup cannot be marked ready in its current state."}), 409
        next_status = row["status"]
        if next_status in ("approved", "volunteer_assigned"):
            next_status = "ready_for_pickup"
        cursor.execute(
            "UPDATE pickup_requests SET status = %s, donor_ready_at = COALESCE(donor_ready_at, CURRENT_TIMESTAMP) WHERE id = %s",
            (next_status, req_id),
        )
        record_pickup_event(cursor, req_id, me["id"], "ready_for_pickup", "Donor marked food ready")
        key = "notifications.messages.foodReady"
        create_notification(cursor, row["ngo_id"], "The donated food is ready for pickup.", "success", key)
        create_notification(cursor, row["volunteer_id"], "The food is ready for your assigned pickup.", "success", key)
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

        cursor.execute("BEGIN IMMEDIATE")
        cursor.execute(
            """
            SELECT pr.id, pr.offer_id, pr.ngo_id, pr.status,
                   fo.donor_id, fo.pickup_deadline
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
        deadline = to_ms(row.get("pickup_deadline"))
        if deadline is not None and deadline <= int(datetime.now().timestamp() * 1000):
            return jsonify({"ok": False, "message": "This offer's pickup deadline has passed."}), 409
        cursor.execute(
            """
            SELECT id FROM pickup_requests
            WHERE offer_id = %s AND id != %s
              AND status IN (
                  'approved', 'volunteer_assigned', 'ready_for_pickup',
                  'heading_to_pickup', 'arrived_at_donor', 'picked_up',
                  'in_transit', 'arrived_at_ngo', 'handover'
              )
            LIMIT 1
            """,
            (row["offer_id"], req_id),
        )
        if cursor.fetchone():
            return jsonify({"ok": False, "message": "Another pickup request for this offer is already approved."}), 409

        code = issue_verification_code(cursor, req_id, "pickup")
        cursor.execute(
            "UPDATE pickup_requests SET status = 'approved', pickup_code = NULL WHERE id = %s AND status = 'pending'",
            (req_id,),
        )
        if cursor.rowcount != 1:
            connection.rollback()
            return jsonify({"ok": False, "message": "Pickup request status changed. Refresh and try again."}), 409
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
        create_notification(cursor, row["ngo_id"], "Your pickup request was approved.", "success", "notifications.messages.requestApproved")
        cursor.execute(
            "SELECT id FROM users WHERE role = 'volunteer' AND status = 'verified' AND volunteer_available = 1"
        )
        for volunteer in cursor.fetchall():
            create_notification(cursor, volunteer["id"], "A new approved pickup needs volunteer assistance.", "info", "notifications.messages.assignmentAvailable")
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
            create_notification(cursor, other["ngo_id"], "Another NGO was approved for this food offer.", "warning", "notifications.messages.anotherNgoSelected")
        connection.commit()
        return jsonify({"ok": True, "pickupCode": code, "message": "Pickup request approved."})
    except Exception as error:
        return jsonify({"ok": False, "message": str(error)}), 500
    finally:
        if cursor:
            cursor.close()
        if connection and connection.is_connected():
            connection.close()


@app.post("/api/requests/<int:req_id>/pickup-code")
def reissue_pickup_code(req_id):
    connection = None
    cursor = None
    try:
        connection = get_db_connection()
        cursor = connection.cursor(dictionary=True)
        me = get_logged_in_user(cursor)
        if not me or me["role"] != "donor" or me["status"] != "verified":
            return jsonify({"ok": False, "message": "Verified donor access is required."}), 403
        cursor.execute("BEGIN IMMEDIATE")
        cursor.execute(
            """
            SELECT pr.status FROM pickup_requests pr
            JOIN food_offers fo ON fo.id = pr.offer_id
            WHERE pr.id = %s AND fo.donor_id = %s
            """,
            (req_id, me["id"]),
        )
        row = cursor.fetchone()
        if not row:
            return jsonify({"ok": False, "message": "Pickup request not found."}), 404
        if row["status"] not in (
            "approved", "volunteer_assigned", "ready_for_pickup",
            "heading_to_pickup", "arrived_at_donor",
        ):
            return jsonify({"ok": False, "message": "A pickup code cannot be issued in this status."}), 409
        cursor.execute(
            "SELECT used_at FROM verification_codes WHERE request_id = %s AND kind = 'pickup'",
            (req_id,),
        )
        current_code = cursor.fetchone()
        if current_code and current_code.get("used_at"):
            return jsonify({"ok": False, "message": "The pickup code has already been used."}), 409
        code = issue_verification_code(cursor, req_id, "pickup")
        connection.commit()
        return jsonify({"ok": True, "code": code, "expiresInHours": 24})
    except Exception:
        if connection:
            connection.rollback()
        app.logger.exception("Failed to issue pickup code for request %s", req_id)
        return jsonify({"ok": False, "message": "Could not issue a pickup code."}), 500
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
        create_notification(cursor, row["ngo_id"], "Your pickup request was declined.", "warning", "notifications.messages.requestDeclined")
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
        if not me or me["role"] != "ngo" or me["status"] != "verified":
            return jsonify({"ok": False, "message": "Verified NGO access is required."}), 403

        cursor.execute("BEGIN IMMEDIATE")
        cursor.execute(
            """
            SELECT pr.offer_id, pr.status, pr.volunteer_id, fo.donor_id
            FROM pickup_requests pr JOIN food_offers fo ON fo.id = pr.offer_id
            WHERE pr.id = %s AND pr.ngo_id = %s
            """,
            (req_id, me["id"]),
        )
        row = cursor.fetchone()
        if not row:
            return jsonify({"ok": False, "message": "Pickup request not found."}), 404
        if row["status"] not in (
            "pending", "approved", "volunteer_assigned", "ready_for_pickup",
            "heading_to_pickup", "arrived_at_donor",
        ):
            return jsonify({"ok": False, "message": "This pickup can no longer be cancelled by the NGO."}), 409
        cursor.execute(
            "UPDATE pickup_requests SET status = 'cancelled', volunteer_id = NULL WHERE id = %s AND status = %s",
            (req_id, row["status"]),
        )
        if cursor.rowcount != 1:
            connection.rollback()
            return jsonify({"ok": False, "message": "Pickup status changed. Refresh and try again."}), 409
        if row["status"] != "pending":
            cursor.execute("UPDATE food_offers SET status = 'available' WHERE id = %s", (row["offer_id"],))
        cursor.execute(
            """
            UPDATE volunteer_assignments SET status = 'cancelled',
                cancellation_reason = 'NGO cancelled pickup request',
                cancelled_at = CURRENT_TIMESTAMP
            WHERE request_id = %s AND status = 'active'
            """,
            (req_id,),
        )
        record_pickup_event(cursor, req_id, me["id"], "cancelled", "NGO cancelled pickup request")
        key = "notifications.messages.requestCancelled"
        create_notification(cursor, row["donor_id"], "The NGO cancelled its pickup request.", "warning", key)
        create_notification(cursor, row.get("volunteer_id"), "An assigned pickup task was cancelled.", "warning", key)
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
        if req_row["status"] not in ("ready_for_pickup",):
            return jsonify({"ok": False, "message": "This request is not ready for handover."}), 409
        if req_row.get("volunteer_id") is not None:
            return jsonify({"ok": False, "message": "Volunteer-assisted deliveries are verified with the delivery code after the volunteer arrives."}), 409
        if not req_row.get("donor_ready_at"):
            return jsonify({"ok": False, "message": "The donor must mark the food ready before handover."}), 409

        entered_code = str(data.get("code", "")).strip().upper()
        cursor.execute("BEGIN IMMEDIATE")
        if not verify_one_time_code(cursor, req_id, "pickup", entered_code):
            connection.commit()
            return jsonify({"ok": False, "message": "Pickup code does not match or has expired. Verify the code shared by the donor."}), 400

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
        cursor.execute(
            f"UPDATE pickup_requests SET {set_sql} WHERE id = %s AND status = 'ready_for_pickup' AND volunteer_id IS NULL",
            (*updates.values(), req_id),
        )
        if cursor.rowcount != 1:
            connection.rollback()
            return jsonify({"ok": False, "message": "Pickup request status changed. Refresh and try again."}), 409
        if photo:
            cursor.execute(
                "INSERT INTO handover_proofs (request_id, uploader_id, kind, photo_data) VALUES (%s, %s, 'delivery', %s)",
                (req_id, me["id"], photo),
            )
        record_pickup_event(cursor, req_id, me["id"], "handover", "NGO submitted handover details")
        cursor.execute("SELECT donor_id FROM food_offers WHERE id = %s", (req_row["offer_id"],))
        offer_row = cursor.fetchone()
        create_notification(
            cursor, offer_row["donor_id"], "The NGO submitted handover details for your confirmation.",
            "success", "notifications.messages.handoverSubmitted",
        )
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


@app.post("/api/requests/<int:req_id>/delivery-code")
def issue_delivery_code(req_id):
    connection = None
    cursor = None
    try:
        connection = get_db_connection()
        cursor = connection.cursor(dictionary=True)
        me = get_logged_in_user(cursor)
        if not me or me["role"] != "ngo" or me["status"] != "verified":
            return jsonify({"ok": False, "message": "Verified NGO access is required."}), 403
        cursor.execute("BEGIN IMMEDIATE")
        cursor.execute(
            """
            SELECT pr.status FROM pickup_requests pr
            JOIN volunteer_assignments va ON va.request_id = pr.id AND va.status = 'active'
            WHERE pr.id = %s AND pr.ngo_id = %s
            """,
            (req_id, me["id"]),
        )
        row = cursor.fetchone()
        if not row:
            return jsonify({"ok": False, "message": "Volunteer-assisted pickup not found."}), 404
        if row["status"] != "arrived_at_ngo":
            return jsonify({"ok": False, "message": "The volunteer must report arrival at your location first."}), 409
        code = issue_verification_code(cursor, req_id, "delivery")
        connection.commit()
        return jsonify({"ok": True, "code": code, "expiresInHours": 24})
    except Exception:
        if connection:
            connection.rollback()
        app.logger.exception("Failed to issue delivery code for request %s", req_id)
        return jsonify({"ok": False, "message": "Could not issue a delivery code."}), 500
    finally:
        if cursor:
            cursor.close()
        if connection and connection.is_connected():
            connection.close()


@app.patch("/api/requests/<int:req_id>/volunteer-delivery")
def volunteer_confirm_delivery(req_id):
    data = request.get_json(silent=True) or {}
    entered_code = str(data.get("code", "")).strip().upper()
    try:
        actual_qty = float(data.get("qty") or 0)
    except (TypeError, ValueError):
        return jsonify({"ok": False, "message": "Enter a valid delivered quantity."}), 400
    if not math.isfinite(actual_qty) or actual_qty <= 0 or actual_qty > 100000:
        return jsonify({"ok": False, "message": "Delivered quantity must be greater than zero."}), 400
    actual_unit = str(data.get("unit", "")).strip()
    notes = str(data.get("notes", "")).strip()
    if not actual_unit or len(actual_unit) > 40 or len(notes) > 1000:
        return jsonify({"ok": False, "message": "Enter a valid unit and keep delivery notes under 1000 characters."}), 400
    try:
        photo = validated_image_data(data.get("photo"))
    except ValueError as error:
        return jsonify({"ok": False, "message": str(error)}), 400

    connection = None
    cursor = None
    try:
        connection = get_db_connection()
        cursor = connection.cursor(dictionary=True)
        me = get_logged_in_user(cursor)
        if not me or me["role"] != "volunteer" or me["status"] != "verified":
            return jsonify({"ok": False, "message": "A verified volunteer account is required."}), 403
        cursor.execute("BEGIN IMMEDIATE")
        cursor.execute(
            """
            SELECT pr.*, fo.donor_id, fo.quantity AS offer_qty, fo.unit AS offer_unit,
                   fo.servings AS offer_servings
            FROM pickup_requests pr
            JOIN food_offers fo ON fo.id = pr.offer_id
            JOIN volunteer_assignments va ON va.request_id = pr.id
            WHERE pr.id = %s AND pr.volunteer_id = %s AND va.volunteer_id = %s AND va.status = 'active'
            """,
            (req_id, me["id"], me["id"]),
        )
        row = cursor.fetchone()
        if not row:
            return jsonify({"ok": False, "message": "Active volunteer assignment not found."}), 404
        if row["status"] != "arrived_at_ngo":
            return jsonify({"ok": False, "message": "Report arrival at the NGO before confirming delivery."}), 409
        if not verify_one_time_code(cursor, req_id, "delivery", entered_code):
            connection.commit()
            return jsonify({"ok": False, "message": "Delivery code does not match or has expired."}), 400
        record_id = gen_record_id()
        cursor.execute(
            """
            UPDATE pickup_requests
            SET status = 'completed', actual_qty = %s, actual_unit = %s,
                handover_notes = %s, proof_photo_data = COALESCE(%s, proof_photo_data),
                record_code = %s, completed_at = CURRENT_TIMESTAMP
            WHERE id = %s AND volunteer_id = %s AND status = 'arrived_at_ngo'
            """,
            (actual_qty, actual_unit, notes, photo, record_id, req_id, me["id"]),
        )
        if cursor.rowcount != 1:
            connection.rollback()
            return jsonify({"ok": False, "message": "Pickup status changed. Refresh and try again."}), 409
        cursor.execute("UPDATE food_offers SET status = 'closed' WHERE id = %s", (row["offer_id"],))
        cursor.execute(
            """
            INSERT INTO donation_records
                (id, request_id, offer_id, donor_id, ngo_id, quantity, unit, servings,
                 ngo_greeting, proof_photo_data, volunteer_id)
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
            """,
            (
                record_id, req_id, row["offer_id"], row["donor_id"], row["ngo_id"],
                actual_qty, actual_unit, int(row.get("offer_servings") or 0),
                row.get("ngo_greeting") or "", photo, me["id"],
            ),
        )
        if photo:
            cursor.execute(
                "INSERT INTO handover_proofs (request_id, uploader_id, kind, photo_data) VALUES (%s, %s, 'delivery', %s)",
                (req_id, me["id"], photo),
            )
        cursor.execute(
            """
            UPDATE volunteer_assignments SET status = 'completed', completed_at = CURRENT_TIMESTAMP
            WHERE request_id = %s AND volunteer_id = %s AND status = 'active'
            """,
            (req_id, me["id"]),
        )
        record_pickup_event(cursor, req_id, me["id"], "completed", "NGO delivery code verified; volunteer completed delivery")
        key = "notifications.messages.deliveryCompleted"
        create_notification(cursor, row["donor_id"], "The NGO verified delivery. Your donation is complete.", "success", key)
        create_notification(cursor, row["ngo_id"], "Delivery confirmed and donation recorded.", "success", key)
        create_notification(cursor, me["id"], "Your volunteer delivery was recorded as complete.", "success", key)
        connection.commit()
        return jsonify({"ok": True, "recordId": record_id, "message": "Delivery verified and donation completed."})
    except Exception:
        if connection:
            connection.rollback()
        app.logger.exception("Failed to confirm volunteer delivery for request %s", req_id)
        return jsonify({"ok": False, "message": "Could not confirm delivery."}), 500
    finally:
        if cursor:
            cursor.close()
        if connection and connection.is_connected():
            connection.close()


@app.post("/api/requests/<int:req_id>/proofs")
def upload_handover_proof(req_id):
    data = request.get_json(silent=True) or {}
    proof_kind = str(data.get("kind", "")).strip().lower()
    if proof_kind not in ("pickup", "delivery"):
        return jsonify({"ok": False, "message": "Proof type must be pickup or delivery."}), 400
    try:
        photo = validated_image_data(data.get("photo"))
        if not photo:
            return jsonify({"ok": False, "message": "Choose a photo to upload."}), 400
    except ValueError as error:
        return jsonify({"ok": False, "message": str(error)}), 400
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
            SELECT pr.status FROM pickup_requests pr
            JOIN volunteer_assignments va ON va.request_id = pr.id
            WHERE pr.id = %s AND va.volunteer_id = %s AND va.status = 'active'
            """,
            (req_id, me["id"]),
        )
        row = cursor.fetchone()
        if not row:
            return jsonify({"ok": False, "message": "Active volunteer assignment not found."}), 404
        if proof_kind == "pickup" and row["status"] not in ("volunteer_assigned", "ready_for_pickup", "heading_to_pickup", "arrived_at_donor"):
            return jsonify({"ok": False, "message": "Pickup proof can only be uploaded before collection is confirmed."}), 409
        if proof_kind == "delivery" and row["status"] not in ("picked_up", "in_transit", "arrived_at_ngo"):
            return jsonify({"ok": False, "message": "Delivery proof can only be uploaded after collection and before completion."}), 409
        cursor.execute(
            "INSERT INTO handover_proofs (request_id, uploader_id, kind, photo_data) VALUES (%s, %s, %s, %s)",
            (req_id, me["id"], proof_kind, photo),
        )
        proof_id = cursor.lastrowid
        if proof_kind == "delivery":
            cursor.execute(
                "UPDATE pickup_requests SET proof_photo_data = %s WHERE id = %s",
                (photo, req_id),
            )
        connection.commit()
        return jsonify({"ok": True, "proofId": str(proof_id), "kind": proof_kind})
    except Exception:
        if connection:
            connection.rollback()
        app.logger.exception("Failed to upload %s proof for request %s", proof_kind, req_id)
        return jsonify({"ok": False, "message": "Could not upload handover proof."}), 500
    finally:
        if cursor:
            cursor.close()
        if connection and connection.is_connected():
            connection.close()


@app.get("/api/requests/<int:req_id>/proofs")
def list_handover_proofs(req_id):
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
            SELECT pr.ngo_id, fo.donor_id, pr.volunteer_id
            FROM pickup_requests pr JOIN food_offers fo ON fo.id = pr.offer_id
            WHERE pr.id = %s
            """,
            (req_id,),
        )
        row = cursor.fetchone()
        if not row:
            return jsonify({"ok": False, "message": "Pickup request not found."}), 404
        participant_ids = {int(row["ngo_id"]), int(row["donor_id"])}
        if row.get("volunteer_id") is not None:
            participant_ids.add(int(row["volunteer_id"]))
        cursor.execute(
            "SELECT 1 FROM volunteer_assignments WHERE request_id = %s AND volunteer_id = %s",
            (req_id, me["id"]),
        )
        was_assigned = cursor.fetchone() is not None
        if me["role"] != "admin" and int(me["id"]) not in participant_ids and not was_assigned:
            return jsonify({"ok": False, "message": "You cannot view proof for this pickup."}), 403
        cursor.execute(
            """
            SELECT id, uploader_id, kind, photo_data, created_at
            FROM handover_proofs WHERE request_id = %s ORDER BY id ASC
            """,
            (req_id,),
        )
        return jsonify({
            "ok": True,
            "proofs": [
                {
                    "id": str(item["id"]),
                    "uploaderId": str(item["uploader_id"]),
                    "kind": item["kind"],
                    "photoData": item["photo_data"],
                    "createdAt": to_ms(item["created_at"]),
                }
                for item in cursor.fetchall()
            ],
        })
    except Exception:
        app.logger.exception("Failed to load handover proofs for request %s", req_id)
        return jsonify({"ok": False, "message": "Could not load handover proof."}), 500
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

        cursor.execute("BEGIN IMMEDIATE")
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
        if row.get("volunteer_id") is not None:
            return jsonify({"ok": False, "message": "Volunteer-assisted deliveries are completed by the NGO verification code."}), 409

        rec_id = gen_record_id()
        now_dt = datetime.now()
        final_qty = float(row.get("actual_qty") or row.get("offer_qty") or 1)
        final_unit = row.get("actual_unit") or row.get("offer_unit") or "kg"
        servings = int(row.get("offer_servings") or 10)

        cursor.execute(
            """
            UPDATE pickup_requests
            SET status = 'completed', record_code = %s, completed_at = %s
            WHERE id = %s AND status = 'handover'
            """,
            (rec_id, now_dt, req_id),
        )
        if cursor.rowcount != 1:
            connection.rollback()
            return jsonify({"ok": False, "message": "Pickup status changed. Refresh and try again."}), 409
        cursor.execute("UPDATE food_offers SET status = 'closed' WHERE id = %s", (row["offer_id"],))

        cursor.execute(
            """
            INSERT INTO donation_records
                (id, request_id, offer_id, donor_id, ngo_id, quantity, unit, servings, ngo_greeting, proof_photo_data, volunteer_id)
            VALUES
                (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, NULL)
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
        key = "notifications.messages.deliveryCompleted"
        create_notification(cursor, row["ngo_id"], "The donor confirmed the donation as completed.", "success", key)
        create_notification(cursor, row.get("volunteer_id"), "Your pickup task is recorded as completed.", "success", key)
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
        requests_list = [serialize_request(r, include_private_details=True) for r in cursor.fetchall()]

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


@app.get("/api/admin/volunteers")
def admin_volunteers():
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
            SELECT u.id, u.name, u.email, u.phone, u.area, u.status, u.status_note,
                   u.volunteer_available, u.lat, u.lng, u.created_at,
                   vp.preferred_days, vp.time_slots, vp.photo_data,
                   (SELECT COUNT(*) FROM volunteer_assignments va
                    WHERE va.volunteer_id = u.id AND va.status = 'active') AS active_assignments,
                   (SELECT COUNT(*) FROM donation_records dr
                    WHERE dr.volunteer_id = u.id) AS completed_deliveries,
                   (SELECT COALESCE(SUM(servings), 0) FROM donation_records dr
                    WHERE dr.volunteer_id = u.id) AS total_servings
            FROM users u LEFT JOIN volunteer_profiles vp ON vp.user_id = u.id
            WHERE u.role = 'volunteer'
            ORDER BY u.created_at DESC, u.id DESC
            """
        )
        volunteers = []
        for row in cursor.fetchall():
            volunteers.append({
                "id": str(row["id"]),
                "name": row["name"],
                "email": row["email"],
                "phone": row["phone"],
                "area": row["area"],
                "status": row["status"],
                "statusNote": row.get("status_note") or "",
                "available": bool(row.get("volunteer_available")),
                "preferredDays": json.loads(row.get("preferred_days") or "[]"),
                "timeSlots": json.loads(row.get("time_slots") or "[]"),
                "photoData": row.get("photo_data") or "",
                "lat": row.get("lat"),
                "lng": row.get("lng"),
                "activeAssignments": int(row.get("active_assignments") or 0),
                "completedDeliveries": int(row.get("completed_deliveries") or 0),
                "totalServings": int(row.get("total_servings") or 0),
                "createdAt": to_ms(row.get("created_at")),
            })
        return jsonify({"ok": True, "volunteers": volunteers})
    except Exception:
        app.logger.exception("Failed to load volunteer management data")
        return jsonify({"ok": False, "message": "Could not load volunteer management data."}), 500
    finally:
        if cursor:
            cursor.close()
        if connection and connection.is_connected():
            connection.close()


@app.get("/api/admin/assignments")
def admin_assignments():
    connection = None
    cursor = None
    try:
        connection = get_db_connection()
        cursor = connection.cursor(dictionary=True)
        me = get_logged_in_user(cursor)
        if not me or me["role"] != "admin":
            return jsonify({"ok": False, "message": "Administrator access required."}), 403
        status_filter = request.args.get("status", "all")
        if status_filter not in ("all", "active", "cancelled", "completed"):
            return jsonify({"ok": False, "message": "Unsupported assignment status."}), 400
        where_sql = "" if status_filter == "all" else "WHERE va.status = %s"
        params = () if status_filter == "all" else (status_filter,)
        cursor.execute(
            f"""
            SELECT va.id, va.request_id, va.volunteer_id, va.status, va.cancellation_reason,
                   va.assigned_at, va.cancelled_at, va.completed_at,
                   pr.status AS pickup_status, pr.ngo_id, pr.volunteer_id AS current_volunteer_id,
                   fo.title AS offer_title, fo.category, fo.quantity, fo.unit, fo.servings,
                   fo.area AS donor_area, fo.pickup_deadline,
                   donor.organization AS donor_org, ngo.organization AS ngo_org,
                   volunteer.name AS volunteer_name
            FROM volunteer_assignments va
            JOIN pickup_requests pr ON pr.id = va.request_id
            JOIN food_offers fo ON fo.id = pr.offer_id
            JOIN users donor ON donor.id = fo.donor_id
            JOIN users ngo ON ngo.id = pr.ngo_id
            JOIN users volunteer ON volunteer.id = va.volunteer_id
            {where_sql}
            ORDER BY va.id DESC LIMIT 200
            """,
            params,
        )
        assignments = [
            {
                "id": str(row["id"]),
                "requestId": str(row["request_id"]),
                "volunteerId": str(row["volunteer_id"]),
                "currentVolunteerId": str(row["current_volunteer_id"]) if row.get("current_volunteer_id") is not None else None,
                "status": row["status"],
                "pickupStatus": row["pickup_status"],
                "reason": row.get("cancellation_reason") or "",
                "offerTitle": row.get("offer_title") or "",
                "category": row.get("category") or "",
                "quantity": float(row.get("quantity") or 0),
                "unit": row.get("unit") or "",
                "servings": int(row.get("servings") or 0),
                "donorArea": row.get("donor_area") or "",
                "pickupDeadline": to_ms(row.get("pickup_deadline")),
                "donorOrganization": row.get("donor_org") or "",
                "ngoOrganization": row.get("ngo_org") or "",
                "volunteerName": row.get("volunteer_name") or "",
                "assignedAt": to_ms(row.get("assigned_at")),
                "cancelledAt": to_ms(row.get("cancelled_at")),
                "completedAt": to_ms(row.get("completed_at")),
            }
            for row in cursor.fetchall()
        ]
        return jsonify({"ok": True, "assignments": assignments})
    except Exception:
        app.logger.exception("Failed to load admin assignments")
        return jsonify({"ok": False, "message": "Could not load assignments."}), 500
    finally:
        if cursor:
            cursor.close()
        if connection and connection.is_connected():
            connection.close()


@app.post("/api/admin/requests/<int:req_id>/reassign")
def admin_reassign_pickup(req_id):
    data = request.get_json(silent=True) or {}
    try:
        volunteer_id = int(data.get("volunteerId") or 0)
    except (TypeError, ValueError):
        return jsonify({"ok": False, "message": "Select a valid volunteer."}), 400
    connection = None
    cursor = None
    try:
        connection = get_db_connection()
        cursor = connection.cursor(dictionary=True)
        me = get_logged_in_user(cursor)
        if not me or me["role"] != "admin":
            return jsonify({"ok": False, "message": "Administrator access required."}), 403
        cursor.execute("BEGIN IMMEDIATE")
        cursor.execute(
            """
            SELECT id, role, status, volunteer_available, name
            FROM users WHERE id = %s
            """,
            (volunteer_id,),
        )
        volunteer = cursor.fetchone()
        if not volunteer or volunteer["role"] != "volunteer" or volunteer["status"] != "verified" or not volunteer["volunteer_available"]:
            return jsonify({"ok": False, "message": "Choose a verified, available volunteer."}), 400
        cursor.execute(
            """
            SELECT pr.status, pr.ngo_id, pr.volunteer_id, pr.donor_ready_at, fo.donor_id
            FROM pickup_requests pr JOIN food_offers fo ON fo.id = pr.offer_id
            WHERE pr.id = %s
            """,
            (req_id,),
        )
        row = cursor.fetchone()
        if not row or row["volunteer_id"] is not None or row["status"] not in ("approved", "ready_for_pickup"):
            return jsonify({"ok": False, "message": "This request is not available for reassignment."}), 409
        next_status = "ready_for_pickup" if row.get("donor_ready_at") else "volunteer_assigned"
        cursor.execute(
            "UPDATE pickup_requests SET volunteer_id = %s, status = %s WHERE id = %s AND volunteer_id IS NULL",
            (volunteer_id, next_status, req_id),
        )
        if cursor.rowcount != 1:
            connection.rollback()
            return jsonify({"ok": False, "message": "Pickup assignment changed. Refresh and retry."}), 409
        cursor.execute(
            "INSERT INTO volunteer_assignments (request_id, volunteer_id, status) VALUES (%s, %s, 'active')",
            (req_id, volunteer_id),
        )
        record_pickup_event(cursor, req_id, me["id"], next_status, "Administrator reassigned the pickup")
        create_notification(cursor, volunteer_id, "An administrator assigned a pickup to you.", "info", "notifications.messages.adminAssigned")
        key = "notifications.messages.volunteerAssigned"
        params = {"name": volunteer["name"]}
        create_notification(cursor, row["donor_id"], f"{volunteer['name']} was assigned to your pickup.", "info", key, params)
        create_notification(cursor, row["ngo_id"], f"{volunteer['name']} was assigned to your pickup.", "info", key, params)
        connection.commit()
        return jsonify({"ok": True, "message": "Pickup reassigned to the selected volunteer."})
    except Exception:
        if connection:
            connection.rollback()
        app.logger.exception("Failed to reassign pickup request %s", req_id)
        return jsonify({"ok": False, "message": "Could not reassign this pickup."}), 500
    finally:
        if cursor:
            cursor.close()
        if connection and connection.is_connected():
            connection.close()


@app.patch("/api/admin/requests/<int:req_id>/resolve")
def admin_resolve_pickup(req_id):
    data = request.get_json(silent=True) or {}
    action = str(data.get("action", "")).strip().lower()
    note = str(data.get("note", "")).strip()
    if action not in ("cancel", "review"):
        return jsonify({"ok": False, "message": "Choose cancel or review."}), 400
    if len(note) < 3 or len(note) > 1000:
        return jsonify({"ok": False, "message": "Provide a resolution note between 3 and 1000 characters."}), 400
    connection = None
    cursor = None
    try:
        connection = get_db_connection()
        cursor = connection.cursor(dictionary=True)
        me = get_logged_in_user(cursor)
        if not me or me["role"] != "admin":
            return jsonify({"ok": False, "message": "Administrator access required."}), 403
        cursor.execute("BEGIN IMMEDIATE")
        cursor.execute(
            """
            SELECT pr.status, pr.offer_id, pr.ngo_id, pr.volunteer_id, fo.donor_id
            FROM pickup_requests pr JOIN food_offers fo ON fo.id = pr.offer_id
            WHERE pr.id = %s
            """,
            (req_id,),
        )
        row = cursor.fetchone()
        if not row:
            return jsonify({"ok": False, "message": "Pickup request not found."}), 404
        if row["status"] == "completed":
            return jsonify({"ok": False, "message": "Completed donations cannot be altered."}), 409
        if action == "cancel":
            cursor.execute("UPDATE pickup_requests SET status = 'cancelled', volunteer_id = NULL WHERE id = %s", (req_id,))
            cursor.execute(
                """
                UPDATE volunteer_assignments SET status = 'cancelled', cancellation_reason = %s,
                    cancelled_at = CURRENT_TIMESTAMP
                WHERE request_id = %s AND status = 'active'
                """,
                (note, req_id),
            )
            cursor.execute("UPDATE food_offers SET status = 'available' WHERE id = %s", (row["offer_id"],))
            event_status = "cancelled"
        else:
            event_status = "admin_reviewed"
        record_pickup_event(cursor, req_id, me["id"], event_status, note)
        cursor.execute(
            """
            INSERT INTO audit_logs (actor_id, action, entity_type, entity_id, details)
            VALUES (%s, %s, 'pickup_request', %s, %s)
            """,
            (me["id"], f"pickup_{action}", str(req_id), note),
        )
        key = "notifications.messages.adminReviewed"
        create_notification(cursor, row["donor_id"], f"An administrator reviewed pickup request #{req_id}.", "info", key)
        create_notification(cursor, row["ngo_id"], f"An administrator reviewed pickup request #{req_id}.", "info", key)
        create_notification(cursor, row.get("volunteer_id"), f"An administrator reviewed pickup request #{req_id}.", "info", key)
        connection.commit()
        return jsonify({"ok": True, "status": event_status})
    except Exception:
        if connection:
            connection.rollback()
        app.logger.exception("Failed to resolve pickup request %s", req_id)
        return jsonify({"ok": False, "message": "Could not resolve this pickup request."}), 500
    finally:
        if cursor:
            cursor.close()
        if connection and connection.is_connected():
            connection.close()


ensure_schema_and_admin()

if __name__ == "__main__":
    app.run(debug=True, port=5000)
